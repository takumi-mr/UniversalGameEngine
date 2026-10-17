"""gRPC Simulate / BatchSimulate のスループットを測る（木探索が実用速度で回るかの確認用）。

    学習サーバー（task rl）を起動した上で:
    python apps/ml/scripts/bench_simulate.py --address localhost:50052
    python apps/ml/scripts/bench_simulate.py --game shogi --clients 4   # 4 プロセスから同時に BatchSimulate

学習サーバーは BatchSimulate を Worker に分けて並列に計算する（RL_SIM_WORKERS。0 で並列にしない）。
--clients は自己対戦を何局も同時に回すときの負荷（クライアントごとに別プロセス）。
"""

from __future__ import annotations

import argparse
import multiprocessing as mp
import random
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from uge_rl.env import DEFAULT_ADDRESS, GrpcGameEnv  # noqa: E402


def bench_unary(env: GrpcGameEnv, n: int) -> float:
    """1 手ずつ Simulate を連鎖させる（1 RPC = 1 ノード展開）。"""
    _, legal, active = env.reset()
    state, mover = env.state_json, active[0]
    t0 = time.perf_counter()
    for _ in range(n):
        res = env.simulate(state, mover, int(random.choice(legal.tolist())))
        assert res.ok, res.error
        if res.done:
            _, legal, active = env.reset()
            state, mover = env.state_json, active[0]
        else:
            state, mover, legal = res.state_json, res.next_player, res.legal_actions
    return n / (time.perf_counter() - t0)


def bench_batch(env: GrpcGameEnv, n: int, batch: int) -> float:
    """ルート局面の合法手を batch 件になるまで並べて一括展開（MCTS の展開に相当）。"""
    _, legal, active = env.reset()
    root, mover = env.state_json, active[0]
    items = [(root, mover, int(legal[i % len(legal)])) for i in range(batch)]
    done = 0
    t0 = time.perf_counter()
    while done < n:
        results = env.simulate_batch(items)
        assert all(r.ok for r in results)
        done += len(results)
    return done / (time.perf_counter() - t0)


def _client(args: tuple[str, str, int, int]) -> float:
    address, game, n, batch = args
    with GrpcGameEnv(address, game_type=game) as env:
        return bench_batch(env, n, batch)


def bench_clients(address: str, game: str, n: int, batch: int, clients: int) -> float:
    """clients 個のプロセスから同時に BatchSimulate を投げたときの合計のスループット。"""
    with mp.get_context("spawn").Pool(clients) as pool:
        t0 = time.perf_counter()
        pool.map(_client, [(address, game, n, batch)] * clients)
        return clients * n / (time.perf_counter() - t0)


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--address", default=DEFAULT_ADDRESS, help="学習サーバー（task rl）の gRPC アドレス")
    p.add_argument("--game", default="reversi")
    p.add_argument("--n", type=int, default=3000)
    p.add_argument("--batches", default="16,64,256")
    p.add_argument("--clients", type=int, default=1, help="同時に投げるクライアント（プロセス）の数")
    args = p.parse_args()

    if args.clients > 1:
        for b in (int(x) for x in args.batches.split(",")):
            total = bench_clients(args.address, args.game, args.n, b, args.clients)
            print(f"BatchSimulate x{b:<4} x {args.clients} clients: {total:8.0f} sims/s (total)")
        return

    with GrpcGameEnv(args.address, game_type=args.game) as env:
        print(f"unary Simulate   : {bench_unary(env, args.n):8.0f} sims/s")
        for b in (int(x) for x in args.batches.split(",")):
            print(f"BatchSimulate x{b:<4}: {bench_batch(env, args.n, b):8.0f} sims/s")


if __name__ == "__main__":
    main()
