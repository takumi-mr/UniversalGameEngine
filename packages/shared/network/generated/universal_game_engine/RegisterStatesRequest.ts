// Original file: network/game.proto

export interface RegisterStatesRequest {
  group?: string;
  stateJson?: string[];
  gameType?: string;
}

export interface RegisterStatesRequest__Output {
  group: string;
  stateJson: string[];
  gameType: string;
}
