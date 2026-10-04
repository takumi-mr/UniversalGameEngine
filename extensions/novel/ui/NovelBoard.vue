<template>
  <div class="novel-container" :class="[currentEffectClass, { crt: true }]">
    <!-- 背景・環境エフェクト -->
    <div class="background-layer">
      <div class="scanlines"></div>
      <div class="vignette"></div>
      <div class="digital-noise"></div>
    </div>

    <!-- 上部 HUD / ステータスバー -->
    <header class="hud-header">
      <div class="hud-left">
        <span class="chapter-badge">{{ chapterText }}</span>
        <span class="location-badge">NEXUS MIND // LAB-03</span>
      </div>

      <div class="hud-center">
        <!-- 正気度ゲージ -->
        <div class="meter-group">
          <div class="meter-label">
            <span>SANITY</span>
            <span class="meter-val" :class="{ danger: state.sanity < 30 }"
              >{{ state.sanity }}%</span
            >
          </div>
          <div class="meter-track">
            <div
              class="meter-fill sanity-fill"
              :style="{ width: state.sanity + '%' }"
              :class="{ warning: state.sanity < 50, critical: state.sanity < 25 }"
            ></div>
          </div>
        </div>

        <!-- 同期率ゲージ -->
        <div class="meter-group">
          <div class="meter-label">
            <span>SYNC RATE</span>
            <span class="meter-val sync-val">{{ state.syncRate }}%</span>
          </div>
          <div class="meter-track">
            <div class="meter-fill sync-fill" :style="{ width: state.syncRate + '%' }"></div>
          </div>
        </div>
      </div>

      <div class="hud-right">
        <button class="hud-btn lang-btn" title="Toggle Language (JA / EN)" @click="toggleLocale">
          🌐 {{ currentLocale === "ja" ? "EN" : "JA" }}
        </button>
        <button class="hud-btn" :class="{ active: isAuto }" @click="toggleAuto">AUTO</button>
        <button class="hud-btn" @click="showBacklog = true">LOG</button>
        <button class="hud-btn" @click="handleRestart">RESTART</button>
      </div>
    </header>

    <!-- メインステージ（ビジュアル & ミニゲーム） -->
    <main class="stage-area" @click="handleStageClick">
      <!-- 雰囲気用ビジュアルシルエット/ホログラム -->
      <div class="visual-presence" :class="speakerType">
        <div v-if="currentNode?.effect === 'heartbeat'" class="heartbeat-ring"></div>
        <div v-if="currentNode?.effect === 'red_flash'" class="emergency-beacon"></div>
        <div class="presence-silhouette"></div>
      </div>

      <!-- ミニゲーム①：波形同期 -->
      <div v-if="isWaveformMinigame" class="minigame-overlay" @click.stop>
        <div class="minigame-card">
          <div class="card-header">
            <h3><span class="blink-dot"></span> NEURAL RESONANCE TUNER</h3>
            <span class="subtitle">{{ t.waveSubtitle }}</span>
          </div>

          <div class="oscillator-screen">
            <canvas ref="waveformCanvas" width="480" height="180" class="waveform-canvas"></canvas>
            <div class="osc-legend">
              <span class="legend-target">-- {{ t.targetWave }}</span>
              <span class="legend-current">── {{ t.currentWave }}</span>
            </div>
          </div>

          <div class="tuner-controls">
            <div class="control-row">
              <span class="control-title">{{ t.freq }} (FREQ)</span>
              <div class="btn-stepper">
                <button
                  :disabled="waveformState.currentFreq <= 1"
                  @click="tuneWaveform('freq', -1)"
                >
                  -
                </button>
                <span class="val-display">{{ waveformState.currentFreq }} GHz</span>
                <button :disabled="waveformState.currentFreq >= 8" @click="tuneWaveform('freq', 1)">
                  +
                </button>
              </div>
            </div>

            <div class="control-row">
              <span class="control-title">{{ t.amp }} (AMP)</span>
              <div class="btn-stepper">
                <button :disabled="waveformState.currentAmp <= 1" @click="tuneWaveform('amp', -1)">
                  -
                </button>
                <span class="val-display">{{ waveformState.currentAmp }} mV</span>
                <button :disabled="waveformState.currentAmp >= 6" @click="tuneWaveform('amp', 1)">
                  +
                </button>
              </div>
            </div>

            <div class="control-row">
              <span class="control-title">{{ t.phase }} (PHASE)</span>
              <div class="btn-stepper">
                <button @click="tuneWaveform('phase', -1)">◀</button>
                <span class="val-display">{{ waveformState.currentPhase * 45 }}°</span>
                <button @click="tuneWaveform('phase', 1)">▶</button>
              </div>
            </div>
          </div>

          <div class="sync-score-panel">
            <span class="score-label">{{ t.syncLabel }}</span>
            <span class="score-number" :class="{ ready: waveformState.syncScore >= 80 }">
              {{ waveformState.syncScore }}%
            </span>
            <span class="target-hint">{{ t.targetHint }}</span>
          </div>

          <button
            class="submit-action-btn"
            :class="{ highlight: waveformState.syncScore >= 80 }"
            @click="submitWaveform"
          >
            {{ t.submitWave }}
          </button>
        </div>
      </div>

      <!-- ミニゲーム②：サーキット接続 -->
      <div v-if="isCircuitMinigame" class="minigame-overlay" @click.stop>
        <div class="minigame-card circuit-card">
          <div class="card-header">
            <h3><span class="blink-dot"></span> FIREWALL BYPASS ROUTER</h3>
            <span class="subtitle">{{ t.circuitSubtitle }}</span>
          </div>

          <div class="circuit-grid">
            <div
              v-for="(val, idx) in circuitState.grid"
              :key="idx"
              class="circuit-cell"
              :class="{
                start: idx === 0,
                goal: idx === 15,
                corrupted: circuitState.corruptedIndices?.includes(idx),
              }"
              @click="rotateCell(idx)"
            >
              <div v-if="idx === 0" class="cell-label">IN</div>
              <div v-else-if="idx === 15" class="cell-label">OUT</div>
              <svg viewBox="0 0 40 40" class="circuit-wire">
                <!-- 上 -->
                <line
                  v-if="val & 1"
                  x1="20"
                  y1="20"
                  x2="20"
                  y2="0"
                  stroke="currentColor"
                  stroke-width="4"
                />
                <!-- 右 -->
                <line
                  v-if="val & 2"
                  x1="20"
                  y1="20"
                  x2="40"
                  y2="20"
                  stroke="currentColor"
                  stroke-width="4"
                />
                <!-- 下 -->
                <line
                  v-if="val & 4"
                  x1="20"
                  y1="20"
                  x2="20"
                  y2="40"
                  stroke="currentColor"
                  stroke-width="4"
                />
                <!-- 左 -->
                <line
                  v-if="val & 8"
                  x1="20"
                  y1="20"
                  x2="0"
                  y2="20"
                  stroke="currentColor"
                  stroke-width="4"
                />
                <circle cx="20" cy="20" r="4" fill="currentColor" />
              </svg>
            </div>
          </div>

          <div class="circuit-footer">
            <span class="moves-indicator">{{ t.movesLeft }}: {{ circuitState.movesLeft }}</span>
            <button class="submit-action-btn" @click="submitCircuit">
              {{ t.submitCircuit }}
            </button>
          </div>
        </div>
      </div>

      <!-- 選択肢オーバーレイ -->
      <div v-if="isChoiceNode && !state.activeMinigame" class="choices-container" @click.stop>
        <div class="choices-title">DECISION PROTOCOL</div>
        <button
          v-for="(choice, idx) in currentNode.choices"
          :key="idx"
          class="choice-btn"
          @click="selectChoice(idx)"
        >
          <span class="choice-num">0{{ Number(idx) + 1 }}</span>
          <span class="choice-text">{{ resolveLocaleText(choice.text, currentLocale) }}</span>
        </button>
      </div>
    </main>

    <!-- メインテキストダイアログウィンドウ -->
    <footer class="dialogue-box" @click="handleAdvanceClick">
      <div class="speaker-tag" :class="speakerType">
        <span class="speaker-icon">◀</span>
        <span class="speaker-name">{{ speakerText }}</span>
      </div>

      <div class="dialogue-content">
        <p class="dialogue-text">
          {{ displayedText }}
          <span v-if="!isTypingComplete" class="typing-cursor">█</span>
        </p>
      </div>

      <div class="dialogue-nav">
        <span v-if="isTypingComplete && isTextNode" class="click-hint">
          {{ t.clickToAdvance }}
        </span>
      </div>
    </footer>

    <!-- バックログモーダル -->
    <div v-if="showBacklog" class="modal-backdrop" @click="showBacklog = false">
      <div class="modal-content" @click.stop>
        <div class="modal-header">
          <h3>LOG ARCHIVE // {{ t.logArchive }}</h3>
          <button class="close-btn" @click="showBacklog = false">✕</button>
        </div>
        <div class="backlog-scroll">
          <div v-for="(item, idx) in state.log" :key="idx" class="log-entry">
            <span class="log-speaker">{{
              resolveLocaleText(item.speaker, currentLocale) || "SYSTEM"
            }}</span>
            <p class="log-text">{{ resolveLocaleText(item.text, currentLocale) }}</p>
          </div>
        </div>
      </div>
    </div>

    <!-- エンディングリザルトオーバーレイ -->
    <div v-if="state.status === 'FINISHED'" class="ending-overlay">
      <div class="ending-card" :class="state.endingId">
        <div class="ending-header">
          <span class="ending-badge">MISSION RESULT</span>
          <h2>{{ state.endingId || "GAME FINISHED" }}</h2>
        </div>
        <div class="ending-message">
          <p>{{ endingMessageText }}</p>
        </div>
        <div class="ending-stats">
          <div class="stat-pill">{{ t.finalSanity }}: {{ state.sanity }}%</div>
          <div class="stat-pill">{{ t.finalSync }}: {{ state.syncRate }}%</div>
        </div>
        <button class="restart-btn" @click="handleRestart">
          {{ t.rebootSystem }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from "vue";
import type {
  NovelState,
  NovelAction,
  WaveformMinigameState,
  CircuitMinigameState,
  SupportedLocale,
} from "../rules/types";
import { resolveLocaleText } from "../rules/types";

const props = defineProps<{
  state: NovelState;
  myPlayerId: string;
}>();

const emit = defineEmits<{
  (e: "action", action: NovelAction): void;
}>();

const isAuto = ref(false);
const showBacklog = ref(false);
const displayedText = ref("");
const isTypingComplete = ref(false);

let typeTimer: number | null = null;
let autoTimer: number | null = null;

function clearTypeTimer() {
  if (typeTimer !== null) {
    window.clearInterval(typeTimer);
    typeTimer = null;
  }
}

function clearAutoTimer() {
  if (autoTimer !== null) {
    window.clearTimeout(autoTimer);
    autoTimer = null;
  }
}

const waveformCanvas = ref<HTMLCanvasElement | null>(null);
let animFrameId: number | null = null;

const currentLocale = computed<SupportedLocale>(() => props.state.locale || "ja");

const uiTexts = {
  ja: {
    waveSubtitle: "シナプス波形同調シーケンス",
    targetWave: "目標波形 (湊)",
    currentWave: "現在の波形 (玲奈)",
    freq: "周波数",
    amp: "振幅",
    phase: "位相",
    syncLabel: "共鳴同調率",
    targetHint: "※目標: 80% 以上！",
    submitWave: "同調パルス送信 [EXECUTE]",
    circuitSubtitle: "バイパス通信経路確立 (クリックでセル回転)",
    movesLeft: "残り操作回数",
    submitCircuit: "バイパス開通テスト [CONNECT]",
    clickToAdvance: "CLICK OR PRESS SPACE TO ADVANCE ▼",
    logArchive: "記録ログ",
    finalSanity: "最終正気度",
    finalSync: "最終同期率",
    rebootSystem: "最初から再起動 [REBOOT SYSTEM]",
  },
  en: {
    waveSubtitle: "Synapse Resonance Calibration Sequence",
    targetWave: "Target Waveform (Minato)",
    currentWave: "Current Waveform (Reina)",
    freq: "Frequency",
    amp: "Amplitude",
    phase: "Phase",
    syncLabel: "Resonance Sync",
    targetHint: "*Target: 80% or higher!",
    submitWave: "Transmit Pulse [EXECUTE]",
    circuitSubtitle: "Firewall Bypass Route (Click to rotate cells)",
    movesLeft: "Remaining Moves",
    submitCircuit: "Test Bypass Connection [CONNECT]",
    clickToAdvance: "CLICK OR PRESS SPACE TO ADVANCE ▼",
    logArchive: "System Logs",
    finalSanity: "Final Sanity",
    finalSync: "Final Sync Rate",
    rebootSystem: "Reboot System [REBOOT SYSTEM]",
  },
};

const t = computed(() => uiTexts[currentLocale.value] || uiTexts.ja);

const chapterText = computed(() => {
  return resolveLocaleText(props.state.chapter, currentLocale.value) || "EVE Protocol";
});

const currentNode = computed(() => {
  return props.state.scenario[props.state.currentNodeId];
});

const speakerText = computed(() => {
  return resolveLocaleText(currentNode.value?.speaker, currentLocale.value) || "SYSTEM";
});

const fullNodeText = computed(() => {
  return resolveLocaleText(currentNode.value?.text, currentLocale.value) || "";
});

const endingMessageText = computed(() => {
  return resolveLocaleText(props.state.message, currentLocale.value) || "";
});

const isTextNode = computed(() => currentNode.value?.type === "text");
const isChoiceNode = computed(() => currentNode.value?.type === "choice");
const isWaveformMinigame = computed(() => props.state.activeMinigame?.type === "waveform");
const isCircuitMinigame = computed(() => props.state.activeMinigame?.type === "circuit");

const waveformState = computed(() => {
  return (
    (props.state.activeMinigame as WaveformMinigameState) || {
      currentFreq: 1,
      currentAmp: 1,
      currentPhase: 0,
      syncScore: 0,
    }
  );
});

const circuitState = computed(() => {
  return (
    (props.state.activeMinigame as CircuitMinigameState) || {
      grid: [],
      movesLeft: 0,
      corruptedIndices: [],
    }
  );
});

const currentEffectClass = computed(() => {
  const eff = currentNode.value?.effect;
  if (!eff || eff === "none") return "";
  return "fx-" + eff;
});

const speakerType = computed(() => {
  const s = speakerText.value || "";
  if (s.includes("玲奈") || s.includes("Reina")) return "spk-reina";
  if (s.includes("湊") || s.includes("Minato")) return "spk-minato";
  if (
    s.includes("KERBEROS") ||
    s.includes("システム") ||
    s.includes("SYSTEM") ||
    s.includes("警報") ||
    s.includes("ALERT")
  ) {
    return "spk-system";
  }
  return "spk-other";
});

function toggleLocale() {
  const nextLocale: SupportedLocale = currentLocale.value === "ja" ? "en" : "ja";
  emit("action", { type: "SET_LOCALE", locale: nextLocale, playerId: props.myPlayerId });
}

function startTyping(fullText: string) {
  clearTypeTimer();
  if (!fullText) {
    displayedText.value = "";
    isTypingComplete.value = true;
    return;
  }

  displayedText.value = "";
  isTypingComplete.value = false;
  let idx = 0;

  typeTimer = window.setInterval(() => {
    idx++;
    displayedText.value = fullText.slice(0, idx);
    if (idx >= fullText.length) {
      clearTypeTimer();
      isTypingComplete.value = true;

      if (isAuto.value && isTextNode.value) {
        autoTimer = window.setTimeout(() => {
          advanceNext();
        }, 1800);
      }
    }
  }, 22);
}

watch(
  () => [props.state.currentNodeId, fullNodeText.value],
  () => {
    clearAutoTimer();
    startTyping(fullNodeText.value);
  },
  { immediate: true },
);

function advanceNext() {
  if (props.state.status !== "PLAYING") return;
  emit("action", { type: "NEXT", playerId: props.myPlayerId });
}

function handleStageClick() {
  handleAdvanceClick();
}

function handleAdvanceClick() {
  if (props.state.activeMinigame) return;

  if (!isTypingComplete.value) {
    clearTypeTimer();
    displayedText.value = fullNodeText.value;
    isTypingComplete.value = true;
    return;
  }

  if (isTextNode.value) {
    advanceNext();
  }
}

function selectChoice(index: number) {
  emit("action", { type: "SELECT", choiceIndex: index, playerId: props.myPlayerId });
}

function tuneWaveform(param: "freq" | "amp" | "phase", delta: number) {
  emit("action", { type: "WAVEFORM_TUNE", param, delta, playerId: props.myPlayerId });
}

function submitWaveform() {
  emit("action", { type: "WAVEFORM_SUBMIT", playerId: props.myPlayerId });
}

function rotateCell(index: number) {
  emit("action", { type: "CIRCUIT_ROTATE", index, playerId: props.myPlayerId });
}

function submitCircuit() {
  emit("action", { type: "CIRCUIT_SUBMIT", playerId: props.myPlayerId });
}

function handleRestart() {
  emit("action", { type: "RESTART", playerId: props.myPlayerId });
}

function toggleAuto() {
  isAuto.value = !isAuto.value;
  if (isAuto.value && isTypingComplete.value && isTextNode.value) {
    advanceNext();
  }
}

function handleKeydown(e: KeyboardEvent) {
  if (showBacklog.value) {
    if (e.key === "Escape") showBacklog.value = false;
    return;
  }
  if (e.key === " " || e.key === "Enter") {
    handleAdvanceClick();
  }
}

function drawWaveform() {
  const canvas = waveformCanvas.value;
  if (!canvas) return;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext("2d");
  } catch (_e) {
    return;
  }
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  const midY = h / 2;

  ctx.fillStyle = "rgba(10, 15, 20, 0.4)";
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = "rgba(0, 229, 255, 0.1)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x < w; x += 40) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  for (let y = 0; y < h; y += 30) {
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();

  const time = performance.now() * 0.003;

  const targetF = 4;
  const targetA = 3 * 15;
  const targetP = 2;

  ctx.strokeStyle = "rgba(255, 23, 68, 0.8)";
  ctx.lineWidth = 2;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  for (let x = 0; x < w; x++) {
    const angle = (x / w) * Math.PI * 2 * targetF + time + targetP;
    const y = midY + Math.sin(angle) * targetA;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  const curF = waveformState.value.currentFreq;
  const curA = waveformState.value.currentAmp * 15;
  const curP = waveformState.value.currentPhase;

  ctx.strokeStyle = "rgba(0, 229, 255, 0.95)";
  ctx.lineWidth = 2.5;
  ctx.setLineDash([]);
  ctx.beginPath();
  for (let x = 0; x < w; x++) {
    const angle = (x / w) * Math.PI * 2 * curF + time + curP;
    const y = midY + Math.sin(angle) * curA;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  animFrameId = requestAnimationFrame(drawWaveform);
}

watch(isWaveformMinigame, (val: boolean) => {
  if (val) {
    nextTick(() => {
      if (animFrameId) cancelAnimationFrame(animFrameId);
      animFrameId = requestAnimationFrame(drawWaveform);
    });
  } else {
    if (animFrameId) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
  }
});

onMounted(() => {
  window.addEventListener("keydown", handleKeydown);
  if (isWaveformMinigame.value) {
    animFrameId = requestAnimationFrame(drawWaveform);
  }
});

onUnmounted(() => {
  window.removeEventListener("keydown", handleKeydown);
  clearTypeTimer();
  clearAutoTimer();
  if (animFrameId) cancelAnimationFrame(animFrameId);
});
</script>

<style scoped>
.novel-container {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 600px;
  background-color: #07090e;
  color: #d1d5db;
  font-family: "Courier New", Consolas, "Noto Sans JP", monospace;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  user-select: none;
}

.background-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 1;
}

.scanlines {
  position: absolute;
  inset: 0;
  background: linear-gradient(rgba(18, 16, 16, 0) 50%, rgba(0, 0, 0, 0.25) 50%);
  background-size: 100% 4px;
  z-index: 2;
  opacity: 0.7;
}

.vignette {
  position: absolute;
  inset: 0;
  box-shadow: inset 0 0 100px rgba(0, 0, 0, 0.9);
  z-index: 3;
}

.digital-noise {
  position: absolute;
  inset: 0;
  background: radial-gradient(circle, transparent 70%, rgba(0, 229, 255, 0.05) 100%);
  z-index: 1;
}

.hud-header {
  position: relative;
  z-index: 10;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 24px;
  background: rgba(10, 14, 22, 0.85);
  border-bottom: 1px solid rgba(0, 229, 255, 0.2);
  backdrop-filter: blur(8px);
}

.hud-left {
  display: flex;
  gap: 12px;
  align-items: center;
}

.chapter-badge {
  font-size: 0.85rem;
  font-weight: 700;
  color: #00e5ff;
  letter-spacing: 0.08em;
  background: rgba(0, 229, 255, 0.1);
  padding: 4px 10px;
  border-radius: 4px;
  border: 1px solid rgba(0, 229, 255, 0.3);
}

.location-badge {
  font-size: 0.75rem;
  color: #64748b;
  letter-spacing: 0.05em;
}

.hud-center {
  display: flex;
  gap: 24px;
}

.meter-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 140px;
}

