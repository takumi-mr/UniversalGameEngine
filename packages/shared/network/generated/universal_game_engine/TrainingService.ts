// Original file: network/game.proto

import type * as grpc from "@grpc/grpc-js";
import type { MethodDefinition } from "@grpc/proto-loader";
import type {
  BatchSimulateRequest as _universal_game_engine_BatchSimulateRequest,
  BatchSimulateRequest__Output as _universal_game_engine_BatchSimulateRequest__Output,
} from "../universal_game_engine/BatchSimulateRequest";
import type {
  BatchSimulateResponse as _universal_game_engine_BatchSimulateResponse,
  BatchSimulateResponse__Output as _universal_game_engine_BatchSimulateResponse__Output,
} from "../universal_game_engine/BatchSimulateResponse";
import type {
  CloseGameRequest as _universal_game_engine_CloseGameRequest,
  CloseGameRequest__Output as _universal_game_engine_CloseGameRequest__Output,
} from "../universal_game_engine/CloseGameRequest";
import type {
  CommonResponse as _universal_game_engine_CommonResponse,
  CommonResponse__Output as _universal_game_engine_CommonResponse__Output,
} from "../universal_game_engine/CommonResponse";
import type {
  CreateGameRequest as _universal_game_engine_CreateGameRequest,
  CreateGameRequest__Output as _universal_game_engine_CreateGameRequest__Output,
} from "../universal_game_engine/CreateGameRequest";
import type {
  CreateGameResponse as _universal_game_engine_CreateGameResponse,
  CreateGameResponse__Output as _universal_game_engine_CreateGameResponse__Output,
} from "../universal_game_engine/CreateGameResponse";
import type {
  GetStatesRequest as _universal_game_engine_GetStatesRequest,
  GetStatesRequest__Output as _universal_game_engine_GetStatesRequest__Output,
} from "../universal_game_engine/GetStatesRequest";
import type {
  GetStatesResponse as _universal_game_engine_GetStatesResponse,
  GetStatesResponse__Output as _universal_game_engine_GetStatesResponse__Output,
} from "../universal_game_engine/GetStatesResponse";
import type {
  RegisterStatesRequest as _universal_game_engine_RegisterStatesRequest,
  RegisterStatesRequest__Output as _universal_game_engine_RegisterStatesRequest__Output,
} from "../universal_game_engine/RegisterStatesRequest";
import type {
  RegisterStatesResponse as _universal_game_engine_RegisterStatesResponse,
  RegisterStatesResponse__Output as _universal_game_engine_RegisterStatesResponse__Output,
} from "../universal_game_engine/RegisterStatesResponse";
import type {
  ReleaseStatesRequest as _universal_game_engine_ReleaseStatesRequest,
  ReleaseStatesRequest__Output as _universal_game_engine_ReleaseStatesRequest__Output,
} from "../universal_game_engine/ReleaseStatesRequest";
import type {
  ResetGameRequest as _universal_game_engine_ResetGameRequest,
  ResetGameRequest__Output as _universal_game_engine_ResetGameRequest__Output,
} from "../universal_game_engine/ResetGameRequest";
import type {
  ResetGameResponse as _universal_game_engine_ResetGameResponse,
  ResetGameResponse__Output as _universal_game_engine_ResetGameResponse__Output,
} from "../universal_game_engine/ResetGameResponse";
import type {
  SimulateHandlesRequest as _universal_game_engine_SimulateHandlesRequest,
  SimulateHandlesRequest__Output as _universal_game_engine_SimulateHandlesRequest__Output,
} from "../universal_game_engine/SimulateHandlesRequest";
import type {
  SimulateHandlesResponse as _universal_game_engine_SimulateHandlesResponse,
  SimulateHandlesResponse__Output as _universal_game_engine_SimulateHandlesResponse__Output,
} from "../universal_game_engine/SimulateHandlesResponse";
import type {
  SimulateRequest as _universal_game_engine_SimulateRequest,
  SimulateRequest__Output as _universal_game_engine_SimulateRequest__Output,
} from "../universal_game_engine/SimulateRequest";
import type {
  SimulateResponse as _universal_game_engine_SimulateResponse,
  SimulateResponse__Output as _universal_game_engine_SimulateResponse__Output,
} from "../universal_game_engine/SimulateResponse";
import type {
  StepRequest as _universal_game_engine_StepRequest,
  StepRequest__Output as _universal_game_engine_StepRequest__Output,
} from "../universal_game_engine/StepRequest";
import type {
  StepResponse as _universal_game_engine_StepResponse,
  StepResponse__Output as _universal_game_engine_StepResponse__Output,
} from "../universal_game_engine/StepResponse";

