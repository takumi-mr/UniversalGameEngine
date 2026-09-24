<template>
  <div class="cave-view">
    <!-- 進行状況: ラウンド・山札・道端・崩落リスク -->
    <header class="hud">
      <div class="hud-item rounds">
        <span class="hud-label">{{ t("ui.round") }}</span>
        <div class="round-track">
          <span
            v-for="r in state.totalRounds"
            :key="r"
            class="round-dot"
            :class="{ done: r < state.round, current: r === state.round }"
          />
        </div>
        <span class="hud-value">{{ state.round }} / {{ state.totalRounds }}</span>
      </div>
      <div class="hud-item">
        <span class="hud-label">{{ t("ui.deck") }}</span>
        <span class="hud-value">🂠 {{ deckRemaining }}</span>
      </div>
      <div class="hud-item">
        <span class="hud-label">{{ t("ui.leftover") }}</span>
        <span class="hud-value gold">💎 {{ state.pathLeftover }}</span>
      </div>
      <div v-if="isPlaying" class="hud-item risk" :class="riskLevel">
        <span class="hud-label">{{ t("ui.collapse_risk") }}</span>
        <span class="hud-value">{{ riskPercent }}%</span>
      </div>
    </header>

    <!-- 罠トラッカー: 1 枚目が出た罠は「次で崩落」 -->
    <section class="traps">
      <div
        v-for="trap in TRAP_TYPES"
        :key="trap"
        class="trap-chip"
        :class="{ armed: seenTraps.has(trap) }"
        :title="trapName(trap)"
      >
        <span class="trap-icon">{{ TRAP_META[trap].icon }}</span>
        <span class="trap-name">{{ trapName(trap) }}</span>
        <span v-if="seenTraps.has(trap)" class="trap-warn">{{ t("ui.trap_armed") }}</span>
      </div>
    </section>

    <!-- 洞窟の道: このラウンドでめくられたカード -->
    <section class="path-section">
      <div class="section-title">{{ t("ui.path") }}</div>
      <div ref="pathEl" class="path">
        <div class="path-entrance">⛺</div>
        <template v-for="(card, i) in state.path" :key="`${state.round}-${i}`">
          <div class="path-link" />
          <div
            class="cave-card"
            :class="[
              card.kind === 'TREASURE' ? 'treasure' : `trap trap-${card.trapType.toLowerCase()}`,
              { latest: i === state.path.length - 1, collapse: collapseIndex === i },
            ]"
          >
            <template v-if="card.kind === 'TREASURE'">
              <span class="card-icon">💎</span>
              <span class="card-value">{{ card.value }}</span>
            </template>
            <template v-else>
              <span class="card-icon">{{ TRAP_META[card.trapType].icon }}</span>
              <span class="card-caption">{{ trapName(card.trapType) }}</span>
            </template>
          </div>
        </template>
        <div v-if="isPlaying && state.inCave.length > 0" class="path-link" />
        <div v-if="isPlaying && state.inCave.length > 0" class="cave-card next">?</div>
      </div>
    </section>

    <!-- 直前の出来事 -->
    <div v-if="state.lastEvent" class="event-banner">
      <span class="event-icon">📜</span>
      <span>{{ state.lastEvent }}</span>
    </div>

    <!-- 終局: 順位表 -->
    <section v-if="isFinished" class="results">
      <div class="results-title">{{ t("ui.final_results") }}</div>
      <ol class="standings">
        <li
          v-for="(row, i) in standings"
          :key="row.id"
          class="standing-row"
          :class="{ winner: row.isWinner, me: row.id === myPlayerId }"
        >
          <span class="standing-rank">{{ row.isWinner ? "👑" : i + 1 }}</span>
          <span class="standing-name">{{ row.id }}</span>
          <span class="standing-score">💎 {{ row.bank }}</span>
        </li>
      </ol>
    </section>

    <!-- 探検家一覧 -->
    <section v-else class="players">
      <div
        v-for="p in playerCards"
        :key="p.id"
        class="player-card"
        :class="{ me: p.isMe, out: !p.inCave, waiting: p.isThinking }"
      >
        <div class="player-head">
          <span class="player-name">
            <span v-if="p.isLeader" class="crown">👑</span>{{ p.id }}
            <span v-if="p.isMe" class="me-tag">{{ t("ui.you") }}</span>
          </span>
          <span class="torch" :class="{ used: p.torchUsed }" :title="t('ui.torch')">🔥</span>
        </div>
        <div class="player-scores">
          <div class="score-block">
            <span class="score-label">{{ t("ui.bank") }}</span>
            <span class="score-value">{{ p.bank }}</span>
          </div>
          <div class="score-block">
            <span class="score-label">{{ t("ui.stash") }}</span>
            <span class="score-value stash">{{ p.inCave ? `+${p.stash}` : "—" }}</span>
          </div>
        </div>
        <div class="player-status">
          <span v-if="!p.inCave" class="chip camp">⛺ {{ t("ui.status_camp") }}</span>
          <span v-else-if="p.hasChosen" class="chip decided">✔ {{ t("ui.status_decided") }}</span>
          <span v-else class="chip thinking">⛏ {{ t("ui.status_thinking") }}</span>
          <span v-if="p.isPeeking" class="chip peek">👁 {{ t("ui.status_peeking") }}</span>
          <span
            v-if="p.lastChoice"
            class="chip last"
            :class="p.lastChoice === 'LEAVE' ? 'left' : 'stayed'"
          >
            {{ p.lastChoice === "LEAVE" ? t("ui.last_left") : t("ui.last_stayed") }}
          </span>
        </div>
      </div>
    </section>

    <!-- 自分の操作 -->
    <footer v-if="isPlaying" class="dock">
      <template v-if="!isPlayer">
        <div class="dock-message">👀 {{ t("ui.spectating") }}</div>
      </template>
      <template v-else-if="isMyTurn">
        <div v-if="peekedCard" class="peek-result">
          <span>{{ t("ui.peek_result") }}</span>
          <span
            class="mini-card"
            :class="peekedCard.kind === 'TREASURE' ? 'treasure' : 'trap'"
            data-test="peek-card"
          >
            {{
              peekedCard.kind === "TREASURE"
                ? `💎 ${peekedCard.value}`
                : `${TRAP_META[peekedCard.trapType].icon} ${trapName(peekedCard.trapType)}`
            }}
          </span>
          <span v-if="peekIsDeadly" class="peek-deadly">{{ t("ui.peek_deadly") }}</span>
        </div>
        <div class="dock-prompt">{{ t("ui.prompt") }}</div>
        <div class="choice-row">
          <button class="choice-btn stay" data-test="stay" @click="choose('STAY')">
            <span class="choice-icon">⛏️</span>
            <span class="choice-label">{{ t("ui.stay") }}</span>
            <span class="choice-sub">{{ t("ui.stay_sub") }}</span>
          </button>
          <button class="choice-btn leave" data-test="leave" @click="choose('LEAVE')">
            <span class="choice-icon">🏃</span>
            <span class="choice-label">{{ t("ui.leave") }}</span>
            <span class="choice-sub">
              {{ t("ui.leave_sub", { n: myStash }) }}
              <template v-if="state.pathLeftover > 0">
                <br />{{ t("ui.leave_bonus", { n: state.pathLeftover }) }}
              </template>
            </span>
          </button>
        </div>
        <button v-if="canTorch" class="torch-btn" data-test="torch" @click="useTorch">
          🔥 {{ t("ui.use_torch") }}
        </button>
      </template>
      <template v-else-if="myChoice">
        <div class="dock-message">
          {{ t("ui.chosen", { choice: myChoice === "STAY" ? t("ui.stay") : t("ui.leave") }) }}
          <span class="dock-sub">{{ t("ui.waiting_others", { n: waitingCount }) }}</span>
        </div>
      </template>
      <template v-else-if="!inCave">
        <div class="dock-message">⛺ {{ t("ui.in_camp", { n: myBank }) }}</div>
      </template>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import {
  CaveDiveRuleset,
  TRAP_COPIES,
  TRAP_TYPES,
  type CaveCard,
  type CaveChoice,
  type CaveDiveAction,
  type CaveDiveState,
  type TrapType,
} from "@engine/shared/rules/CaveDiveRuleset";
import { useGameSession } from "@/composables/useGameSession";
import { revealed } from "@/utils/revealed";