.meter-label {
  display: flex;
  justify-content: space-between;
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.05em;
}

.meter-val {
  color: #00e676;
}

.meter-val.danger {
  color: #ff1744;
  animation: blink 1s infinite;
}

.sync-val {
  color: #d500f9;
}

.meter-track {
  width: 100%;
  height: 6px;
  background: rgba(255, 255, 255, 0.1);
  border-radius: 3px;
  overflow: hidden;
}

.meter-fill {
  height: 100%;
  transition: width 0.4s ease;
}

.sanity-fill {
  background: #00e676;
}

.sanity-fill.warning {
  background: #ffab00;
}

.sanity-fill.critical {
  background: #ff1744;
}

.sync-fill {
  background: linear-gradient(90deg, #651fff, #d500f9);
}

.hud-right {
  display: flex;
  gap: 8px;
}

.hud-btn {
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.2);
  color: #94a3b8;
  font-size: 0.75rem;
  font-weight: 700;
  padding: 6px 14px;
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.2s ease;
}

.hud-btn:hover {
  background: rgba(0, 229, 255, 0.15);
  color: #00e5ff;
  border-color: #00e5ff;
}

.hud-btn.active {
  background: #00e5ff;
  color: #07090e;
  border-color: #00e5ff;
}

.stage-area {
  position: relative;
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 5;
  cursor: pointer;
}

