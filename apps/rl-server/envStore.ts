// apps/rl-server/envStore.ts
//
// 学習の環境（RlEnvironment）を ID で持つ。プロセスのメモリにだけあり、保存・他のプロセスとの共有はしない
// （学習サーバーは 1 プロセスで動かす前提。ゲームサーバーのようなロック・ストア・配信は要らない）。
// しばらく使われない環境は sweepIdleEnvs で捨てる。
import { randomUUID } from "node:crypto";
import type { RlEnvironment } from "@engine/shared/rl/RlEnvironment";
import { RL_ENV_IDLE_MS, RL_MAX_ENVS } from "@engine/rl-server/config";

interface Entry {
  env: RlEnvironment;
  lastUsed: number;
}

const envs = new Map<string, Entry>();

/** 環境を登録して ID を返す。上限に達していれば null */
export function addEnv(env: RlEnvironment): string | null {
  if (envs.size >= RL_MAX_ENVS) return null;
  const id = randomUUID();
  envs.set(id, { env, lastUsed: Date.now() });
  return id;
}

/** 環境を取り出す（使った時刻を更新する） */
export function getEnv(id: string): RlEnvironment | undefined {
  const entry = envs.get(id);
  if (!entry) return undefined;
  entry.lastUsed = Date.now();
  return entry.env;
}

export function removeEnv(id: string): boolean {
  return envs.delete(id);
}

export function envCount(): number {
  return envs.size;
}

/** テスト用: 全部捨てる */
export function clearEnvs(): void {
  envs.clear();
}

/** idleMs より長く使われていない環境を捨て、捨てた数を返す */
export function sweepIdleEnvs(now: number = Date.now(), idleMs: number = RL_ENV_IDLE_MS): number {
  let removed = 0;
  for (const [id, entry] of envs) {
    if (now - entry.lastUsed > idleMs) {
      envs.delete(id);
      removed++;
    }
  }
  return removed;
}

/** 定期的に sweepIdleEnvs を回す。止める関数を返す */
export function startIdleSweeper(
  intervalMs: number = Math.min(60_000, RL_ENV_IDLE_MS),
): () => void {
  const timer = setInterval(() => {
    const removed = sweepIdleEnvs();
    if (removed > 0) console.log(`[rl-server] dropped ${removed} idle env(s); ${envs.size} left`);
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
