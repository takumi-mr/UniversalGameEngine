"""AlphaZero 風の自己対戦を複数のプロセスで回す（`self_play` を N 個のプロセスで同時に動かす）。

1 つのプロセスの自己対戦（`self_play.py`）は、木探索（葉を選ぶ・バックアップ）が Python の 1 コアで動くので、
CPU が何十個あってもそこで詰まる。ここでは自己対戦のプロセスを `workers` 個立て、イテレーションごとに局を分けて渡す。

- プロセスは最初の `play` で 1 回だけ立て、`close` まで使い回す（立ち上げ・CUDA の初期化・学習サーバーとの接続を毎回しない）
- 各プロセスは自分の学習サーバーの接続（環境）と、自分のネット（同じ device に載せる）を持つ。
  `play` のたびに親の重みを受け取って読み込むので、全部のプロセスが同じネットで指す
- 各プロセスの中は今までどおり `parallel` 局を同時に進め、葉を 1 回の展開・NN 推論にまとめる
- 学習（勾配の更新）・評価は親のプロセスだけで行う

プロセスは spawn で立てる（CUDA は fork した子で使えないため）。環境・評価器は子の中で作るので、
作り方（`make_env` / `make_evaluator`）は pickle できる呼び出し（モジュールの関数・クラス・functools.partial）で渡す。
"""

from __future__ import annotations

import io
import multiprocessing as mp
import traceback
from dataclasses import dataclass
from multiprocessing.connection import Connection
from typing import Any, Callable

import numpy as np

from .mcts import MCTSConfig
from .self_play import GameRecord, self_play


@dataclass(frozen=True)
class PlaySettings:
    """各プロセスの self_play に渡す設定（局の数・重み以外）。"""

    n_actions: int
    mcts: MCTSConfig
    parallel: int
    temp_moves: int
    max_moves: int
    use_handles: bool


def split_games(n_games: int, workers: int) -> list[int]:
    """n_games 局を workers 個にできるだけ均等に分ける（0 局のプロセスには渡さない）。"""
    base, extra = divmod(n_games, workers)
    return [n for n in (base + (1 if i < extra else 0) for i in range(workers)) if n > 0]


def serialize_weights(state_dict: dict) -> bytes:
    import torch

    buf = io.BytesIO()
    torch.save({k: v.detach().cpu() for k, v in state_dict.items()}, buf)
    return buf.getvalue()


def _load_weights(evaluator: Any, weights: bytes) -> None:
    import torch

    net = evaluator.net
    net.load_state_dict(torch.load(io.BytesIO(weights), map_location="cpu", weights_only=True))


def _worker_main(
    conn: Connection,
    make_env: Callable[[], Any],
    make_evaluator: Callable[[], Any],
    settings: PlaySettings,
    seed: int,
) -> None:
    env = None
    try:
        try:
            import torch

            # 親と他の子と CPU を分け合うので、1 つのプロセスの演算は 1 スレッドにする（GPU で推論するなら影響しない）
            torch.set_num_threads(1)
        except ImportError:
            pass
        env = make_env()
        evaluator = make_evaluator()
        rng = np.random.default_rng(seed)
        conn.send(("ready", None))
        while True:
            msg = conn.recv()
            if msg is None:
                return
            n_games, weights = msg
            try:
                if weights is not None:
                    _load_weights(evaluator, weights)
                records = self_play(
                    env,
                    evaluator,
                    settings.n_actions,
                    settings.mcts,
                    n_games=n_games,
                    parallel=settings.parallel,
                    temp_moves=settings.temp_moves,
                    max_moves=settings.max_moves,
                    rng=rng,
                    use_handles=settings.use_handles,
                )
                conn.send(("ok", records))
            except Exception:  # noqa: BLE001  親で例外にする（子は次の依頼を待てる状態のまま残す）
                conn.send(("error", traceback.format_exc()))
    except (EOFError, KeyboardInterrupt):
        return
    except Exception:  # noqa: BLE001  立ち上げの失敗を親に伝える
        try:
            conn.send(("error", traceback.format_exc()))
        except (BrokenPipeError, OSError):
            pass
    finally:
        if env is not None and hasattr(env, "__exit__"):
            try:
                env.__exit__(None, None, None)
            except Exception:  # noqa: BLE001  後片付けの失敗は無視する
                pass