.visual-presence {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.presence-silhouette {
  width: 280px;
  height: 380px;
  background: radial-gradient(ellipse at center, rgba(0, 229, 255, 0.08) 0%, transparent 70%);
  filter: blur(20px);
  animation: breath 4s ease-in-out infinite;
}

.spk-minato .presence-silhouette {
  background: radial-gradient(ellipse at center, rgba(213, 0, 249, 0.15) 0%, transparent 70%);
}

.spk-system .presence-silhouette {
  background: radial-gradient(ellipse at center, rgba(255, 23, 68, 0.15) 0%, transparent 70%);
}

.dialogue-box {
  position: relative;
  z-index: 10;
  margin: 0 24px 24px 24px;
  background: rgba(13, 17, 27, 0.92);
  border: 1px solid rgba(0, 229, 255, 0.3);
  border-radius: 8px;
  padding: 20px 28px;
  min-height: 140px;
  box-shadow: 0 10px 40px rgba(0, 0, 0, 0.7);
  backdrop-filter: blur(12px);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

.speaker-tag {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.speaker-icon {
  font-size: 0.7rem;
}

.speaker-name {
  font-size: 1.05rem;
  font-weight: 700;
  letter-spacing: 0.06em;
}

.spk-reina {
  color: #00e5ff;
}

.spk-minato {
  color: #d500f9;
}

.spk-system {
  color: #ff1744;
}

.dialogue-content {
  flex: 1;
}

.dialogue-text {
  font-size: 1.05rem;
  line-height: 1.75;
  color: #f1f5f9;
  white-space: pre-wrap;
  margin: 0;
}

.typing-cursor {
  color: #00e5ff;
  animation: blink 0.8s infinite;
}

.dialogue-nav {
  text-align: right;
  margin-top: 8px;
}

.click-hint {
  font-size: 0.7rem;
  color: #64748b;
  letter-spacing: 0.05em;
  animation: pulse 1.5s infinite;
}

.choices-container {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 90%;
  max-width: 650px;
  background: rgba(10, 14, 24, 0.95);
  border: 1px solid rgba(0, 229, 255, 0.4);
  border-radius: 8px;
  padding: 24px;
  box-shadow: 0 15px 50px rgba(0, 0, 0, 0.8);
  backdrop-filter: blur(16px);
  animation: fadeIn 0.3s ease-out;
}

.choices-title {
  font-size: 0.75rem;
  font-weight: 700;
  color: #00e5ff;
  letter-spacing: 0.15em;
  border-bottom: 1px solid rgba(0, 229, 255, 0.2);
  padding-bottom: 8px;
  margin-bottom: 6px;
}

.choice-btn {
  display: flex;
  align-items: center;
  gap: 16px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.15);
  border-radius: 6px;
  padding: 14px 18px;
  color: #f1f5f9;
  font-size: 0.95rem;
  text-align: left;
  cursor: pointer;
  transition: all 0.2s ease;
}

.choice-btn:hover {
  background: rgba(0, 229, 255, 0.12);
  border-color: #00e5ff;
  transform: translateX(6px);
  color: #ffffff;
}

.choice-num {
  font-size: 0.8rem;
  font-weight: 700;
  color: #00e5ff;
}

.minigame-overlay {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  background: rgba(0, 0, 0, 0.65);
  backdrop-filter: blur(8px);
}

.minigame-card {
  width: 90%;
  max-width: 540px;
  background: rgba(13, 17, 28, 0.95);
  border: 1px solid #00e5ff;
  box-shadow: 0 0 30px rgba(0, 229, 255, 0.25);
  border-radius: 8px;
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.card-header h3 {
  margin: 0;
  font-size: 1.1rem;
  color: #00e5ff;
  display: flex;
  align-items: center;
  gap: 8px;
}

.card-header .subtitle {
  font-size: 0.75rem;
  color: #94a3b8;
}

.blink-dot {
  width: 8px;
  height: 8px;
  background: #00e5ff;
  border-radius: 50%;
  display: inline-block;
  animation: blink 1s infinite;
}

.oscillator-screen {
  position: relative;
  background: #05070a;
  border: 1px solid rgba(0, 229, 255, 0.3);
  border-radius: 6px;
  overflow: hidden;
}

.waveform-canvas {
  width: 100%;
  height: auto;
  display: block;
}

.osc-legend {
  display: flex;
  justify-content: space-between;
  padding: 6px 12px;
  background: rgba(0, 0, 0, 0.6);
  font-size: 0.7rem;
}

.legend-target {
  color: #ff1744;
}

.legend-current {
  color: #00e5ff;
}

.tuner-controls {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.control-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: rgba(255, 255, 255, 0.03);
  padding: 8px 14px;
  border-radius: 6px;
}

.control-title {
  font-size: 0.8rem;
  color: #cbd5e1;
}

.btn-stepper {
  display: flex;
  align-items: center;
  gap: 12px;
}

.btn-stepper button {
  width: 32px;
  height: 32px;
  background: rgba(0, 229, 255, 0.1);
  border: 1px solid rgba(0, 229, 255, 0.4);
  color: #00e5ff;
  border-radius: 4px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.2s;
}

.btn-stepper button:hover:not(:disabled) {
  background: #00e5ff;
  color: #07090e;
}

.btn-stepper button:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.val-display {
  font-size: 0.85rem;
  font-weight: 700;
  min-width: 60px;
  text-align: center;
  color: #f1f5f9;
}

.sync-score-panel {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 10px;
  background: rgba(0, 0, 0, 0.4);
  border-radius: 6px;
}

.score-label {
  font-size: 0.85rem;
  color: #94a3b8;
}

.score-number {
  font-size: 1.4rem;
  font-weight: 700;
  color: #ffab00;
}

.score-number.ready {
  color: #00e676;
  text-shadow: 0 0 10px rgba(0, 230, 118, 0.6);
}

.target-hint {
  font-size: 0.75rem;
  color: #64748b;
}

.submit-action-btn {
  background: rgba(0, 229, 255, 0.15);
  border: 1px solid #00e5ff;
  color: #00e5ff;
  font-size: 0.95rem;
  font-weight: 700;
  padding: 14px;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.2s;
  letter-spacing: 0.08em;
}

.submit-action-btn:hover {
  background: #00e5ff;
  color: #07090e;
}

.submit-action-btn.highlight {
  background: #00e676;
  border-color: #00e676;
  color: #07090e;
  animation: pulse 1.2s infinite;
}

.circuit-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  background: #05070a;
  padding: 12px;
  border-radius: 6px;
  border: 1px solid rgba(0, 229, 255, 0.3);
}

.circuit-cell {
  position: relative;
  aspect-ratio: 1;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  color: #00e5ff;
  transition:
    transform 0.2s,
    background 0.2s;
}

.circuit-cell:hover {
  background: rgba(0, 229, 255, 0.15);
}

.circuit-cell.start {
  border-color: #00e676;
  color: #00e676;
}

.circuit-cell.goal {
  border-color: #d500f9;
  color: #d500f9;
}

.circuit-cell.corrupted {
  border-color: #ff1744;
  color: #ff1744;
}

.cell-label {
  position: absolute;
  top: 2px;
  left: 4px;
  font-size: 0.6rem;
  font-weight: 700;
}

.circuit-wire {
  width: 70%;
  height: 70%;
}

.circuit-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.moves-indicator {
  font-size: 0.85rem;
  color: #ffab00;
}

.modal-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.85);
  backdrop-filter: blur(10px);
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
}

