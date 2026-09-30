// packages/shared/help/helpScenes.ts
//
// ヘルプの局面（図解・チュートリアル。契約は @engine/sdk/ui/help）をエンジンで動かす。
// フロントのヘルプ画面と、ヘルプの適合性テスト（helpConformance）が同じ実装を使う。
// シードを固定するので、同じ定義からは毎回同じ局面ができる。
import {
  HELP_VIEWER_ID,
  helpSeatId,
  type HelpScene,
  type HelpSceneContext,
  type HelpTutorial,
  type TutorialStep,
} from "@engine/sdk/ui/help";
import type {
  ActionRejection,
  AnyGameDefinition,
  BaseGameAction,
  BaseGameState,
} from "@engine/sdk";
import { UniversalEngine } from "@engine/shared/UniversalEngine";

type State = BaseGameState;
type Action = BaseGameAction;

const HELP_SEEDS = { serverSeed: "uge-help", clientSeed: "uge-help" } as const;

function newEngine(def: AnyGameDefinition, options: Record<string, unknown> = {}) {
  return new UniversalEngine<State, Action>(def.ruleset, { ...options, ...HELP_SEEDS });
}

/** 局面を作るときに渡す道具（ctx.start） */
export function createHelpSceneContext(def: AnyGameDefinition): HelpSceneContext<State> {
  return {
    start(options) {
      const engine = newEngine(def, options);
      const seats = Object.keys(engine.getState().players ?? {});
      // 席を持たないゲーム（1 人用のパズル）は着席しない。席を JOIN で増やすゲームは最低人数まで座らせる
      const count = engine.getState().players ? Math.max(seats.length, def.minPlayers) : 0;
      for (let i = 0; i < count; i++) {
        engine.dispatch({ type: "JOIN", playerId: helpSeatId(i), slot: seats[i] });
      }
      if (engine.getState().status === "WAITING") {
        engine.dispatch({ type: "START", playerId: HELP_VIEWER_ID });
      }
      return structuredClone(engine.getState());
    },
  };
}

/** 局面（図解）を作ったエンジンと閲覧者 */
export interface BuiltHelpScene {
  engine: UniversalEngine<State, Action>;
  viewer: string;
  /** 閲覧者の視点でマスクした状態（盤面に渡す） */
  view(): State;
}

function loadScene(
  def: AnyGameDefinition,
  scene: Pick<HelpScene<State, Action>, "setup" | "viewer">,
): BuiltHelpScene {
  const engine = newEngine(def);
  engine.loadState(scene.setup(createHelpSceneContext(def)));
  const viewer = scene.viewer ?? HELP_VIEWER_ID;
  return { engine, viewer, view: () => engine.getMaskedState(viewer) };
}

/** 図解の局面を作る */
export function buildHelpScene(
  def: AnyGameDefinition,
  scene: HelpScene<State, Action>,
): BuiltHelpScene {
  return loadScene(def, scene);
}

/** チュートリアルに手を出した結果 */
export type TutorialSubmitResult =
  | { ok: true }
  /** ルール上指せない手（理由はルールセットの explainInvalidAction から） */
  | { ok: false; kind: "illegal"; rejection?: ActionRejection }
  /** 指せるが、このステップで求めている手ではない */
  | { ok: false; kind: "unexpected" }
  /** 説明だけのステップ（手を受け付けない） */
  | { ok: false; kind: "no-move" };

/**
 * チュートリアルを 1 つ動かす。UI は view() を盤面に渡し、盤面から届いた手を submit、
 * 説明だけのステップでは next() を呼ぶ
 */
export class TutorialRunner {
  private readonly def: AnyGameDefinition;
  private readonly tutorial: HelpTutorial<State, Action>;
  private scene!: BuiltHelpScene;
  private index = 0;

  constructor(def: AnyGameDefinition, tutorial: HelpTutorial<State, Action>) {
    this.def = def;
    this.tutorial = tutorial;
    this.reset();
  }

  /** 最初からやり直す */
  reset(): void {
    this.scene = loadScene(this.def, this.tutorial);
    this.index = 0;
  }

  get viewer(): string {
    return this.scene.viewer;
  }

  get stepIndex(): number {
    return this.index;
  }

  get stepCount(): number {
    return this.tutorial.steps.length;
  }

  /** 今のステップ。全部終えたら undefined */
  get step(): TutorialStep<State, Action> | undefined {
    return this.tutorial.steps[this.index];
  }

  get finished(): boolean {
    return this.index >= this.tutorial.steps.length;
  }

  /** 閲覧者の視点でマスクした状態 */
  view(): State {
    return this.scene.view();
  }

  /** マスク前の状態（適合性テスト用） */
  state(): State {
    return this.scene.engine.getState();
  }

  /** 閲覧者の合法手 */
  legalActions(): Action[] {
    return this.scene.engine.getLegalActions(this.viewer);
  }

  /** 説明だけのステップを進める。手を求めるステップでは何もしない（false） */
  next(): boolean {
    const step = this.step;
    if (!step || step.expect) return false;
    this.index++;
    return true;
  }

  /** 盤面から届いた手を出す */
  submit(input: Action): TutorialSubmitResult {
    const step = this.step;
    if (!step?.expect) return { ok: false, kind: "no-move" };
    const { engine } = this.scene;
    const action = { ...input, playerId: this.viewer };
    const state = engine.getState();
    if (!this.def.ruleset.isValidAction(state, action)) {
      return {
        ok: false,
        kind: "illegal",
        rejection: this.def.ruleset.explainInvalidAction?.(state, action),
      };
    }
    if (!step.expect(action, state)) return { ok: false, kind: "unexpected" };
    if (!engine.dispatch(action, { builtin: false })) return { ok: false, kind: "illegal" };
    for (const reply of step.reply?.(engine.getState()) ?? []) {
      if (!engine.dispatch(reply, { builtin: false })) {
        throw new Error(
          `[TutorialRunner] step "${step.id}": reply ${JSON.stringify(reply)} was rejected`,
        );
      }
    }
    this.index++;
    return { ok: true };
  }
}
