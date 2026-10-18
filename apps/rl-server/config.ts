// apps/rl-server/config.ts
import { availableParallelism } from "node:os";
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

/**
 * 1 回の gRPC メッセージの大きさの上限（バイト）。既定の 4 MiB では、局面が大きいゲーム（囲碁の終盤など）の
 * BatchSimulate が収まらないことがあるので広げる（Python 側 env.py の MAX_MESSAGE_BYTES と同じ値）
 */
export const RL_GRPC_MAX_MESSAGE_BYTES = Math.max(
  4 * 1024 * 1024,
  Number(process.env.RL_GRPC_MAX_MESSAGE_BYTES) || 64 * 1024 * 1024,
);

/**
 * 局面の番号（RegisterStates / SimulateHandles）で覚えた局面のグループを、使われないまま残しておく時間（ms）。
 * クライアントが ReleaseStates を呼ばずに落ちても、局面がメモリに残り続けないようにする
 */
export const RL_STATE_IDLE_MS = Math.max(
  1000,
  Number(process.env.RL_STATE_IDLE_MS) || 10 * 60 * 1000,
);

/** 同時に持てる環境の数の上限。超えたら CreateGame は RESOURCE_EXHAUSTED */
export const RL_MAX_ENVS = Math.max(1, Number(process.env.RL_MAX_ENVS) || 4096);

const nonNegativeInt = (raw: string | undefined): number | undefined => {
  const n = Number(raw);
  return raw !== undefined && raw !== "" && Number.isInteger(n) && n >= 0 ? n : undefined;
};

/**
 * BatchSimulate を並列に計算する Worker の数。0 ならメインスレッドだけで計算する。
 * 既定は論理 CPU の数の半分（おおよそ物理コアの数。16 論理 CPU のマシンでは 8 が最も速く、12 以上では遅くなった）。
 * 同じマシンで Python の学習（PyTorch）も CPU を使うので、取り合うなら減らす
 */
export const RL_SIM_WORKERS: number =
  nonNegativeInt(process.env.RL_SIM_WORKERS) ?? Math.max(1, Math.floor(availableParallelism() / 2));

/**
 * 1 つの Worker に渡す局面の最小の件数（Worker とのやりとりの手間が、分けて速くなる分より大きくならないように）。
 * 将棋の計測では 4 が最も速かった（x16 を 4 つに分ける方が、16 のまま 1 つの Worker に任せるより 2 倍速い）
 */
export const RL_SIM_MIN_CHUNK: number = Math.max(
  1,
  nonNegativeInt(process.env.RL_SIM_MIN_CHUNK) ?? 4,
);

/**
 * EXTENSIONS_DIR のバンドルを信頼して、サンドボックス（@engine/extension-sandbox）に入れずにネイティブで動かすか（既定 false）。
 * `true` / `1` で有効。学習の速さ（BatchSimulate）がネイティブと同じになる代わりに、バンドルのコードはこのプロセスの権限で
 * 何でもできる（ファイル・環境変数・ネットワーク）。中身を確かめた、自分で置いたバンドルだけのときに使う
 */
export const RL_TRUST_EXTENSIONS: boolean = ["1", "true"].includes(
  (process.env.RL_TRUST_EXTENSIONS ?? "").toLowerCase(),
);

/**
 * ビルド済みの拡張機能（`uge-ext build` の出力）を置くディレクトリ。ゲームサーバーの EXTENSIONS_DIR と同じ形式で、
 * 起動時に読み込む。管理画面からインストールしたゲーム（ゲームサーバーのストア）は読まないので、学習するならここに置く
 */
export const EXTENSIONS_DIR: string =
  process.env.EXTENSIONS_DIR ||
  fileURLToPath(new URL("../../installed-extensions", import.meta.url));