.modal-content {
  width: 90%;
  max-width: 700px;
  height: 80%;
  background: #0d111c;
  border: 1px solid rgba(0, 229, 255, 0.4);
  border-radius: 8px;
  display: flex;
  flex-direction: column;
}

.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 24px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}

.modal-header h3 {
  margin: 0;
  font-size: 1rem;
  color: #00e5ff;
}

.close-btn {
  background: transparent;
  border: none;
  color: #94a3b8;
  font-size: 1.2rem;
  cursor: pointer;
}

.close-btn:hover {
  color: #ffffff;
}

.backlog-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 20px 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.log-entry {
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
  padding-bottom: 12px;
}

.log-speaker {
  font-size: 0.8rem;
  font-weight: 700;
  color: #00e5ff;
}

.log-text {
  font-size: 0.95rem;
  line-height: 1.6;
  color: #cbd5e1;
  margin: 0;
}

.ending-overlay {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.95);
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  animation: fadeIn 1s ease-out;
}

.ending-card {
  width: 90%;
  max-width: 640px;
  background: #0a0d16;
  border: 2px solid #00e5ff;
  border-radius: 12px;
  padding: 40px;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 24px;
  box-shadow: 0 0 60px rgba(0, 229, 255, 0.3);
}

.ending-card.BAD_END {
  border-color: #ff1744;
  box-shadow: 0 0 60px rgba(255, 23, 68, 0.4);
}

