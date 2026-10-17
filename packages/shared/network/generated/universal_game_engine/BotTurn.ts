// Original file: network/game.proto

export interface BotTurn {
  gameId?: string;
  gameType?: string;
  playerId?: string;
  stateTensor?: (number | string)[];
  legalActionIds?: number[];
  stateJson?: string;
  evaluationId?: string;
}

export interface BotTurn__Output {
  gameId: string;
  gameType: string;
  playerId: string;
  stateTensor: number[];
  legalActionIds: number[];
  stateJson: string;
  evaluationId: string;
}
