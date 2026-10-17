import type * as grpc from "@grpc/grpc-js";
import type { MessageTypeDefinition } from "@grpc/proto-loader";

import type {
  GameServiceClient as _universal_game_engine_GameServiceClient,
  GameServiceDefinition as _universal_game_engine_GameServiceDefinition,
} from "./universal_game_engine/GameService";
import type {
  TrainingServiceClient as _universal_game_engine_TrainingServiceClient,
  TrainingServiceDefinition as _universal_game_engine_TrainingServiceDefinition,
} from "./universal_game_engine/TrainingService";

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new (...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  universal_game_engine: {
    BatchSimulateRequest: MessageTypeDefinition;
    BatchSimulateResponse: MessageTypeDefinition;
    BotTurn: MessageTypeDefinition;
    ChatMessage: MessageTypeDefinition;
    CloseGameRequest: MessageTypeDefinition;
    CommonResponse: MessageTypeDefinition;
    CreateGameRequest: MessageTypeDefinition;
    CreateGameResponse: MessageTypeDefinition;
    DispatchActionRequest: MessageTypeDefinition;
    GameAction: MessageTypeDefinition;
    GameEvent: MessageTypeDefinition;
    GameMetadata: MessageTypeDefinition;
    GameService: SubtypeConstructor<
      typeof grpc.Client,
      _universal_game_engine_GameServiceClient
    > & { service: _universal_game_engine_GameServiceDefinition };
    GameStateUpdate: MessageTypeDefinition;
    GetStatesRequest: MessageTypeDefinition;
    GetStatesResponse: MessageTypeDefinition;
    HandleSimulateRequest: MessageTypeDefinition;
    HandleSimulateResponse: MessageTypeDefinition;
    JoinGameRequest: MessageTypeDefinition;
    JoinSuccess: MessageTypeDefinition;
    RegisterStatesRequest: MessageTypeDefinition;
    RegisterStatesResponse: MessageTypeDefinition;
    ReleaseStatesRequest: MessageTypeDefinition;
    ResetGameRequest: MessageTypeDefinition;
    ResetGameResponse: MessageTypeDefinition;
    ServeBotRequest: MessageTypeDefinition;
    SimulateHandlesRequest: MessageTypeDefinition;
    SimulateHandlesResponse: MessageTypeDefinition;
    SimulateRequest: MessageTypeDefinition;
    SimulateResponse: MessageTypeDefinition;
    StepRequest: MessageTypeDefinition;
    StepResponse: MessageTypeDefinition;
    SubmitEvaluationRequest: MessageTypeDefinition;
    SubmitTurnRequest: MessageTypeDefinition;
    TrainingService: SubtypeConstructor<
      typeof grpc.Client,
      _universal_game_engine_TrainingServiceClient
    > & { service: _universal_game_engine_TrainingServiceDefinition };
    WaitForTurnRequest: MessageTypeDefinition;
    WaitForTurnResponse: MessageTypeDefinition;
  };
}
