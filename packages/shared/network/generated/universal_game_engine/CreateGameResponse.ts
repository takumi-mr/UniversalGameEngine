// Original file: network/game.proto

export interface CreateGameResponse {
  gameId?: string;
  actionCount?: number;
  observationShape?: number[];
}

export interface CreateGameResponse__Output {
  gameId: string;
  actionCount: number;
  observationShape: number[];
}