class SelfPlayPool:
    """自己対戦のプロセスを workers 個持ち、play(n_games) で局を分けて同時に回す。"""

    def __init__(
        self,
        workers: int,
        make_env: Callable[[], Any],
        make_evaluator: Callable[[], Any],
        settings: PlaySettings,
        seed: int | None = None,
        start_timeout: float = 300.0,
    ) -> None:
        if workers < 1:
            raise ValueError("workers must be >= 1")
        self.workers = workers
        self._make_env = make_env
        self._make_evaluator = make_evaluator
        self.settings = settings
        self._seed = int(np.random.SeedSequence(seed).generate_state(1)[0])
        self._start_timeout = start_timeout
        self._procs: list[tuple[mp.process.BaseProcess, Connection]] = []

    def _start(self) -> None:
        ctx = mp.get_context("spawn")
        seeds = np.random.SeedSequence(self._seed).spawn(self.workers)
        for i in range(self.workers):
            parent, child = ctx.Pipe()
            proc = ctx.Process(
                target=_worker_main,
                args=(child, self._make_env, self._make_evaluator, self.settings, int(seeds[i].generate_state(1)[0])),
                name=f"uge-self-play-{i}",
                daemon=True,
            )
            proc.start()
            child.close()
            self._procs.append((proc, parent))
        for i, (proc, conn) in enumerate(self._procs):
            if not conn.poll(self._start_timeout):
                self.close()
                raise RuntimeError(f"self-play worker {i} did not start within {self._start_timeout:.0f}s")
            status, detail = self._recv(i, conn)
            if status != "ready":
                self.close()
                raise RuntimeError(f"self-play worker {i} failed to start:\n{detail}")

    def _recv(self, i: int, conn: Connection) -> tuple[str, Any]:
        try:
            return conn.recv()
        except EOFError as err:
            raise RuntimeError(f"self-play worker {i} exited unexpectedly") from err

    def play(self, n_games: int, weights: bytes | None = None) -> list[GameRecord]:
        """n_games 局をプロセスに分けて自己対戦し、全部の記録を返す（プロセスの順に並べる）。

        weights（serialize_weights の結果）を渡すと、各プロセスのネットに読み込んでから指す。
        """
        if not self._procs:
            self._start()
        jobs = split_games(n_games, len(self._procs))
        busy = self._procs[: len(jobs)]
        for (_, conn), n in zip(busy, jobs):
            conn.send((n, weights))
        records: list[GameRecord] = []
        errors: list[str] = []
        # 失敗したプロセスがあっても、他のプロセスの結果は受け取ってから例外にする（次の play で受け取りがずれないように）
        for i, (_, conn) in enumerate(busy):
            try:
                status, detail = self._recv(i, conn)
            except RuntimeError as err:
                errors.append(str(err))
                continue
            if status == "ok":
                records.extend(detail)
            else:
                errors.append(f"worker {i}:\n{detail}")
        if errors:
            raise RuntimeError("self-play worker failed: " + "\n".join(errors))
        return records

    def close(self) -> None:
        for proc, conn in self._procs:
            try:
                conn.send(None)
            except (BrokenPipeError, OSError):
                pass
        for proc, conn in self._procs:
            proc.join(timeout=10)
            if proc.is_alive():
                proc.terminate()
                proc.join(timeout=5)
            conn.close()
        self._procs = []

    def __enter__(self) -> "SelfPlayPool":
        return self

    def __exit__(self, *_exc) -> None:
        self.close()