.ending-card.TRUE_END {
  border-color: #00e676;
  box-shadow: 0 0 60px rgba(0, 230, 118, 0.4);
}

.ending-card.SECRET_END {
  border-color: #d500f9;
  box-shadow: 0 0 60px rgba(213, 0, 249, 0.5);
}

.ending-badge {
  font-size: 0.75rem;
  letter-spacing: 0.2em;
  color: #94a3b8;
}

.ending-card h2 {
  font-size: 1.8rem;
  margin: 8px 0 0 0;
  color: #f1f5f9;
}

.ending-message p {
  font-size: 1.05rem;
  line-height: 1.8;
  color: #cbd5e1;
  white-space: pre-wrap;
}

.ending-stats {
  display: flex;
  justify-content: center;
  gap: 16px;
}

.stat-pill {
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.15);
  padding: 8px 16px;
  border-radius: 20px;
  font-size: 0.85rem;
}

.restart-btn {
  background: #00e5ff;
  color: #07090e;
  border: none;
  font-size: 1rem;
  font-weight: 700;
  padding: 16px;
  border-radius: 6px;
  cursor: pointer;
  letter-spacing: 0.08em;
  transition: all 0.2s;
}

.restart-btn:hover {
  background: #ffffff;
  transform: translateY(-2px);
}

