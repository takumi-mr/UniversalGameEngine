"""AlphaZero 風の自己対戦学習ループ（探索は gRPC Simulate / BatchSimulate）。

    # 事前に学習サーバーを起動しておく（task rl = bun run apps/rl-server/server.ts）
    python -m uge_rl.train_az --game reversi --iterations 30 --out models/reversi_az.pt

1 イテレーション = 自己対戦 games_per_iter 局（MCTS の訪問回数分布を教師に記録。parallel_games 局ずつ同時に進め、
                   全部の局の葉を 1 回の BatchSimulate / NN 推論にまとめる）
                 → train_steps_per_iter 回の勾配更新（policy: 交差エントロピー, value: MSE）
                 → 対ランダム評価（eval_every ごと）→ チェックポイント保存
自己対戦は --self-play-workers 個のプロセスに局を分けて同時に回せる（木探索の Python が 1 コアで詰まるのを広げる）。
"""

from __future__ import annotations

import argparse
import random
import sys
import time
from pathlib import Path

import numpy as np
import torch

from .az_agent import AZAgent, AZConfig
from .checkpoint import load_checkpoint, save_checkpoint
from .env import DEFAULT_ADDRESS, GrpcGameEnv
from .evaluate import play_vs_random
from .games import get_game_spec
from .mcts import MCTSConfig


