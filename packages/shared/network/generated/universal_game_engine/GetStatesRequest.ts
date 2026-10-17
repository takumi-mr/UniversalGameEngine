// Original file: network/game.proto

import type { Long } from "@grpc/proto-loader";

export interface GetStatesRequest {
  handles?: (number | string | Long)[];
}

export interface GetStatesRequest__Output {
  handles: string[];
}
