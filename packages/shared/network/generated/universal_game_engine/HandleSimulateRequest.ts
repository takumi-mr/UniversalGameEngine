// Original file: network/game.proto

import type { Long } from "@grpc/proto-loader";

export interface HandleSimulateRequest {
  handle?: number | string | Long;
  playerId?: string;
  actionId?: number;
}

export interface HandleSimulateRequest__Output {
  handle: string;
  playerId: string;
  actionId: number;
}