def train(
    env: GrpcGameEnv,
    agent: AZAgent,
    iterations: int,
    out: Path,
    eval_every: int = 5,
    eval_games: int = 20,
    save_every: int = 1,
) -> list[tuple[int, float]]:
    eval_history: list[tuple[int, float]] = []
    t0 = time.time()

    for it in range(1, iterations + 1):
        # --- 自己対戦
        t_sp = time.time()
        records = agent.self_play_games(env, agent.cfg.games_per_iter)
        lengths = [r.moves for r in records]
        first_results = [r.first_result for r in records]
        sp_sec = time.time() - t_sp

        # --- 学習
        t_tr = time.time()
        p_losses: list[float] = []
        v_losses: list[float] = []
        for _ in range(agent.cfg.train_steps_per_iter):
            r = agent.train_step()
            if r is not None:
                p_losses.append(r[0])
                v_losses.append(r[1])
        tr_sec = time.time() - t_tr

        fr = np.asarray(first_results)
        print(
            f"[iter {it:>4}] games={agent.games_played} buffer={len(agent.buffer)} "
            f"len={np.mean(lengths):.1f} first(W/D/L)={int((fr > 0).sum())}/{int((fr == 0).sum())}/{int((fr < 0).sum())} "
            f"p_loss={np.mean(p_losses) if p_losses else float('nan'):.3f} "
            f"v_loss={np.mean(v_losses) if v_losses else float('nan'):.3f} "
            f"self-play={sp_sec:.0f}s train={tr_sec:.0f}s total={time.time() - t0:.0f}s",
            flush=True,
        )

        if eval_every and it % eval_every == 0:
            result = play_vs_random(agent, env, games=eval_games, max_moves=agent.cfg.max_moves)
            eval_history.append((agent.games_played, result.win_rate))
            print(f"[eval iter {it}] vs random (sims={agent.cfg.eval_simulations}): {result}", flush=True)

        if save_every and it % save_every == 0:
            save_checkpoint(agent, out, extra={"iterations": it, "eval_history": eval_history})

    save_checkpoint(agent, out, extra={"iterations": iterations, "eval_history": eval_history})
    print(f"[save] final model -> {out}", flush=True)
    return eval_history


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--game", default="reversi")
    p.add_argument("--address", default=DEFAULT_ADDRESS, help="学習サーバー（task rl）の gRPC アドレス")
    p.add_argument("--iterations", type=int, default=30)
    p.add_argument("--out", default="models/reversi_az.pt")
    p.add_argument("--resume", default=None)
    p.add_argument("--device", default=None)
    p.add_argument("--seed", type=int, default=0)
    p.add_argument("--eval-every", type=int, default=5)
    p.add_argument("--eval-games", type=int, default=20)
    p.add_argument("--save-every", type=int, default=1)
    # AlphaZero ハイパーパラメータ
    p.add_argument("--games-per-iter", type=int, default=AZConfig.games_per_iter)
    p.add_argument(
        "--parallel-games",
        type=int,
        default=AZConfig.parallel_games,
        help="自己対戦を同時に進める局の数（葉を局をまたいで 1 回の BatchSimulate / NN 推論にまとめる。games-per-iter の約数にすると無駄が少ない）",
    )
    p.add_argument(
        "--self-play-workers",
        type=int,
        default=AZConfig.self_play_workers,
        help="自己対戦のプロセスの数（各プロセスが --parallel-games 局ずつ同時に進める。学習サーバーの RL_SIM_WORKERS と CPU を分け合う）",
    )
    p.add_argument(
        "--no-state-handles",
        action="store_true",
        help="自己対戦の局面を学習サーバーに覚えさせず、局面の JSON を毎回往復させる（前の方式。比較・切り分け用）",
    )
    p.add_argument("--train-steps-per-iter", type=int, default=AZConfig.train_steps_per_iter)
    p.add_argument("--simulations", type=int, default=MCTSConfig.n_simulations, help="自己対戦時の 1 手あたり探索回数")
    p.add_argument("--sim-batch", type=int, default=MCTSConfig.batch_size, help="1 回の BatchSimulate で展開する葉の数")
    p.add_argument("--eval-simulations", type=int, default=AZConfig.eval_simulations)
    p.add_argument("--c-puct", type=float, default=MCTSConfig.c_puct)
    p.add_argument(
        "--dirichlet-alpha",
        type=float,
        default=MCTSConfig.dirichlet_alpha,
        help="ルートノイズの Dirichlet α（合法手が多いゲームほど小さく。将棋は 0.15 程度）",
    )
    p.add_argument("--temp-moves", type=int, default=AZConfig.temp_moves)
    p.add_argument("--max-moves", type=int, default=AZConfig.max_moves, help="1 局の手数上限（0 = 無制限）。超えたら引き分け")
    p.add_argument("--channels", type=int, default=AZConfig.channels)
    p.add_argument("--blocks", type=int, default=AZConfig.blocks)
    p.add_argument("--lr", type=float, default=AZConfig.lr)
    p.add_argument("--batch-size", type=int, default=AZConfig.batch_size)
    p.add_argument("--buffer-size", type=int, default=AZConfig.buffer_size)
    args = p.parse_args()

    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)

    cfg = AZConfig(
        channels=args.channels,
        blocks=args.blocks,
        lr=args.lr,
        batch_size=args.batch_size,
        buffer_size=args.buffer_size,
        train_steps_per_iter=args.train_steps_per_iter,
        games_per_iter=args.games_per_iter,
        parallel_games=args.parallel_games,
        self_play_workers=args.self_play_workers,
        state_handles=not args.no_state_handles,
        temp_moves=args.temp_moves,
        eval_simulations=args.eval_simulations,
        max_moves=args.max_moves,
        mcts=MCTSConfig(
            n_simulations=args.simulations,
            batch_size=args.sim_batch,
            c_puct=args.c_puct,
            dirichlet_alpha=args.dirichlet_alpha,
        ),
    )

    with GrpcGameEnv(args.address, game_type=args.game) as env:
        if args.resume:
            agent, meta = load_checkpoint(args.resume, device=args.device)
            if not isinstance(agent, AZAgent):
                raise SystemExit(f"{args.resume} is not an AlphaZero checkpoint (format={meta['format']})")
            print(f"resumed from {args.resume} (games={meta['games_played']})")
            agent.cfg.parallel_games = args.parallel_games
            agent.cfg.self_play_workers = args.self_play_workers
            agent.cfg.state_handles = not args.no_state_handles
        else:
            obs, _, _ = env.reset()
            spec = get_game_spec(env.game_type, obs.shape[0], env.declared)
            print(f"game spec: {spec.description}")
            agent = AZAgent(spec, obs.shape[0], cfg, device=args.device)
        print(
            f"device={agent.device} iterations={args.iterations} games/iter={agent.cfg.games_per_iter} "
            f"parallel={agent.cfg.parallel_games} workers={agent.cfg.self_play_workers} sims={agent.cfg.mcts.n_simulations} out={args.out}"
        )
        try:
            train(
                env,
                agent,
                iterations=args.iterations,
                out=Path(args.out),
                eval_every=args.eval_every,
                eval_games=args.eval_games,
                save_every=args.save_every,
            )
        finally:
            agent.close()


if __name__ == "__main__":
    main()
