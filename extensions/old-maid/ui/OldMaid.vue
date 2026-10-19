<template>
  <div class="old-maid">
    <header class="hud">
      <span class="variant">{{ tr(state.variant) }}</span>
      <span class="discards">{{ tr("discards", { n: state.discards.length }) }}</span>
      <span v-if="state.variant === 'jijinuki'" class="jiji">
        <span class="jiji-label">
          {{ state.revealedJiji ? tr("jijiRevealed") : tr("jijiHidden") }}
        </span>
        <span class="card small" :class="cardClass(state.revealedJiji ?? '?')">
          {{ cardLabel(state.revealedJiji ?? "?") }}
        </span>
      </span>
      <span v-if="!isPlayer" class="spectating">{{ tr("spectating") }}</span>
    </header>

    <section class="opponents">
      <div
        v-for="p in opponents"
        :key="p.id"
        class="opponent"
        :class="{
          active: state.activePlayers?.includes(p.id),
          target: p.id === target,
          out: p.place !== null,
          loser: state.loserId === p.id,
        }"
      >
        <div class="name">{{ p.id }}</div>
        <div class="count">
          <template v-if="p.place !== null"
            >{{ tr("out") }} · {{ tr("place", { n: p.place }) }}</template
          >
          <template v-else>{{ tr("cards", { n: p.count }) }}</template>
        </div>
        <div class="mini-fan">
          <span v-for="i in Math.min(p.count, 12)" :key="i" class="mini-back" />
        </div>
      </div>
    </section>

    <section class="table">
      <p class="status">{{ statusText }}</p>

      <!-- 引かれる側の手札（伏せたまま）。自分の手番ならクリックで引く -->
      <div v-if="state.status === 'PLAYING' && target" class="target-fan">
        <button
          v-for="(_, i) in targetCount"
          :key="`${target}-${i}`"
          class="card back"
          :class="{ pickable: canDraw(i), hovered: hovered === i }"
          :disabled="!canDraw(i)"
          :style="fanStyle(i, targetCount)"
          @mouseenter="hovered = i"
          @mouseleave="hovered = null"
          @click="draw(i)"
        />
      </div>

      <p v-if="lastDrawText" class="last-draw">{{ lastDrawText }}</p>
      <div v-if="state.lastDraw?.pair" class="pair">
        <span v-for="c in state.lastDraw.pair" :key="c" class="card small" :class="cardClass(c)">
          {{ cardLabel(c) }}
        </span>
      </div>
    </section>

    <section v-if="me" class="my-area" :class="{ 'my-turn': isMyTurn }">
      <div class="my-title">
        {{ tr("yourHand") }} · {{ tr("cards", { n: myHand.length }) }}
        <template v-if="myPlace !== null">
          · {{ tr("out") }} ({{ tr("place", { n: myPlace }) }})</template
        >
      </div>
      <div class="my-hand">
        <span v-for="(c, i) in sortedHand" :key="`${c}-${i}`" class="card" :class="cardClass(c)">
          {{ cardLabel(c) }}
        </span>
      </div>
    </section>

    <div v-if="state.status === 'FINISHED'" class="result">
      <div class="result-card">
        <h2>{{ tr("result") }}</h2>
        <p class="headline">{{ resultText }}</p>
        <div v-if="state.loserId" class="loser-hand">
          <span
            v-for="(c, i) in handOf(state.loserId)"
            :key="`l-${c}-${i}`"
            class="card"
            :class="cardClass(c)"
          >
            {{ cardLabel(c) }}
          </span>
        </div>
        <div v-if="state.revealedJiji" class="loser-hand">
          <span class="jiji-label">{{ tr("jijiRevealed") }}</span>
          <span class="card small" :class="cardClass(state.revealedJiji)">
            {{ cardLabel(state.revealedJiji) }}
          </span>
        </div>
        <h3>{{ tr("finishedOrder") }}</h3>
        <ol>
          <li v-for="id in state.finished" :key="id">{{ id }}</li>
        </ol>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { revealed, useGameSession } from "@engine/sdk/vue";
