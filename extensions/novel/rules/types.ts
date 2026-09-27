// extensions/novel/rules/types.ts
import type { BaseGameState } from "@engine/sdk";
import type { ScenarioFlags } from "@engine/sdk/helpers/ScenarioEngine";

export type VisualEffectType =
  | "none"
  | "glitch"
  | "red_flash"
  | "heartbeat"
  | "terminal"
  | "darkness"
  | "static_noise"
  | "blue_screen"
  | "data_stream";

export type SoundCueType =
  | "none"
  | "keystroke"
  | "beep"
  | "alarm"
  | "whisper"
  | "heartbeat_fast"
  | "glitch_noise"
  | "electric"
  | "door_slam"
  | "chime"
  | "flatline";

export type BgmTrackType =
  | "silence"
  | "ambient_rain"
  | "creeping_dread"
  | "cyber_investigation"
  | "pulse_panic"
  | "melancholy_piano"
  | "digital_singularity";

export interface WaveformMinigameState {
  type: "waveform";
  targetFreq: number;
  targetAmp: number;
  targetPhase: number;
  currentFreq: number;
  currentAmp: number;
  currentPhase: number;
  syncScore: number;
  attemptsLeft: number;
  cleared: boolean;
}

export interface CircuitMinigameState {
  type: "circuit";
  size: number;
  grid: number[];
  startIdx: number;
  goalIdx: number;
  corruptedIndices: number[];
  movesLeft: number;
  cleared: boolean;
}

export type ActiveMinigame = WaveformMinigameState | CircuitMinigameState;

export interface EnhancedScenarioNode {
  type: "text" | "choice" | "condition" | "end" | "minigame";
  speaker?: string;
  text?: string;
  next?: string;
  chapter?: string;
  effect?: VisualEffectType;
  se?: SoundCueType;
  bgm?: BgmTrackType;
  characterImg?: string;
  characterEmotion?: "neutral" | "shocked" | "sad" | "glitched" | "terrified" | "tender";
  choices?: {
    text: string;
    next: string;
    sanityChange?: number;
    syncChange?: number;
    actions?: Array<
      | { type: "set"; flag: string; value: string | number | boolean | null }
      | { type: "add"; flag: string; value: number }
    >;
  }[];
  if?: string;
  then?: string;
  else?: string;
  message?: string;
  endingId?: "BAD_END" | "NORMAL_END" | "TRUE_END" | "SECRET_END";
  minigameType?: "waveform" | "circuit";
  onSuccessNode?: string;
  onFailNode?: string;
}

export interface ScenarioLogItem {
  id: string;
  speaker?: string;
  text: string;
}

export interface NovelState extends BaseGameState {
  currentNodeId: string;
  flags: ScenarioFlags;
  scenario: Record<string, EnhancedScenarioNode>;
  log: ScenarioLogItem[];
  sanity: number;
  syncRate: number;
  chapter: string;
  activeMinigame: ActiveMinigame | null;
  endingId: string | null;
}

export type NovelAction =
  | { type: "NEXT"; playerId?: string }
  | { type: "SELECT"; choiceIndex: number; playerId?: string }
  | {
      type: "WAVEFORM_TUNE";
      param: "freq" | "amp" | "phase";
      delta: number;
      playerId?: string;
    }
  | { type: "WAVEFORM_SUBMIT"; playerId?: string }
  | { type: "CIRCUIT_ROTATE"; index: number; playerId?: string }
  | { type: "CIRCUIT_SUBMIT"; playerId?: string }
  | { type: "RESTART"; playerId?: string };
