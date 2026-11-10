"""gRPC 経由でゲームエンジンを操作する Gym 風の環境ラッパー。

学習サーバー（apps/rl-server、`task rl`。既定 localhost:50052）の TrainingService を使う。
本番のゲームサーバー（apps/backend）にはこの API は無い。契約:
  - Reset: 全席に player_ids を着席させ PLAYING にし、active_players[0] 視点の観測を返す
  - Step : player_id が action_id を指す。戻り値の観測・合法手は「次に行動するプレイヤー」視点、
           reward は手を指した player_id 視点（終局時のみ非ゼロ。勝=1, 負=-1, 引分=0.5）
  - Simulate / BatchSimulate: 環境に触れず、渡した state_json に 1 手適用した結果を返す（木探索用）
  - RegisterStates / SimulateHandles / GetStates / ReleaseStates: 局面を学習サーバーに覚えさせ、番号（handle）だけをやりとりする
    木探索（局面の JSON を毎回往復させない）。捨てた・失われた局面の番号は error が STATE_NOT_FOUND で始まる
  - 環境はサーバーのメモリにだけあり、しばらく使わないと消える（Reset で NOT_FOUND なら作り直す）
"""

from __future__ import annotations

import sys
import time
from dataclasses import dataclass, field
from typing import Sequence

import grpc
import numpy as np

from proto import game_pb2, game_pb2_grpc

from .games import DeclaredSpec


DEFAULT_ADDRESS = "localhost:50052"
STATE_NOT_FOUND = "STATE_NOT_FOUND"

# 1 回の gRPC メッセージの大きさの上限（学習サーバーと同じ値。apps/rl-server/config.ts の RL_GRPC_MAX_MESSAGE_BYTES）
MAX_MESSAGE_BYTES = 64 * 1024 * 1024
_CHANNEL_OPTIONS = [
    ("grpc.max_send_message_length", MAX_MESSAGE_BYTES),
    ("grpc.max_receive_message_length", MAX_MESSAGE_BYTES),
]


@dataclass
class StepResult:
    obs: np.ndarray  # 次の手番プレイヤー視点の状態テンソル (float32, 1 次元)
    legal_actions: np.ndarray  # 次の手番プレイヤーの合法手 ID (int64)
    reward: float  # 手を指したプレイヤー視点の報酬
    done: bool
    active_players: list[str] = field(default_factory=list)
    # 局面の完全な状態（サーバーが返す JSON 文字列）。Simulate の親局面としてそのまま渡す。中身は解釈しない
    state_json: str = ""
    # Simulate 専用: 空文字なら成功。不正な手などの場合にメッセージが入る
    error: str = ""
    # SimulateHandles 専用: 適用後の局面の番号（終局したら 0）。state_json は空
    handle: int = 0

    @property
    def next_player(self) -> str | None:
        return self.active_players[0] if self.active_players else None

    @property
    def ok(self) -> bool:
        return self.error == ""

    @property
    def state_lost(self) -> bool:
        """局面の番号の局面が学習サーバーに無かった（捨てた・Worker が落ちた・しばらく使われなかった）。"""
        return self.error.startswith(STATE_NOT_FOUND)


@dataclass(frozen=True)
class GrpcEnvFactory:
    """同じ設定の GrpcGameEnv を作る（pickle できるので、自己対戦の子プロセスに渡せる。self_play_pool.py）。"""

    address: str
    game_type: str
    options: dict = field(default_factory=dict)
    player_ids: tuple[str, ...] = ("player_1", "player_2")
    draw_reward: float = 0.0
    rpc_timeout: float = 10.0

    def __call__(self) -> "GrpcGameEnv":
        return GrpcGameEnv(
            self.address,
            game_type=self.game_type,
            options=dict(self.options),
            player_ids=self.player_ids,
            draw_reward=self.draw_reward,
            rpc_timeout=self.rpc_timeout,
        ).connect()


