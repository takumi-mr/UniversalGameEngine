// Original file: network/game.proto

import type { Long } from "@grpc/proto-loader";

export interface RegisterStatesResponse {
  handles?: (number | string | Long)[];
}

export interface RegisterStatesResponse__Output {
  handles: string[];
}