export interface TrainingServiceClient extends grpc.Client {
  BatchSimulate(
    argument: _universal_game_engine_BatchSimulateRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_BatchSimulateResponse__Output>,
  ): grpc.ClientUnaryCall;
  BatchSimulate(
    argument: _universal_game_engine_BatchSimulateRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_BatchSimulateResponse__Output>,
  ): grpc.ClientUnaryCall;
  BatchSimulate(
    argument: _universal_game_engine_BatchSimulateRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_BatchSimulateResponse__Output>,
  ): grpc.ClientUnaryCall;
  BatchSimulate(
    argument: _universal_game_engine_BatchSimulateRequest,
    callback: grpc.requestCallback<_universal_game_engine_BatchSimulateResponse__Output>,
  ): grpc.ClientUnaryCall;
  batchSimulate(
    argument: _universal_game_engine_BatchSimulateRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_BatchSimulateResponse__Output>,
  ): grpc.ClientUnaryCall;
  batchSimulate(
    argument: _universal_game_engine_BatchSimulateRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_BatchSimulateResponse__Output>,
  ): grpc.ClientUnaryCall;
  batchSimulate(
    argument: _universal_game_engine_BatchSimulateRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_BatchSimulateResponse__Output>,
  ): grpc.ClientUnaryCall;
  batchSimulate(
    argument: _universal_game_engine_BatchSimulateRequest,
    callback: grpc.requestCallback<_universal_game_engine_BatchSimulateResponse__Output>,
  ): grpc.ClientUnaryCall;