const props = defineProps<{
  state: CaveDiveState;
  myPlayerId?: string;
}>();

const emit = defineEmits<{ (e: "action", action: CaveDiveAction): void }>();

const { t: $t } = useI18n();
const t = (key: string, params?: Record<string, unknown>) =>
  $t(`games.cave_dive.${key}`, params ?? {});

const { isPlayer, isPlaying, isMyTurn, can, send } = useGameSession(props, emit, CaveDiveRuleset);

const TRAP_META: Record<TrapType, { icon: string }> = {
  SNAKE: { icon: "🐍" },
  SPIDER: { icon: "🕷️" },
  ROCKFALL: { icon: "🪨" },
  FLOOD: { icon: "🌊" },
  FIRE: { icon: "🔥" },
};
const trapName = (trap: TrapType) => t(`traps.${trap}`);

const me = computed(() => props.myPlayerId ?? "");
const isFinished = computed(() => props.state.status === "FINISHED");

// 山札は誰にも見えない Secret。マスク後は { remaining } が届く
const deckRemaining = computed(() => {
  const deck = revealed(props.state.deck) as unknown;
  if (Array.isArray(deck)) return deck.length;
  if (deck && typeof deck === "object" && "remaining" in deck) {
    return Number((deck as { remaining: number }).remaining);
  }
  return 0;
});

