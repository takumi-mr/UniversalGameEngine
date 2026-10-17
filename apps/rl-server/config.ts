// apps/rl-server/config.ts
import { fileURLToPath } from "node:url";

/** gRPC のポート。本番のゲームサーバー（50051）と同じマシンで動かせるように別の既定にする */
export const RL_GRPC_PORT: number | string = process.env.RL_GRPC_PORT || 50052;

/**
 * 待ち受けるアドレス。学習サーバーは無認証でマスクなしの局面を返すので、既定はこのマシンの中だけ。
 * Colab のように別のマシン（コンテナ）から繋ぐときだけ 0.0.0.0 などにする
 */
export const RL_GRPC_HOST: string = process.env.RL_GRPC_HOST || "127.0.0.1";

/**
 * 環境（CreateGame で作ったもの）を、使われないまま残しておく時間（ms）。
 * 学習ループが CloseGame を呼ばずに落ちても、環境がメモリに残り続けないようにする
 */
export const RL_ENV_IDLE_MS = Math.max(1000, Number(process.env.RL_ENV_IDLE_MS) || 10 * 60 * 1000);

/** 同時に持てる環境の数の上限。超えたら CreateGame は RESOURCE_EXHAUSTED */
export const RL_MAX_ENVS = Math.max(1, Number(process.env.RL_MAX_ENVS) || 4096);

/**
 * ビルド済みの拡張機能（`uge-ext build` の出力）を置くディレクトリ。ゲームサーバーの EXTENSIONS_DIR と同じ形式で、
 * 起動時に読み込む。管理画面からインストールしたゲーム（ゲームサーバーのストア）は読まないので、学習するならここに置く
 */
export const EXTENSIONS_DIR: string =
  process.env.EXTENSIONS_DIR ||
  fileURLToPath(new URL("../../installed-extensions", import.meta.url));