  CloseGame(
    argument: _universal_game_engine_CloseGameRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;
  CloseGame(
    argument: _universal_game_engine_CloseGameRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;
  CloseGame(
    argument: _universal_game_engine_CloseGameRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;
  CloseGame(
    argument: _universal_game_engine_CloseGameRequest,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;
  closeGame(
    argument: _universal_game_engine_CloseGameRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;
  closeGame(
    argument: _universal_game_engine_CloseGameRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;
  closeGame(
    argument: _universal_game_engine_CloseGameRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;
  closeGame(
    argument: _universal_game_engine_CloseGameRequest,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;

  CreateGame(
    argument: _universal_game_engine_CreateGameRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_CreateGameResponse__Output>,
  ): grpc.ClientUnaryCall;
  CreateGame(
    argument: _universal_game_engine_CreateGameRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_CreateGameResponse__Output>,
  ): grpc.ClientUnaryCall;
  CreateGame(
    argument: _universal_game_engine_CreateGameRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_CreateGameResponse__Output>,
  ): grpc.ClientUnaryCall;
  CreateGame(
    argument: _universal_game_engine_CreateGameRequest,
    callback: grpc.requestCallback<_universal_game_engine_CreateGameResponse__Output>,
  ): grpc.ClientUnaryCall;
  createGame(
    argument: _universal_game_engine_CreateGameRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_CreateGameResponse__Output>,
  ): grpc.ClientUnaryCall;
  createGame(
    argument: _universal_game_engine_CreateGameRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_CreateGameResponse__Output>,
  ): grpc.ClientUnaryCall;
  createGame(
    argument: _universal_game_engine_CreateGameRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_CreateGameResponse__Output>,
  ): grpc.ClientUnaryCall;
  createGame(
    argument: _universal_game_engine_CreateGameRequest,
    callback: grpc.requestCallback<_universal_game_engine_CreateGameResponse__Output>,
  ): grpc.ClientUnaryCall;

  GetStates(
    argument: _universal_game_engine_GetStatesRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_GetStatesResponse__Output>,
  ): grpc.ClientUnaryCall;
  GetStates(
    argument: _universal_game_engine_GetStatesRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_GetStatesResponse__Output>,
  ): grpc.ClientUnaryCall;
  GetStates(
    argument: _universal_game_engine_GetStatesRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_GetStatesResponse__Output>,
  ): grpc.ClientUnaryCall;
  GetStates(
    argument: _universal_game_engine_GetStatesRequest,
    callback: grpc.requestCallback<_universal_game_engine_GetStatesResponse__Output>,
  ): grpc.ClientUnaryCall;
  getStates(
    argument: _universal_game_engine_GetStatesRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_GetStatesResponse__Output>,
  ): grpc.ClientUnaryCall;
  getStates(
    argument: _universal_game_engine_GetStatesRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_GetStatesResponse__Output>,
  ): grpc.ClientUnaryCall;
  getStates(
    argument: _universal_game_engine_GetStatesRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_GetStatesResponse__Output>,
  ): grpc.ClientUnaryCall;
  getStates(
    argument: _universal_game_engine_GetStatesRequest,
    callback: grpc.requestCallback<_universal_game_engine_GetStatesResponse__Output>,
  ): grpc.ClientUnaryCall;

  RegisterStates(
    argument: _universal_game_engine_RegisterStatesRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_RegisterStatesResponse__Output>,
  ): grpc.ClientUnaryCall;
  RegisterStates(
    argument: _universal_game_engine_RegisterStatesRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_RegisterStatesResponse__Output>,
  ): grpc.ClientUnaryCall;
  RegisterStates(
    argument: _universal_game_engine_RegisterStatesRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_RegisterStatesResponse__Output>,
  ): grpc.ClientUnaryCall;
  RegisterStates(
    argument: _universal_game_engine_RegisterStatesRequest,
    callback: grpc.requestCallback<_universal_game_engine_RegisterStatesResponse__Output>,
  ): grpc.ClientUnaryCall;
  registerStates(
    argument: _universal_game_engine_RegisterStatesRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_RegisterStatesResponse__Output>,
  ): grpc.ClientUnaryCall;
  registerStates(
    argument: _universal_game_engine_RegisterStatesRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_RegisterStatesResponse__Output>,
  ): grpc.ClientUnaryCall;
  registerStates(
    argument: _universal_game_engine_RegisterStatesRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_RegisterStatesResponse__Output>,
  ): grpc.ClientUnaryCall;
  registerStates(
    argument: _universal_game_engine_RegisterStatesRequest,
    callback: grpc.requestCallback<_universal_game_engine_RegisterStatesResponse__Output>,
  ): grpc.ClientUnaryCall;

  ReleaseStates(
    argument: _universal_game_engine_ReleaseStatesRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;
  ReleaseStates(
    argument: _universal_game_engine_ReleaseStatesRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;
  ReleaseStates(
    argument: _universal_game_engine_ReleaseStatesRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;
  ReleaseStates(
    argument: _universal_game_engine_ReleaseStatesRequest,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;
  releaseStates(
    argument: _universal_game_engine_ReleaseStatesRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;
  releaseStates(
    argument: _universal_game_engine_ReleaseStatesRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;
  releaseStates(
    argument: _universal_game_engine_ReleaseStatesRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;
  releaseStates(
    argument: _universal_game_engine_ReleaseStatesRequest,
    callback: grpc.requestCallback<_universal_game_engine_CommonResponse__Output>,
  ): grpc.ClientUnaryCall;

  Reset(
    argument: _universal_game_engine_ResetGameRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_ResetGameResponse__Output>,
  ): grpc.ClientUnaryCall;
  Reset(
    argument: _universal_game_engine_ResetGameRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_ResetGameResponse__Output>,
  ): grpc.ClientUnaryCall;
  Reset(
    argument: _universal_game_engine_ResetGameRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_ResetGameResponse__Output>,
  ): grpc.ClientUnaryCall;
  Reset(
    argument: _universal_game_engine_ResetGameRequest,
    callback: grpc.requestCallback<_universal_game_engine_ResetGameResponse__Output>,
  ): grpc.ClientUnaryCall;
  reset(
    argument: _universal_game_engine_ResetGameRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_ResetGameResponse__Output>,
  ): grpc.ClientUnaryCall;
  reset(
    argument: _universal_game_engine_ResetGameRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_ResetGameResponse__Output>,
  ): grpc.ClientUnaryCall;
  reset(
    argument: _universal_game_engine_ResetGameRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_ResetGameResponse__Output>,
  ): grpc.ClientUnaryCall;
  reset(
    argument: _universal_game_engine_ResetGameRequest,
    callback: grpc.requestCallback<_universal_game_engine_ResetGameResponse__Output>,
  ): grpc.ClientUnaryCall;

  Simulate(
    argument: _universal_game_engine_SimulateRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_SimulateResponse__Output>,
  ): grpc.ClientUnaryCall;
  Simulate(
    argument: _universal_game_engine_SimulateRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_SimulateResponse__Output>,
  ): grpc.ClientUnaryCall;
  Simulate(
    argument: _universal_game_engine_SimulateRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_SimulateResponse__Output>,
  ): grpc.ClientUnaryCall;
  Simulate(
    argument: _universal_game_engine_SimulateRequest,
    callback: grpc.requestCallback<_universal_game_engine_SimulateResponse__Output>,
  ): grpc.ClientUnaryCall;
  simulate(
    argument: _universal_game_engine_SimulateRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_SimulateResponse__Output>,
  ): grpc.ClientUnaryCall;
  simulate(
    argument: _universal_game_engine_SimulateRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_SimulateResponse__Output>,
  ): grpc.ClientUnaryCall;
  simulate(
    argument: _universal_game_engine_SimulateRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_SimulateResponse__Output>,
  ): grpc.ClientUnaryCall;
  simulate(
    argument: _universal_game_engine_SimulateRequest,
    callback: grpc.requestCallback<_universal_game_engine_SimulateResponse__Output>,
  ): grpc.ClientUnaryCall;

  SimulateHandles(
    argument: _universal_game_engine_SimulateHandlesRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_SimulateHandlesResponse__Output>,
  ): grpc.ClientUnaryCall;
  SimulateHandles(
    argument: _universal_game_engine_SimulateHandlesRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_SimulateHandlesResponse__Output>,
  ): grpc.ClientUnaryCall;
  SimulateHandles(
    argument: _universal_game_engine_SimulateHandlesRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_SimulateHandlesResponse__Output>,
  ): grpc.ClientUnaryCall;
  SimulateHandles(
    argument: _universal_game_engine_SimulateHandlesRequest,
    callback: grpc.requestCallback<_universal_game_engine_SimulateHandlesResponse__Output>,
  ): grpc.ClientUnaryCall;
  simulateHandles(
    argument: _universal_game_engine_SimulateHandlesRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_SimulateHandlesResponse__Output>,
  ): grpc.ClientUnaryCall;
  simulateHandles(
    argument: _universal_game_engine_SimulateHandlesRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_SimulateHandlesResponse__Output>,
  ): grpc.ClientUnaryCall;
  simulateHandles(
    argument: _universal_game_engine_SimulateHandlesRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_SimulateHandlesResponse__Output>,
  ): grpc.ClientUnaryCall;
  simulateHandles(
    argument: _universal_game_engine_SimulateHandlesRequest,
    callback: grpc.requestCallback<_universal_game_engine_SimulateHandlesResponse__Output>,
  ): grpc.ClientUnaryCall;

  Step(
    argument: _universal_game_engine_StepRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_StepResponse__Output>,
  ): grpc.ClientUnaryCall;
  Step(
    argument: _universal_game_engine_StepRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_StepResponse__Output>,
  ): grpc.ClientUnaryCall;
  Step(
    argument: _universal_game_engine_StepRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_StepResponse__Output>,
  ): grpc.ClientUnaryCall;
  Step(
    argument: _universal_game_engine_StepRequest,
    callback: grpc.requestCallback<_universal_game_engine_StepResponse__Output>,
  ): grpc.ClientUnaryCall;
  step(
    argument: _universal_game_engine_StepRequest,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_StepResponse__Output>,
  ): grpc.ClientUnaryCall;
  step(
    argument: _universal_game_engine_StepRequest,
    metadata: grpc.Metadata,
    callback: grpc.requestCallback<_universal_game_engine_StepResponse__Output>,
  ): grpc.ClientUnaryCall;
  step(
    argument: _universal_game_engine_StepRequest,
    options: grpc.CallOptions,
    callback: grpc.requestCallback<_universal_game_engine_StepResponse__Output>,
  ): grpc.ClientUnaryCall;
  step(
    argument: _universal_game_engine_StepRequest,
    callback: grpc.requestCallback<_universal_game_engine_StepResponse__Output>,
  ): grpc.ClientUnaryCall;
}

export interface TrainingServiceHandlers extends grpc.UntypedServiceImplementation {
  BatchSimulate: grpc.handleUnaryCall<
    _universal_game_engine_BatchSimulateRequest__Output,
    _universal_game_engine_BatchSimulateResponse
  >;

  CloseGame: grpc.handleUnaryCall<
    _universal_game_engine_CloseGameRequest__Output,
    _universal_game_engine_CommonResponse
  >;

  CreateGame: grpc.handleUnaryCall<
    _universal_game_engine_CreateGameRequest__Output,
    _universal_game_engine_CreateGameResponse
  >;

  GetStates: grpc.handleUnaryCall<
    _universal_game_engine_GetStatesRequest__Output,
    _universal_game_engine_GetStatesResponse
  >;

  RegisterStates: grpc.handleUnaryCall<
    _universal_game_engine_RegisterStatesRequest__Output,
    _universal_game_engine_RegisterStatesResponse
  >;

  ReleaseStates: grpc.handleUnaryCall<
    _universal_game_engine_ReleaseStatesRequest__Output,
    _universal_game_engine_CommonResponse
  >;

  Reset: grpc.handleUnaryCall<
    _universal_game_engine_ResetGameRequest__Output,
    _universal_game_engine_ResetGameResponse
  >;

  Simulate: grpc.handleUnaryCall<
    _universal_game_engine_SimulateRequest__Output,
    _universal_game_engine_SimulateResponse
  >;

  SimulateHandles: grpc.handleUnaryCall<
    _universal_game_engine_SimulateHandlesRequest__Output,
    _universal_game_engine_SimulateHandlesResponse
  >;

  Step: grpc.handleUnaryCall<
    _universal_game_engine_StepRequest__Output,
    _universal_game_engine_StepResponse
  >;
}

export interface TrainingServiceDefinition extends grpc.ServiceDefinition {
  BatchSimulate: MethodDefinition<
    _universal_game_engine_BatchSimulateRequest,
    _universal_game_engine_BatchSimulateResponse,
    _universal_game_engine_BatchSimulateRequest__Output,
    _universal_game_engine_BatchSimulateResponse__Output
  >;
  CloseGame: MethodDefinition<
    _universal_game_engine_CloseGameRequest,
    _universal_game_engine_CommonResponse,
    _universal_game_engine_CloseGameRequest__Output,
    _universal_game_engine_CommonResponse__Output
  >;
  CreateGame: MethodDefinition<
    _universal_game_engine_CreateGameRequest,
    _universal_game_engine_CreateGameResponse,
    _universal_game_engine_CreateGameRequest__Output,
    _universal_game_engine_CreateGameResponse__Output
  >;
  GetStates: MethodDefinition<
    _universal_game_engine_GetStatesRequest,
    _universal_game_engine_GetStatesResponse,
    _universal_game_engine_GetStatesRequest__Output,
    _universal_game_engine_GetStatesResponse__Output
  >;
  RegisterStates: MethodDefinition<
    _universal_game_engine_RegisterStatesRequest,
    _universal_game_engine_RegisterStatesResponse,
    _universal_game_engine_RegisterStatesRequest__Output,
    _universal_game_engine_RegisterStatesResponse__Output
  >;
  ReleaseStates: MethodDefinition<
    _universal_game_engine_ReleaseStatesRequest,
    _universal_game_engine_CommonResponse,
    _universal_game_engine_ReleaseStatesRequest__Output,
    _universal_game_engine_CommonResponse__Output
  >;
  Reset: MethodDefinition<
    _universal_game_engine_ResetGameRequest,
    _universal_game_engine_ResetGameResponse,
    _universal_game_engine_ResetGameRequest__Output,
    _universal_game_engine_ResetGameResponse__Output
  >;
  Simulate: MethodDefinition<
    _universal_game_engine_SimulateRequest,
    _universal_game_engine_SimulateResponse,
    _universal_game_engine_SimulateRequest__Output,
    _universal_game_engine_SimulateResponse__Output
  >;
  SimulateHandles: MethodDefinition<
    _universal_game_engine_SimulateHandlesRequest,
    _universal_game_engine_SimulateHandlesResponse,
    _universal_game_engine_SimulateHandlesRequest__Output,
    _universal_game_engine_SimulateHandlesResponse__Output
  >;
  Step: MethodDefinition<
    _universal_game_engine_StepRequest,
    _universal_game_engine_StepResponse,
    _universal_game_engine_StepRequest__Output,
    _universal_game_engine_StepResponse__Output
  >;
}