const seenTraps = computed(() => new Set(props.state.trapsSeenThisRound));

// 崩落リスク: 公開情報（出た罠の種類と山札の残り枚数）だけから求める次の 1 枚で崩落する確率
const riskRatio = computed(() => {
  if (deckRemaining.value === 0) return 0;
  const deadly = seenTraps.value.size * (TRAP_COPIES - 1);
  return Math.min(1, deadly / deckRemaining.value);
});
const riskPercent = computed(() => Math.round(riskRatio.value * 100));
const riskLevel = computed(() =>
  riskRatio.value >= 0.25 ? "high" : riskRatio.value >= 0.1 ? "mid" : "low",
);

// 崩落を起こしたカード（同じ罠の 2 枚目）。ラウンドが続いていれば通常は無い
const collapseIndex = computed(() => {
  const seen = new Set<TrapType>();
  for (let i = 0; i < props.state.path.length; i++) {
    const card = props.state.path[i];
    if (card.kind !== "TRAP") continue;
    if (seen.has(card.trapType)) return i;
    seen.add(card.trapType);
  }
  return -1;
});

const inCave = computed(() => props.state.inCave.includes(me.value));
const myStash = computed(() => props.state.roundStash[me.value] ?? 0);
const myBank = computed(() => props.state.bank[me.value] ?? 0);

// 自分の選択と松明の覗き見は本人にだけ中身が届く（他人の分は "?"）
const myChoice = computed(() => {
  const c = revealed(props.state.choices[me.value]) as unknown;
  return c === "STAY" || c === "LEAVE" ? (c as CaveChoice) : undefined;
});
const peekedCard = computed(() => {
  const c = revealed(props.state.peek[me.value]) as unknown;
  return c && typeof c === "object" ? (c as CaveCard) : undefined;
});
const peekIsDeadly = computed(
  () => peekedCard.value?.kind === "TRAP" && seenTraps.value.has(peekedCard.value.trapType),
);

const canTorch = computed(() => can((a) => a.type === "TORCH"));
const waitingCount = computed(
  () => props.state.inCave.filter((p) => !props.state.choices[p]).length,
);