class GrpcGameEnv:
    """1 つの環境を CreateGame → Reset → Step... で回す（学習サーバーの TrainingService）。

    自己対戦を前提に、1 つのインスタンスで全プレイヤーの手番を進める。
    """

    def __init__(
        self,
        address: str = DEFAULT_ADDRESS,
        game_type: str = "reversi",
        options: dict | None = None,
        player_ids: Sequence[str] = ("player_1", "player_2"),
        draw_reward: float = 0.0,
        rpc_timeout: float = 10.0,
        max_retries: int = 3,
        batch_chunk_items: int = 1024,
        batch_chunk_bytes: int = 16 * 1024 * 1024,
    ) -> None:
        self.address = address
        self.game_type = game_type
        self.options = options or {}
        self.player_ids = list(player_ids)
        self.draw_reward = draw_reward
        self.rpc_timeout = rpc_timeout
        self.max_retries = max_retries
        # simulate_batch を 1 回の BatchSimulate に詰める上限（件数・局面の JSON の合計バイト）。超えたら分けて順に投げる
        self.batch_chunk_items = batch_chunk_items
        self.batch_chunk_bytes = batch_chunk_bytes

        self._channel: grpc.Channel | None = None
        self._stub: game_pb2_grpc.TrainingServiceStub | None = None
        self.game_id: str | None = None
        self.n_actions: int | None = None
        # アダプタが宣言した形（create_game の応答。宣言が無ければ None）
        self.declared: DeclaredSpec | None = None
        self.obs_dim: int | None = None
        # 直近の reset / step が返した局面（Simulate のルートに使う）
        self.state_json: str = ""

    def factory(self) -> GrpcEnvFactory:
        """同じ学習サーバー・ゲーム・設定の環境を、別のプロセスで作り直すための作り方。"""
        return GrpcEnvFactory(
            self.address, self.game_type, dict(self.options), tuple(self.player_ids), self.draw_reward, self.rpc_timeout
        )

    # ------------------------------------------------------------------ 接続
    def connect(self, wait_ready_sec: float = 30.0) -> "GrpcGameEnv":
        self._channel = grpc.insecure_channel(self.address, options=_CHANNEL_OPTIONS)
        grpc.channel_ready_future(self._channel).result(timeout=wait_ready_sec)
        self._stub = game_pb2_grpc.TrainingServiceStub(self._channel)
        return self

    def close(self) -> None:
        """接続を閉じる。環境はサーバーに残す（使わなければ自然に消える。捨てるなら close_game）。"""
        if self._channel is not None:
            self._channel.close()
            self._channel = None
            self._stub = None

    def __enter__(self) -> "GrpcGameEnv":
        return self.connect()

    def __exit__(self, *_exc) -> None:
        # with を抜けたら環境も捨てる（サーバーが落ちていても後片付けで失敗させない）
        if self._channel is not None:
            try:
                self.close_game()
            except grpc.RpcError:
                pass
        self.close()

    @property
    def stub(self) -> game_pb2_grpc.TrainingServiceStub:
        if self._stub is None:
            self.connect()
        assert self._stub is not None
        return self._stub

    # 長時間の連続通信で HTTP/2 トランスポートが壊れることがある
    # （grpc-python ⇔ Bun の http2 で "Stream removed (Too many zero length data frames)" 等）。
    # 冪等な RPC（Reset / Simulate / BatchSimulate / 局面の番号の RPC）はチャネルを張り直して再試行する。
    # RegisterStates は再試行すると局面が二重に覚えられるが、使わない方は捨てるグループと一緒に消えるので害はない。
    # 応答が返らないまま締切を過ぎたもの（DEADLINE_EXCEEDED）も、張り直して投げ直す
    _RETRYABLE = (
        grpc.StatusCode.UNAVAILABLE,
        grpc.StatusCode.UNKNOWN,
        grpc.StatusCode.INTERNAL,
        grpc.StatusCode.DEADLINE_EXCEEDED,
    )

    def _call_idempotent(self, method: str, request):
        last: grpc.RpcError | None = None
        for attempt in range(self.max_retries + 1):
            try:
                return getattr(self.stub, method)(request, timeout=self.rpc_timeout)
            except grpc.RpcError as err:
                if err.code() not in self._RETRYABLE or attempt == self.max_retries:
                    raise
                last = err
                print(
                    f"[GrpcGameEnv] {method} failed ({err.code().name}); reconnecting and retrying "
                    f"({attempt + 1}/{self.max_retries})",
                    file=sys.stderr,
                    flush=True,
                )
                time.sleep(0.2 * (attempt + 1))
                self.close()
                self.connect()
        assert last is not None
        raise last

    # ------------------------------------------------------------------ RPC
    def create_game(self) -> str:
        import json

        res = self.stub.CreateGame(
            game_pb2.CreateGameRequest(game_type=self.game_type, options_json=json.dumps(self.options)),
            timeout=self.rpc_timeout,
        )
        self.game_id = res.game_id
        if res.action_count > 0 and res.observation_shape:
            self.declared = DeclaredSpec(res.action_count, tuple(res.observation_shape))
            self.n_actions = res.action_count
        else:
            self.declared = None
        return self.game_id

    def close_game(self) -> None:
        """サーバーの環境を捨てる（学習を終えるとき。無い環境でも成功する）。"""
        if self.game_id is None:
            return
        self.stub.CloseGame(game_pb2.CloseGameRequest(game_id=self.game_id), timeout=self.rpc_timeout)
        self.game_id = None

    def reset(self) -> tuple[np.ndarray, np.ndarray, list[str]]:
        """(obs, legal_actions, active_players) を返す。"""
        if self.game_id is None:
            self.create_game()
        try:
            res = self._reset_rpc()
        except grpc.RpcError as err:
            # しばらく使わずにサーバーが環境を捨てていたら作り直す
            if err.code() == grpc.StatusCode.NOT_FOUND:
                self.create_game()
                res = self._reset_rpc()
            else:
                raise

        obs = np.asarray(res.initial_state_tensor, dtype=np.float32)
        legal = np.asarray(res.initial_legal_action_ids, dtype=np.int64)
        self.state_json = res.state_json
        self.obs_dim = obs.shape[0]
        if self.n_actions is None:
            # 行動空間の大きさはアダプタの定義次第。盤面ゲームでは obs_dim == n_actions が基本
            self.n_actions = self.obs_dim
        return obs, legal, list(res.active_players)

    def _reset_rpc(self):
        assert self.game_id is not None
        return self._call_idempotent(
            "Reset", game_pb2.ResetGameRequest(game_id=self.game_id, player_ids=self.player_ids)
        )

    def step(self, player_id: str, action_id: int) -> StepResult:
        assert self.game_id is not None, "call reset() first"
        res = self.stub.Step(
            game_pb2.StepRequest(game_id=self.game_id, player_id=player_id, action_id=int(action_id)),
            timeout=self.rpc_timeout,
        )
        self.state_json = res.state_json
        return StepResult(
            obs=np.asarray(res.next_state_tensor, dtype=np.float32),
            legal_actions=np.asarray(res.legal_action_ids, dtype=np.int64),
            reward=self._normalize_reward(res.reward, res.is_finished),
            done=bool(res.is_finished),
            active_players=list(res.active_players),
            state_json=res.state_json,
        )

    def _normalize_reward(self, reward: float, is_finished: bool) -> float:
        # エンジンは引き分けを 0.5 で返すが、ゼロサム学習では 0 の方が扱いやすい
        reward = float(reward)
        if is_finished and abs(reward - 0.5) < 1e-6:
            return self.draw_reward
        return reward

    # ------------------------------------------------------------------ 木探索用（セッション非依存）
    def _simulate_request(self, state_json: str, player_id: str, action_id: int):
        return game_pb2.SimulateRequest(
            game_type=self.game_type,
            state_json=state_json,
            player_id=player_id,
            action_id=int(action_id),
        )

    def _to_sim_result(self, res) -> StepResult:
        return StepResult(
            obs=np.asarray(res.state_tensor, dtype=np.float32),
            legal_actions=np.asarray(res.legal_action_ids, dtype=np.int64),
            reward=self._normalize_reward(res.reward, res.is_finished),
            done=bool(res.is_finished),
            active_players=list(res.active_players),
            state_json=res.state_json,
            error=res.error,
        )

    def simulate(self, state_json: str, player_id: str, action_id: int) -> StepResult:
        """任意の局面に 1 手適用した結果を返す。環境の実局面は変化しない。

        失敗（不正な手など）は例外ではなく result.error に入る。
        """
        res = self._call_idempotent("Simulate", self._simulate_request(state_json, player_id, action_id))
        return self._to_sim_result(res)

    def simulate_batch(self, items: Sequence[tuple[str, str, int]]) -> list[StepResult]:
        """(state_json, player_id, action_id) のリストをまとめて適用する。結果は入力と同じ順序。

        多いときは batch_chunk_items 件 / batch_chunk_bytes バイトごとの BatchSimulate に分けて順に投げる
        （メッセージの大きさの上限に収めるため）。1 回の BatchSimulate の中は学習サーバーが Worker に分けて並列に計算するので、
        同時に投げる必要はない（1 本の接続に同時に何本も流すと、Bun の HTTP/2 で応答が返らなくなることがあった）。
        """
        if not items:
            return []
        results: list[StepResult] = []
        for chunk in self._chunks(items):
            req = game_pb2.BatchSimulateRequest(items=[self._simulate_request(s, p, a) for s, p, a in chunk])
            res = self._call_idempotent("BatchSimulate", req)
            results.extend(self._to_sim_result(r) for r in res.items)
        return results

    # ------------------------------------------------------------------ 局面の番号での木探索
    def register_states(self, group: str, state_jsons: Sequence[str]) -> list[int]:
        """局面（JSON）を学習サーバーの group に覚えさせ、番号を返す（読めない局面は 0）。"""
        req = game_pb2.RegisterStatesRequest(group=group, game_type=self.game_type, state_json=list(state_jsons))
        return [int(h) for h in self._call_idempotent("RegisterStates", req).handles]

    def simulate_handles(self, items: Sequence[tuple[int, str, int]]) -> list[StepResult]:
        """(handle, player_id, action_id) のリストをまとめて適用する。結果は入力と同じ順序（state_json は空、handle に次の局面の番号）。"""
        results: list[StepResult] = []
        step = max(1, self.batch_chunk_items)
        for start in range(0, len(items), step):
            req = game_pb2.SimulateHandlesRequest(
                items=[
                    game_pb2.HandleSimulateRequest(handle=int(h), player_id=p, action_id=int(a))
                    for h, p, a in items[start : start + step]
                ]
            )
            res = self._call_idempotent("SimulateHandles", req)
            results.extend(
                StepResult(
                    obs=np.asarray(r.state_tensor, dtype=np.float32),
                    legal_actions=np.asarray(r.legal_action_ids, dtype=np.int64),
                    reward=self._normalize_reward(r.reward, r.is_finished),
                    done=bool(r.is_finished),
                    active_players=list(r.active_players),
                    error=r.error,
                    handle=int(r.handle),
                )
                for r in res.items
            )
        return results

    def get_states(self, handles: Sequence[int]) -> list[str]:
        """番号の局面の JSON（無い番号は空文字）。"""
        req = game_pb2.GetStatesRequest(handles=[int(h) for h in handles])
        return list(self._call_idempotent("GetStates", req).state_json)

    def release_states(self, handles: Sequence[int] = (), groups: Sequence[str] = ()) -> None:
        """番号の局面と、group の局面すべてを学習サーバーから捨てる（無いものは無視される）。"""
        if not handles and not groups:
            return
        req = game_pb2.ReleaseStatesRequest(handles=[int(h) for h in handles if h], groups=list(groups))
        self._call_idempotent("ReleaseStates", req)

    def _chunks(self, items: Sequence[tuple[str, str, int]]) -> list[Sequence[tuple[str, str, int]]]:
        chunks: list[Sequence[tuple[str, str, int]]] = []
        start, size = 0, 0
        for i, (state_json, _, _) in enumerate(items):
            n = len(state_json)
            if i > start and (i - start >= self.batch_chunk_items or size + n > self.batch_chunk_bytes):
                chunks.append(items[start:i])
                start, size = i, 0
            size += n
        chunks.append(items[start:])
        return chunks


def wait_for_server(address: str, timeout_sec: float = 60.0, interval: float = 1.0) -> None:
    """サーバーの起動待ち（Colab などでサーバーをバックグラウンド起動した直後に使う）。"""
    deadline = time.time() + timeout_sec
    last_err: Exception | None = None
    while time.time() < deadline:
        try:
            ch = grpc.insecure_channel(address)
            grpc.channel_ready_future(ch).result(timeout=interval)
            ch.close()
            return
        except Exception as err:  # noqa: BLE001
            last_err = err
            time.sleep(interval)
    raise TimeoutError(f"gRPC server at {address} not ready: {last_err}")
