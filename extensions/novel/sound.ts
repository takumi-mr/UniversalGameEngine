// extensions/novel/sound.ts
import { defineSoundProfile } from "@engine/sdk/ui";
import type { NovelAction, NovelState } from "./rules/types";

export default defineSoundProfile<NovelState, NovelAction>({
  se: {
    keystroke: { src: "/sounds/novel/keystroke.mp3", cooldownMs: 30 },
    beep: { src: "/sounds/novel/beep.mp3", cooldownMs: 80 },
    alarm: { src: "/sounds/novel/alarm.mp3", cooldownMs: 300 },
    whisper: { src: "/sounds/novel/whisper.mp3", cooldownMs: 500 },
    heartbeat: { src: "/sounds/novel/heartbeat.mp3", cooldownMs: 400 },
    glitch: { src: "/sounds/novel/glitch.mp3", cooldownMs: 200 },
    electric: { src: "/sounds/novel/electric.mp3", cooldownMs: 200 },
    chime: { src: "/sounds/novel/chime.mp3", cooldownMs: 300 },
    flatline: { src: "/sounds/novel/flatline.mp3", cooldownMs: 1000 },
  },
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
    return node?.bgm && node.bgm !== "silence" ? `/sounds/novel/${node.bgm}.mp3` : null;
  },
});
