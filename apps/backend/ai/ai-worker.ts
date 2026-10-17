// apps/backend/ai/ai-worker.ts
// Worker スレッド本体。このファイルは Worker として起動され、
// メインスレッドから渡されたゲーム状態・合法手を受け取り AI 計算を行い結果を返す。
import { parentPort } from "worker_threads";
import { EXTENSIONS_DIR } from "@engine/backend/config";
import { loadBundlesFromDir, readBundleAt } from "@engine/extension-host/bundleDir";
import { gameRegistry, registerExtensions } from "@engine/extension-host";
import { createSearchPlayer } from "@engine/shared/ai/createSearchPlayer";
import type { BaseGameAction } from "@engine/shared";

export interface WorkerRequest {
  /** 要求の一意な識別子（リクエスト・レスポンスの対応付けに使用） */
  requestId: string;
  /** AI の種別 */
  aiType: "minimax" | "mcts";
  /** ゲームタイプ（GameRegistry のキー） */
  gameType: string;
  /** AI 自身のプレイヤー ID */
  playerId: string;
  /** 現在のゲーム状態（JSON シリアライズ済み） */
  stateJson: string;
  /** 合法手リスト（JSON シリアライズ済み） */
  legalActionsJson: string;
  /**
   * stateJson が AI 視点でマスクされた状態か（AI から見えない情報がある）。
   * true なら見えない部分を決定化で埋めて読む（決定化の無いゲームは合法手からランダム）
   */
  hiddenInformation?: boolean;
  /**
   * gameType が管理画面からインストールした拡張機能のゲームなら、その展開先のディレクトリ。
   * Worker はストアに触らないので、知らないゲームはここから読み込む
   */
  bundleRoot?: string;
  /** 部屋を作ったときのルールのバージョン（この版を動かせる定義で読む） */
  rulesVersion?: string;
  /** "analyze": 手を選ぶ代わりに、全合法手の評価（MoveEvaluation[]）を返す（リプレイの解析） */
  mode?: "move" | "analyze";
  /** AI オプション（深さ上限, イテレーション数 等） */
  options?: {
    maxDepth?: number;
    iterations?: number;
    timeLimitMs?: number;
    explorationConstant?: number;
    thinkDelayMs?: number;
  };
}

export interface WorkerResponse {
  requestId: string;
  /** 決定されたアクション（JSON シリアライズ済み）、手が無ければ null */
  actionJson: string | null;
  /** mode が analyze のとき、全合法手の評価（JSON）。この AI が評価を返せなければ null */
  analysisJson?: string | null;
  error?: string;
}

if (!parentPort) {
  throw new Error(
    "[ai-worker] parentPort が null です。このファイルは Worker として実行する必要があります。",
  );
}

// 決定化の無いゲームでは探索系 AI がランダムに指すことを、ゲームタイプごとに 1 回だけ知らせる
const warnedNoDeterminizer = new Set<string>();
function warnNoDeterminizer(gameType: string): void {
  if (warnedNoDeterminizer.has(gameType)) return;
  warnedNoDeterminizer.add(gameType);
  console.warn(
    `[ai-worker] ${gameType} has hidden information but no determinizer; ` +
      "search AIs play random legal moves instead of peeking at hidden state",
  );
}

// Worker はメインスレッドとレジストリを共有しないので、ビルド済みの拡張機能もここで読み込む
// EXTENSIONS_DIR に手で置いたものは起動時に、管理画面からインストールしたものは要求に付いてきた bundleRoot から読む
const bundlesLoaded = loadBundlesFromDir(EXTENSIONS_DIR);
const loadedRoots = new Map<string, Promise<void>>();

/** 管理画面からインストールした拡張機能を（ディレクトリごとに 1 回だけ）読み込んで登録する */
function loadBundleRoot(root: string): Promise<void> {
  let loading = loadedRoots.get(root);
  if (!loading) {
    // 同じゲームの別の版が登録済みでもよい（拡張機能の更新）。現行は変えない（Worker は版を指定して引く）
    loading = readBundleAt(root).then(({ extensions }) =>
      registerExtensions(extensions, { allowVersions: true, makeCurrent: false }),
    );
    loadedRoots.set(root, loading);
  }
  return loading;
}

parentPort.on("message", async (req: WorkerRequest) => {
  const { requestId, aiType, gameType, playerId, stateJson, legalActionsJson, options } = req;

  try {
    await bundlesLoaded;
    if (!gameRegistry.resolveDefinition(gameType, req.rulesVersion) && req.bundleRoot) {
      await loadBundleRoot(req.bundleRoot);
    }
    const def = gameRegistry.resolveDefinition(gameType, req.rulesVersion);
    if (!def) {
      const res: WorkerResponse = {
        requestId,
        actionJson: null,
        error: `Unknown game type: ${gameType}`,
      };
      parentPort!.postMessage(res);
      return;
    }

    const state = JSON.parse(stateJson);
    const legalActions = JSON.parse(legalActionsJson);

    const { player, kind } = createSearchPlayer(
      def,
      aiType,
      playerId,
      req.hiddenInformation ?? false,
      options,
    );
    if (kind === "random-no-determinizer") warnNoDeterminizer(gameType);
    if (req.mode === "analyze") {
      const moves = player.analyzeMoves
        ? await player.analyzeMoves(state, legalActions, {
            hiddenInformation: req.hiddenInformation ?? false,
          })
        : null;
      const res: WorkerResponse = {
        requestId,
        actionJson: null,
        analysisJson: moves ? JSON.stringify(moves) : null,
      };
      parentPort!.postMessage(res);
      return;
    }
    const action: BaseGameAction | null = await player.computeNextMove(state, legalActions);

    const res: WorkerResponse = {
      requestId,
      actionJson: action !== null ? JSON.stringify(action) : null,
    };
    parentPort!.postMessage(res);
  } catch (err: unknown) {
    const res: WorkerResponse = {
      requestId,
      actionJson: null,
      error: err instanceof Error ? err.message : String(err),
    };
    parentPort!.postMessage(res);
  }
});