import {
  JOKER,
  OldMaidRuleset,
  handSize,
  nextHolder,
  rankOf,
  type Card,
  type OldMaidAction,
  type OldMaidState,
} from "@engine/ext-old-maid/rules/OldMaidRuleset";

const props = defineProps<{ state: OldMaidState; myPlayerId?: string }>();
const emit = defineEmits<{ (e: "action", action: OldMaidAction): void }>();
const { isPlayer, isMyTurn, can, send } = useGameSession(props, emit, OldMaidRuleset);
const { t } = useI18n();
// ババ抜き・ジジ抜きで画面を共有するので、画面の文言は old_maid の下にまとめてある
const tr = (key: string, params?: Record<string, unknown>) =>
  t(`games.old_maid.ui.${key}`, params ?? {});

const hovered = ref<number | null>(null);

const me = computed(() =>
  props.myPlayerId && props.state.playerIds.includes(props.myPlayerId) ? props.myPlayerId : null,
);
// 観戦者は先頭のプレイヤーの位置から見る（手札はサーバーでマスク済み）
const viewer = computed(() => me.value ?? props.state.playerIds[0] ?? "");

const handOf = (id: string): Card[] => revealed(props.state.hands[id]) ?? [];
const myHand = computed(() => (me.value ? handOf(me.value) : []));

const RANK_ORDER = "A23456789TJQK";
const sortedHand = computed(() =>
  [...myHand.value].sort((a, b) => rankValue(a) - rankValue(b) || a.localeCompare(b)),
);
function rankValue(card: Card): number {
  return card === JOKER ? 99 : RANK_ORDER.indexOf(rankOf(card));
}

const placeOf = (id: string): number | null => {
  const i = props.state.finished.indexOf(id);
  return i >= 0 ? i + 1 : null;
};
const myPlace = computed(() => (me.value ? placeOf(me.value) : null));

// 自分の次の席から順に並べる（引く相手が左端に来る）
const opponents = computed(() => {
  const ids = props.state.playerIds;
  const start = ids.indexOf(viewer.value);
  return ids
    .map((_, k) => ids[(start + k) % ids.length]!)
    .filter((id) => id !== me.value)
    .map((id) => ({ id, count: handSize(props.state.hands[id]), place: placeOf(id) }));
});

// 今の手番の人が引く相手
const drawer = computed(() => props.state.activePlayers?.[0] ?? null);
const target = computed(() => (drawer.value ? nextHolder(props.state, drawer.value) : null));
const targetCount = computed(() => (target.value ? handSize(props.state.hands[target.value]) : 0));

const canDraw = (index: number) => can((a) => a.type === "DRAW" && a.index === index);
const draw = (index: number) => {
  if (!canDraw(index)) return;
  hovered.value = null;
  send({ type: "DRAW", index });
};

const fanStyle = (i: number, total: number) => {
  const mid = (total - 1) / 2;
  const angle = total > 1 ? (i - mid) * Math.min(6, 60 / total) : 0;
  return { transform: `rotate(${angle}deg) translateY(${Math.abs(i - mid) * 2}px)` };
};

const statusText = computed(() => {
  if (props.state.status !== "PLAYING" || !drawer.value || !target.value) return "";
  if (isMyTurn.value) return tr("yourTurn", { name: target.value });
  return tr("waiting", { name: drawer.value });
});

const lastDrawText = computed(() => {
  const d = props.state.lastDraw;
  if (!d) return "";
  const head = tr("drawFrom", { from: d.fromId, drawer: d.drawerId });
  const tail = d.pair ? tr("paired", { cards: d.pair.map(cardLabel).join(" ") }) : tr("noPair");
  return `${head} — ${tail}`;
});

const resultText = computed(() => {
  const loser = props.state.loserId;
  if (me.value && loser === me.value) return tr("youLose");
  if (me.value && loser) return `${tr("youWin")} — ${tr("loser", { name: loser })}`;
  return loser ? tr("loser", { name: loser }) : "";
});