.fx-glitch {
  animation: glitch-anim 0.2s infinite;
}

.fx-red_flash {
  animation: red-flash-anim 0.8s infinite;
}

.fx-heartbeat {
  animation: heartbeat-anim 1.2s infinite;
}

@keyframes blink {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0;
  }
}

@keyframes pulse {
  0%,
  100% {
    opacity: 0.5;
  }
  50% {
    opacity: 1;
  }
}

@keyframes breath {
  0%,
  100% {
    transform: scale(1);
    opacity: 0.6;
  }
  50% {
    transform: scale(1.15);
    opacity: 0.9;
  }
}

@keyframes fadeIn {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes glitch-anim {
  0% {
    transform: translate(0);
  }
  20% {
    transform: translate(-2px, 2px);
  }
  40% {
    transform: translate(-2px, -2px);
  }
  60% {
    transform: translate(2px, 2px);
  }
  80% {
    transform: translate(2px, -2px);
  }
  100% {
    transform: translate(0);
  }
}

@keyframes red-flash-anim {
  0%,
  100% {
    box-shadow: inset 0 0 40px rgba(0, 0, 0, 0.8);
  }
  50% {
    box-shadow: inset 0 0 100px rgba(255, 23, 68, 0.7);
  }
}

@keyframes heartbeat-anim {
  0%,
  100% {
    transform: scale(1);
  }
  15% {
    transform: scale(1.02);
  }
  30% {
    transform: scale(1);
  }
  45% {
    transform: scale(1.03);
  }
}

/* 狭い画面（スマホ）: HUD を折り返し、章・ゲージ・ボタンをそれぞれ 1 段にする */
@media (max-width: 760px) {
  .hud-header {
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 12px;
  }
  .location-badge {
    display: none;
  }
  .hud-center {
    order: 3;
    flex-basis: 100%;
    gap: 12px;
  }
  .meter-group {
    flex: 1;
    min-width: 0;
  }
  .hud-right {
    flex-wrap: wrap;
    gap: 4px;
  }
  .hud-btn {
    padding: 4px 8px;
  }
}
</style>
