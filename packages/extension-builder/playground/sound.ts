// packages/extension-builder/playground/sound.ts
//
// 効果音のプレビュー。拡張機能の ui.sound（defineSoundProfile）を読み込み、ホストの useGameSound と同じく
// 手が進むたびに onAction(action, prev, next, ctx) と onStateChange(prev, next, ctx) を評価して鳴らす。
// prev / next / action は、ホストと同じく閲覧者の視点（マスクした状態・maskAction した手）で渡す。
// 鳴らした音のキーを返すので、画面に一覧で出せる（se に無いキーは「未定義」）。
// 開始・自分の手番・勝敗の共通音はホストが鳴らすもので、ここでは鳴らさない。
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import {
  normalizeCues,
  type AnyGameExtension,
  type GameSoundProfile,
  type SoundAssetDef,
  type SoundContext,
} from "@engine/sdk/ui";

/** 鳴らした（鳴らそうとした）音 */
export interface PlayedCue {
  key: string;
  delayMs: number;
  /** どこから出たか */
  from: "onAction" | "onStateChange";
  /** se にそのキーがあるか（無ければ鳴らない） */
  defined: boolean;
}

export class PlaygroundSound {
  profile: GameSoundProfile | null = null;
  /** 読み込めなかったときの理由 */
  error: string | null = null;
  enabled = true;
  #lastPlayed = new Map<string, number>();
  #bgm: { key: string; el: HTMLAudioElement } | null = null;

  async load(ext: AnyGameExtension): Promise<void> {
    this.stopBgm();
    this.profile = null;
    this.error = null;
    const loader = ext.ui?.sound;
    if (!loader) return;
    try {
      // ホストの読み込みと同じく、ゲームの型は消して共通の型で扱う
      this.profile = (await loader()).default as unknown as GameSoundProfile;
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
    }
  }

  /** 1 手ぶんの音を評価して鳴らす。鳴らした音を返す */
  onMove(
    action: BaseGameAction | null,
    prev: BaseGameState,
    next: BaseGameState,
    ctx: SoundContext,
  ): PlayedCue[] {
    const profile = this.profile;
    if (!profile) return [];
    const played: PlayedCue[] = [];
    const collect = (from: PlayedCue["from"], cues: ReturnType<typeof normalizeCues>) => {
      for (const { key, delayMs } of cues) {
        const def = profile.se[key];
        played.push({ key, delayMs, from, defined: !!def });
        if (def) this.#play(key, def, delayMs);
      }
    };
    if (action && profile.onAction) {
      collect("onAction", normalizeCues(profile.onAction(action, prev, next, ctx)));
    }
    if (profile.onStateChange) {
      collect("onStateChange", normalizeCues(profile.onStateChange(prev, next, ctx)));
    }
    return played;
  }

  /** BGM（bgmFor）を合わせる。流している BGM のキーを返す */
  syncBgm(state: BaseGameState, ctx: SoundContext): string | null {
    const profile = this.profile;
    const key = profile?.bgmFor?.(state, ctx) ?? null;
    const def = key ? profile?.bgm?.[key] : undefined;
    if (!key || !def || !this.enabled) {
      this.stopBgm();
      return key;
    }
    if (this.#bgm?.key === key) return key;
    this.stopBgm();
    const el = new Audio(def.src);
    el.loop = def.loop ?? true;
    el.volume = def.volume ?? 0.5;
    void el.play().catch(() => {
      // ブラウザが自動再生を止めた（まだ画面を操作していない）ときは鳴らない
    });
    this.#bgm = { key, el };
    return key;
  }

  stopBgm(): void {
    this.#bgm?.el.pause();
    this.#bgm = null;
  }

  #play(key: string, def: SoundAssetDef, delayMs: number): void {
    if (!this.enabled) return;
    const now = Date.now();
    const last = this.#lastPlayed.get(key) ?? 0;
    if (def.cooldownMs && now - last < def.cooldownMs) return;
    this.#lastPlayed.set(key, now);
    setTimeout(() => {
      const el = new Audio(def.src);
      el.volume = def.volume ?? 1;
      void el.play().catch(() => {
        // 読み込めない音源・自動再生の制限は、画面の一覧（defined）とブラウザのコンソールで分かる
      });
    }, delayMs);
  }
}