const SUIT_SYMBOL: Record<string, string> = { S: "♠", H: "♥", D: "♦", C: "♣" };
function cardLabel(card: Card): string {
  if (card === "?") return "?";
  if (card === JOKER) return "🃏";
  const rank = rankOf(card);
  return `${SUIT_SYMBOL[card.charAt(1)] ?? ""}${rank === "T" ? "10" : rank}`;
}
function cardClass(card: Card): Record<string, boolean> {
  const suit = card.charAt(1);
  return {
    red: suit === "H" || suit === "D",
    joker: card === JOKER,
    back: card === "?",
  };
}
</script>

<style scoped>
.old-maid {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  height: 100%;
  min-height: 520px;
  padding: 12px;
  box-sizing: border-box;
  color: #f8fafc;
  background: radial-gradient(circle at center, #1e5631 0%, #0a2e13 100%);
  overflow: hidden;
}

.hud {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  font-size: 0.9rem;
}
.variant {
  font-weight: bold;
  font-size: 1.05rem;
}
.discards,
.spectating {
  opacity: 0.8;
}
.jiji {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.jiji-label {
  font-size: 0.8rem;
  opacity: 0.85;
}

.opponents {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px;
}
.opponent {
  min-width: 120px;
  padding: 8px 12px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.08);
  border: 2px solid transparent;
  text-align: center;
  transition: all 0.2s;
}
.opponent.active {
  border-color: #facc15;
}
.opponent.target {
  background: rgba(59, 130, 246, 0.25);
}
.opponent.out {
  opacity: 0.55;
}
.opponent.loser {
  border-color: #ef4444;
}
.name {
  font-weight: bold;
  font-size: 0.85rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.count {
  font-size: 0.75rem;
  opacity: 0.8;
}
.mini-fan {
  display: flex;
  justify-content: center;
  height: 18px;
  margin-top: 4px;
}
.mini-back {
  width: 10px;
  height: 16px;
  margin-left: -4px;
  border-radius: 2px;
  border: 1px solid #fff;
  background: repeating-linear-gradient(45deg, #1d4ed8 0 3px, #2563eb 3px 6px);
}

.table {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
}
.status {
  margin: 0;
  font-weight: bold;
  color: #facc15;
}
.last-draw {
  margin: 0;
  font-size: 0.85rem;
  opacity: 0.85;
}
.pair {
  display: flex;
  gap: 6px;
}

.target-fan {
  display: flex;
  justify-content: center;
  flex-wrap: nowrap;
  padding: 12px 24px;
}
.target-fan .card {
  margin-left: -22px;
  transition: transform 0.15s;
}
.target-fan .card:first-child {
  margin-left: 0;
}
.target-fan .card.pickable {
  cursor: pointer;
}
.target-fan .card.pickable.hovered {
  translate: 0 -16px;
  box-shadow: 0 0 0 3px #facc15;
  z-index: 1;
}

.card {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 76px;
  border-radius: 6px;
  border: 1px solid #cbd5e1;
  background: #fff;
  color: #0f172a;
  font-weight: bold;
  font-size: 1rem;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
  user-select: none;
  padding: 0;
}
.card.small {
  width: 34px;
  height: 48px;
  font-size: 0.8rem;
}
.card.red {
  color: #dc2626;
}
.card.joker {
  font-size: 1.6rem;
}
.card.back {
  color: transparent;
  border: 2px solid #fff;
  background: repeating-linear-gradient(45deg, #1d4ed8 0 6px, #2563eb 6px 12px);
}
.card:disabled {
  cursor: default;
}

.my-area {
  padding: 10px;
  border-radius: 12px;
  background: rgba(0, 0, 0, 0.25);
  border: 2px solid transparent;
}
.my-area.my-turn {
  border-color: #facc15;
}
.my-title {
  font-size: 0.85rem;
  margin-bottom: 8px;
}
.my-hand {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: center;
}

.result {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.7);
  z-index: 10;
}
.result-card {
  min-width: 260px;
  max-width: 90%;
  padding: 24px;
  border-radius: 14px;
  background: #0f172a;
  text-align: center;
}
.result-card h2 {
  margin: 0 0 8px;
  color: #facc15;
}
.headline {
  font-size: 1.1rem;
  font-weight: bold;
}
.loser-hand {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 6px;
  margin: 8px 0;
}
.result-card ol {
  text-align: left;
  display: inline-block;
  margin: 4px 0 0;
}
</style>