const leaderScore = computed(() =>
  Math.max(0, ...props.state.playerIds.map((p) => props.state.bank[p] ?? 0)),
);

const playerCards = computed(() =>
  props.state.playerIds.map((id) => {
    const bank = props.state.bank[id] ?? 0;
    const inCaveNow = props.state.inCave.includes(id);
    const hasChosen = !!props.state.choices[id];
    return {
      id,
      isMe: id === me.value,
      bank,
      stash: props.state.roundStash[id] ?? 0,
      inCave: inCaveNow,
      hasChosen,
      isThinking: isPlaying.value && inCaveNow && !hasChosen,
      isPeeking: !!props.state.peek[id],
      torchUsed: !!props.state.torchUsed[id],
      isLeader: bank > 0 && bank === leaderScore.value,
      lastChoice: props.state.revealedChoices?.[id],
    };
  }),
);

const standings = computed(() =>
  props.state.playerIds
    .map((id) => ({ id, bank: props.state.bank[id] ?? 0 }))
    .sort((a, b) => b.bank - a.bank)
    .map((row) => ({ ...row, isWinner: row.bank === leaderScore.value })),
);

const choose = (choice: CaveChoice) => {
  if (!can((a) => a.type === "CHOOSE" && a.choice === choice)) return;
  send({ type: "CHOOSE", choice });
};
const useTorch = () => {
  if (!canTorch.value) return;
  send({ type: "TORCH" });
};

// 新しいカードがめくられたら道の右端（最新）までスクロールする
const pathEl = ref<HTMLElement | null>(null);
watch(
  () => props.state.path.length,
  async () => {
    await nextTick();
    const el = pathEl.value;
    if (el && typeof el.scrollTo === "function") {
      el.scrollTo({ left: el.scrollWidth, behavior: "smooth" });
    }
  },
);
</script>

<style scoped>
.cave-view {
  --gold: #fbbf24;
  --danger: #f87171;
  --safe: #34d399;
  --panel: rgba(255, 255, 255, 0.05);
  --panel-border: rgba(255, 255, 255, 0.1);
  --muted: #94a3b8;

  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  height: 100%;
  overflow-y: auto;
  padding: 20px;
  box-sizing: border-box;
  color: #f1f5f9;
  background:
    radial-gradient(ellipse at top, rgba(120, 83, 44, 0.25), transparent 60%),
    linear-gradient(180deg, #1c1917 0%, #0c0a09 100%);
}

/* --- HUD --- */
.hud {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}
.hud-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 16px;
  background: var(--panel);
  border: 1px solid var(--panel-border);
  border-radius: 12px;
  min-width: 96px;
}
.hud-item.rounds {
  flex: 1 1 220px;
}
.hud-label {
  font-size: 0.72rem;
  letter-spacing: 0.08em;
  color: var(--muted);
}
.hud-value {
  font-size: 1.25rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.hud-value.gold {
  color: var(--gold);
}
.round-track {
  display: flex;
  gap: 6px;
}
.round-dot {
  flex: 1;
  height: 8px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.12);
}
.round-dot.done {
  background: rgba(251, 191, 36, 0.45);
}
.round-dot.current {
  background: var(--gold);
  box-shadow: 0 0 8px rgba(251, 191, 36, 0.7);
}
.risk.low .hud-value {
  color: var(--safe);
}
.risk.mid .hud-value {
  color: var(--gold);
}
.risk.high {
  border-color: rgba(248, 113, 113, 0.5);
}
.risk.high .hud-value {
  color: var(--danger);
}

/* --- 罠トラッカー --- */
.traps {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
}
.trap-chip {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 8px 4px;
  border-radius: 10px;
  background: var(--panel);
  border: 1px solid var(--panel-border);
  opacity: 0.55;
  transition: all 0.25s;
}
.trap-chip.armed {
  opacity: 1;
  border-color: rgba(248, 113, 113, 0.7);
  background: rgba(127, 29, 29, 0.35);
  box-shadow: 0 0 12px rgba(248, 113, 113, 0.25);
}
.trap-icon {
  font-size: 1.4rem;
}
.trap-name {
  font-size: 0.75rem;
}
.trap-warn {
  font-size: 0.68rem;
  font-weight: 700;
  color: var(--danger);
}

