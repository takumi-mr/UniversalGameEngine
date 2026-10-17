// Original file: network/game.proto

import type { Long } from "@grpc/proto-loader";

export interface ReleaseStatesRequest {
  handles?: (number | string | Long)[];
  groups?: string[];
}

export interface ReleaseStatesRequest__Output {
  handles: string[];
  groups: string[];
}
