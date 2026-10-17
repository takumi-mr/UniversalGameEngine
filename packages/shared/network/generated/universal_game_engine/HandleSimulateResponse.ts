// Original file: network/game.proto

import type { Long } from "@grpc/proto-loader";

export interface HandleSimulateResponse {
  handle?: number | string | Long;
  stateTensor?: (number | string)[];
  legalActionIds?: number[];
  reward?: number | string;
  isFinished?: boolean;
  activePlayers?: string[];
  error?: string;
}

export interface HandleSimulateResponse__Output {
  handle: string;
  stateTensor: number[];
  legalActionIds: number[];
  reward: number;
  isFinished: boolean;
  activePlayers: string[];
  error: string;
}
