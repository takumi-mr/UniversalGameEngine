// packages/sdk/prediction/index.ts
//
// クライアント側予測（自分の入力の即時適用とサーバー確定状態との照合）と、
// ロールバック方式のネットコード向け入力予測（相手の入力の予測）のモジュール。
// SDK の一部（`@engine/sdk/prediction`）。ゲームエンジン（@engine/shared）にもバックエンドにも依存しない。
export {
  type InputPredictor,
  type InputEquality,
  defaultInputEquality,
} from "@engine/sdk/prediction/InputPredictor";
export { HoldLastInputPredictor } from "@engine/sdk/prediction/HoldLastInputPredictor";
export { PredictionStats, type PredictionSummary } from "@engine/sdk/prediction/PredictionStats";
export {
  evaluatePredictor,
  type RecordedFrame,
  type EvaluateOptions,
} from "@engine/sdk/prediction/evaluate";
export {
  PredictiveEngine,
  type PredictiveAction,
  type PredictiveEngineMetrics,
  type ReconcileOptions,
  type ReconcileResult,
} from "@engine/sdk/prediction/PredictiveEngine";
