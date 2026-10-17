// Original file: network/game.proto

export interface SubmitEvaluationRequest {
  evaluationId?: string;
  actionIds?: number[];
  values?: (number | string)[];
  visits?: number[];
  error?: string;
}

export interface SubmitEvaluationRequest__Output {
  evaluationId: string;
  actionIds: number[];
  values: number[];
  visits: number[];
  error: string;
}