/* --- 洞窟の道 --- */
.section-title {
  font-size: 0.75rem;
  letter-spacing: 0.08em;
  color: var(--muted);
  margin-bottom: 6px;
}
.path {
  display: flex;
  align-items: center;
  overflow-x: auto;
  padding: 12px 8px;
  border-radius: 14px;
  background: rgba(0, 0, 0, 0.35);
  border: 1px solid var(--panel-border);
  min-height: 116px;
}
.path-entrance {
  font-size: 1.8rem;
  flex-shrink: 0;
}
.path-link {
  flex-shrink: 0;
  width: 14px;
  height: 2px;
  background: repeating-linear-gradient(90deg, #78716c 0 4px, transparent 4px 7px);
}
.cave-card {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  width: 64px;
  height: 88px;
  border-radius: 10px;
  border: 2px solid transparent;
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.4);
}
.cave-card.latest {
  animation: flip-in 0.35s ease-out;
  outline: 2px solid rgba(255, 255, 255, 0.7);
  outline-offset: 2px;
}
.cave-card.treasure {
  background: linear-gradient(160deg, #92400e, #451a03);
  border-color: rgba(251, 191, 36, 0.6);
}
.cave-card.trap {
  background: linear-gradient(160deg, #3f3f46, #18181b);
  border-color: rgba(161, 161, 170, 0.5);
}
.cave-card.trap-snake {
  border-color: #4ade80;
}
.cave-card.trap-spider {
  border-color: #c084fc;
}
.cave-card.trap-rockfall {
  border-color: #a8a29e;
}
.cave-card.trap-flood {
  border-color: #60a5fa;
}
.cave-card.trap-fire {
  border-color: #fb923c;
}
.cave-card.collapse {
  background: linear-gradient(160deg, #991b1b, #450a0a);
  border-color: var(--danger);
}
.cave-card.next {
  background: repeating-linear-gradient(45deg, #292524 0 6px, #1c1917 6px 12px);
  border: 2px dashed #57534e;
  color: #78716c;
  font-size: 1.6rem;
  font-weight: 700;
}
.card-icon {
  font-size: 1.6rem;
}
.card-value {
  font-size: 1.3rem;
  font-weight: 800;
  color: var(--gold);
}
.card-caption {
  font-size: 0.68rem;
  color: #e4e4e7;
}
@keyframes flip-in {
  from {
    transform: rotateY(90deg) scale(0.9);
    opacity: 0;
  }
  to {
    transform: none;
    opacity: 1;
  }
}

/* --- 出来事 --- */
.event-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 14px;
  border-radius: 10px;
  background: rgba(251, 191, 36, 0.1);
  border: 1px solid rgba(251, 191, 36, 0.3);
  color: #fde68a;
  font-size: 0.92rem;
}

/* --- 探検家 --- */
.players {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 10px;
}
.player-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: 12px;
  background: var(--panel);
  border: 1px solid var(--panel-border);
  transition: all 0.25s;
}
.player-card.me {
  border-color: rgba(96, 165, 250, 0.7);
  background: rgba(59, 130, 246, 0.12);
}
.player-card.out {
  opacity: 0.6;
}
.player-card.waiting {
  box-shadow: 0 0 0 1px rgba(251, 191, 36, 0.4);
}
.player-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
}
.player-name {
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.crown {
  margin-right: 4px;
}
.me-tag {
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 6px;
  background: #3b82f6;
  font-size: 0.68rem;
  vertical-align: middle;
}
.torch.used {
  filter: grayscale(1);
  opacity: 0.35;
}
.player-scores {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.score-block {
  display: flex;
  flex-direction: column;
}
.score-label {
  font-size: 0.68rem;
  color: var(--muted);
}
.score-value {
  font-size: 1.3rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.score-value.stash {
  color: var(--gold);
}
.player-status {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.chip {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.72rem;
  background: rgba(255, 255, 255, 0.08);
}
.chip.decided {
  background: rgba(52, 211, 153, 0.2);
  color: #a7f3d0;
}
.chip.thinking {
  background: rgba(251, 191, 36, 0.18);
  color: #fde68a;
}
.chip.peek {
  background: rgba(251, 146, 60, 0.2);
  color: #fed7aa;
}
.chip.last.left {
  background: rgba(96, 165, 250, 0.18);
  color: #bfdbfe;
}
.chip.last.stayed {
  background: rgba(168, 162, 158, 0.18);
}

/* --- 結果 --- */
.results {
  padding: 16px;
  border-radius: 14px;
  background: rgba(251, 191, 36, 0.08);
  border: 1px solid rgba(251, 191, 36, 0.35);
}
.results-title {
  font-weight: 800;
  font-size: 1.1rem;
  margin-bottom: 10px;
  color: var(--gold);
}
.standings {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.standing-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--panel);
}
.standing-row.winner {
  background: rgba(251, 191, 36, 0.2);
}
.standing-row.me {
  outline: 1px solid rgba(96, 165, 250, 0.7);
}
.standing-rank {
  width: 28px;
  text-align: center;
  font-weight: 800;
}
.standing-name {
  flex: 1;
  font-weight: 700;
}
.standing-score {
  font-weight: 800;
  color: var(--gold);
  font-variant-numeric: tabular-nums;
}

/* --- 操作パネル --- */
.dock {
  margin-top: auto;
  position: sticky;
  bottom: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 14px;
  border-radius: 16px;
  background: rgba(12, 10, 9, 0.92);
  border: 1px solid var(--panel-border);
  backdrop-filter: blur(6px);
}
.dock-prompt {
  font-weight: 700;
}
.dock-message {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  font-weight: 700;
  text-align: center;
}
.dock-sub {
  font-weight: 400;
  font-size: 0.85rem;
  color: var(--muted);
}
.choice-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  width: 100%;
  max-width: 520px;
}
.choice-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 14px 10px;
  border: none;
  border-radius: 14px;
  color: white;
  cursor: pointer;
  transition:
    transform 0.15s,
    box-shadow 0.15s;
}
.choice-btn:hover {
  transform: translateY(-2px);
}
.choice-btn:active {
  transform: translateY(1px);
}
.choice-btn.stay {
  background: linear-gradient(160deg, #d97706, #92400e);
  box-shadow: 0 4px 0 #78350f;
}
.choice-btn.leave {
  background: linear-gradient(160deg, #2563eb, #1e3a8a);
  box-shadow: 0 4px 0 #1e3a8a;
}
.choice-icon {
  font-size: 1.6rem;
}
.choice-label {
  font-size: 1.1rem;
  font-weight: 800;
}
.choice-sub {
  font-size: 0.78rem;
  opacity: 0.9;
  text-align: center;
}
.torch-btn {
  padding: 6px 16px;
  border-radius: 999px;
  border: 1px solid rgba(251, 146, 60, 0.6);
  background: rgba(251, 146, 60, 0.12);
  color: #fed7aa;
  cursor: pointer;
  font-size: 0.85rem;
}
.torch-btn:hover {
  background: rgba(251, 146, 60, 0.25);
}
.peek-result {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 0.9rem;
}
.mini-card {
  padding: 4px 10px;
  border-radius: 8px;
  font-weight: 700;
}
.mini-card.treasure {
  background: rgba(251, 191, 36, 0.2);
  color: var(--gold);
}
.mini-card.trap {
  background: rgba(113, 113, 122, 0.3);
}
.peek-deadly {
  color: var(--danger);
  font-weight: 800;
}

@media (max-width: 560px) {
  .cave-view {
    padding: 12px;
  }
  .trap-name {
    display: none;
  }
}
</style>
