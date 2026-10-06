// extensions/novel/sound.ts
import { defineSoundProfile } from "@engine/sdk/ui";
import { bundledSounds, soundUrl } from "@engine/ext-novel/ui/assets";
import type { BgmTrackType, NovelAction, NovelState } from "./rules/types";

/** 流す BGM（`silence` は止める） */
const BGM_TRACKS: Exclude<BgmTrackType, "silence">[] = [
  "ambient_rain",
  "creeping_dread",
  "cyber_investigation",
  "pulse_panic",
  "melancholy_piano",
  "digital_singularity",
];

// 音源は拡張機能の ui/assets/sounds/（ファイル名は同じディレクトリの README.md）
export default defineSoundProfile<NovelState, NovelAction>({
  se: bundledSounds({
    keystroke: { src: soundUrl("keystroke"), cooldownMs: 30 },
    beep: { src: soundUrl("beep"), cooldownMs: 80 },
    alarm: { src: soundUrl("alarm"), cooldownMs: 300 },
    whisper: { src: soundUrl("whisper"), cooldownMs: 500 },
    heartbeat: { src: soundUrl("heartbeat"), cooldownMs: 400 },
    glitch: { src: soundUrl("glitch"), cooldownMs: 200 },
    electric: { src: soundUrl("electric"), cooldownMs: 200 },
    chime: { src: soundUrl("chime"), cooldownMs: 300 },
    flatline: { src: soundUrl("flatline"), cooldownMs: 1000 },
  }),
  bgm: bundledSounds(
    Object.fromEntries(BGM_TRACKS.map((track) => [track, { src: soundUrl(track), loop: true }])),
  ),
  onAction: (action, _prev, next) => {
    if (action.type === "NEXT" || action.type === "SELECT") {
      const node = next.scenario[next.currentNodeId];
      if (node?.se && node.se !== "none") {
        if (node.se === "heartbeat_fast") return "heartbeat";
        if (node.se === "glitch_noise") return "glitch";
        return node.se;
      }
      return "keystroke";
    }
    if (action.type === "WAVEFORM_TUNE") return "beep";
    if (action.type === "WAVEFORM_SUBMIT") return "chime";
    if (action.type === "CIRCUIT_ROTATE") return "beep";
    if (action.type === "CIRCUIT_SUBMIT") return "chime";
    return undefined;
  },
  bgmFor: (state) => {
    const node = state.scenario[state.currentNodeId];
    return node?.bgm && node.bgm !== "silence" ? node.bgm : null;
  },
});
