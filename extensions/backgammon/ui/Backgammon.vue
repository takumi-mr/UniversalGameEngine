<template>
  <div class="bg-container">
    <div class="bg-wrapper">
      <div class="bg-header">
        <div class="side-card" :class="{ active: isActiveSide(opponent) }">
          <span class="checker-icon" :class="colorClass(opponent)" />
          <span class="side-name">{{ sideLabel(opponent) }}</span>
          <span class="pip">{{ t("ui.pip", { n: pips(opponent) }) }}</span>
        </div>
        <div class="status" :class="{ finished: state.status === 'FINISHED' }">
          {{ statusText }}
        </div>
        <div class="side-card" :class="{ active: isActiveSide(viewer) }">
          <span class="checker-icon" :class="colorClass(viewer)" />
          <span class="side-name">{{ sideLabel(viewer) }}</span>
          <span class="pip">{{ t("ui.pip", { n: pips(viewer) }) }}</span>
        </div>
      </div>

      <div class="board">
        <!-- 上の段: 左から 13〜18 | バー | 19〜24、下の段: 左から 12〜7 | バー | 6〜1（番号は自分から見た数） -->
        <template v-for="row in rows" :key="row.name">
          <div class="half" :class="row.name">
            <div
              v-for="cell in row.cells"
              :key="cell.key"
              :data-test="cell.kind === 'bar' ? `bar-${row.name}` : `pip-${cell.pip}`"
              :class="cell.kind === 'bar' ? barClass(row.name) : pointClass(cell, row.name)"
              @click="cell.kind === 'bar' ? onBar(row.name) : onPoint(cell.index!)"
            >
              <template v-if="cell.kind === 'point'">
                <span class="pip-label">{{ cell.pip }}</span>
                <div class="stack">
                  <span
                    v-for="n in Math.min(count(cell.index!), 5)"
                    :key="n"
                    class="checker"
                    :class="colorClass(owner(cell.index!))"
                  >
                    <template v-if="n === 5 && count(cell.index!) > 5">{{
                      count(cell.index!)
                    }}</template>
                  </span>
                </div>
              </template>
              <template v-else>
                <div class="stack">
                  <span
                    v-for="n in Math.min(barCount(row.name), 4)"
                    :key="n"
                    class="checker"
                    :class="colorClass(barSide(row.name))"
                  >
                    <template v-if="n === 4 && barCount(row.name) > 4">{{
                      barCount(row.name)
                    }}</template>
                  </span>
                </div>
              </template>
            </div>
          </div>
          <div
            class="tray"
            :class="[row.name, trayClass(row.name)]"
            :data-test="`tray-${row.name}`"
            @click="onTray(row.name)"
          >
            <span class="tray-count">{{ state.off[traySide(row.name)] }}</span>
            <span class="tray-label">{{ t("ui.off") }}</span>
          </div>
        </template>

        <!-- ダブリングキューブ: 真ん中なら右の列の中央、持ち主がいればその側の置き場の端 -->
        <div v-if="state.cubeEnabled" class="cube-slot" :class="cubePlace">
          <span class="cube" data-test="cube">{{ cubeFace }}</span>
        </div>

        <div class="dice-area">
          <span
            v-for="(d, i) in diceView"
            :key="i"
            class="die"
            :class="[colorClass(state.diceBy ?? viewer), { used: d.used }]"
          >
            <span v-for="p in pipsOfDie(d.value)" :key="p" class="dot" :class="`d${p}`" />
          </span>
          <button
            v-if="canRoll"
            class="roll-btn"
            data-test="roll"
            :class="{ 'is-hint': isHint((a) => a.type === 'ROLL') }"
            @click="roll"
          >
            {{ t("ui.roll") }}
          </button>
          <button
            v-if="canDoubleNow"
            class="roll-btn cube-btn"
            data-test="double"
            :class="{ 'is-hint': isHint((a) => a.type === 'DOUBLE') }"
            @click="send({ type: 'DOUBLE' })"
          >
            {{ t("ui.double", { value: state.cube.value * 2 }) }}
          </button>
          <template v-if="canRespond">
            <button
              class="roll-btn"
              data-test="take"
              :class="{ 'is-hint': isHint((a) => a.type === 'TAKE') }"
              @click="send({ type: 'TAKE' })"
            >
              {{ t("ui.take") }}
            </button>
            <button
              class="roll-btn drop-btn"
              data-test="drop"
              :class="{ 'is-hint': isHint((a) => a.type === 'DROP') }"
              @click="send({ type: 'DROP' })"
            >
              {{ t("ui.drop") }}
            </button>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useGameSession } from "@engine/sdk/vue";
import {
  BackgammonRuleset,
  BAR,
  MAX_CUBE,
  OFF,
  WHITE,
  actingSide,
  destinationOf,
  pipCount,
  type BackgammonAction,
  type BackgammonState,
  type Destination,
  type Side,
} from "@engine/ext-backgammon/rules/BackgammonRuleset";

const props = defineProps<{
  state: BackgammonState;
  myPlayerId?: string;
  /** おすすめの手（ヒント・ヘルプ）。動かす駒と行き先、または「振る」・キューブのボタンを光らせる */
  hint?: BackgammonAction;
}>();
const emit = defineEmits<{ (e: "action", action: BackgammonAction): void }>();

const { myRole, legalActions, can, send, isHint, hint } = useGameSession(
  props,
  emit,
  BackgammonRuleset,
);
const { t: rawT } = useI18n();
const t = (key: string, params?: Record<string, unknown>) =>
  rawT(`games.backgammon.${key}`, params ?? {});

type RowName = "top" | "bottom";

/** 下側に置く（自分の）側。観戦者は白の視点 */
const viewer = computed<Side>(() => (myRole.value === "-1" ? -1 : WHITE));
const opponent = computed<Side>(() => -viewer.value as Side);

/** viewer から見たポイント番号（1〜24）の index */
const indexOfPip = (pip: number) => (viewer.value === WHITE ? pip - 1 : 24 - pip);

interface Cell {
  key: string;
  kind: "point" | "bar";
  index?: number;
  pip?: number;
}
const pointCell = (pip: number): Cell => ({
  key: `p${pip}`,
  kind: "point",
  pip,
  index: indexOfPip(pip),
});
const rows = computed<{ name: RowName; cells: Cell[] }[]>(() => [
  {
    name: "top",
    cells: [
      ...[13, 14, 15, 16, 17, 18].map(pointCell),
      { key: "bar", kind: "bar" },
      ...[19, 20, 21, 22, 23, 24].map(pointCell),
    ],
  },
  {
    name: "bottom",
    cells: [
      ...[12, 11, 10, 9, 8, 7].map(pointCell),
      { key: "bar", kind: "bar" },
      ...[6, 5, 4, 3, 2, 1].map(pointCell),
    ],
  },
]);

const count = (index: number) => Math.abs(props.state.points[index]);
const owner = (index: number): Side => (props.state.points[index] > 0 ? 1 : -1);
const colorClass = (side: Side) => (side === WHITE ? "white" : "black");
const barSide = (row: RowName): Side => (row === "bottom" ? viewer.value : opponent.value);
const barCount = (row: RowName) => props.state.bar[barSide(row)];
const traySide = barSide;
const pips = (side: Side) => pipCount(props.state, side);
const isActiveSide = (side: Side) =>
  props.state.status === "PLAYING" && actingSide(props.state) === side;

const sideLabel = (side: Side) => {
  const color = t(side === WHITE ? "ui.white" : "ui.black");
  return myRole.value !== undefined && side === viewer.value ? t("ui.you", { color }) : color;
};

// --- 選択と移動 ---

type Source = number | typeof BAR;
const selected = ref<Source | null>(null);
watch(
  () => props.state,
  () => (selected.value = null),
);

const moves = computed(() =>
  legalActions.value.filter(
    (a): a is Extract<BackgammonAction, { type: "MOVE" }> => a.type === "MOVE",
  ),
);
const sources = computed(() => new Set<Source>(moves.value.map((m) => m.from)));
/** 選んだ駒（バーから入れるしかなければバー）。 */
const activeSource = computed<Source | null>(() => {
  if (selected.value !== null) return selected.value;
  return sources.value.size === 1 && sources.value.has(BAR) ? BAR : null;
});
/** 選んだ駒の行き先 → 使う目（同じ行き先に複数の目で行けるなら小さい目） */
const destinations = computed(() => {
  const map = new Map<Destination, number>();
  const from = activeSource.value;
  if (from === null) return map;
  for (const m of moves.value) {
    if (m.from !== from) continue;
    const to = destinationOf(props.state, props.state.turn, from, m.die);
    if (to === null) continue;
    const cur = map.get(to);
    if (cur === undefined || m.die < cur) map.set(to, m.die);
  }
  return map;
});

const hintMove = computed(() => (hint.value?.type === "MOVE" ? hint.value : undefined));
const hintDest = computed<Destination | null>(() => {
  const h = hintMove.value;
  return h ? destinationOf(props.state, props.state.turn, h.from, h.die) : null;
});

function onPoint(index: number) {
  const die = destinations.value.get(index);
  if (die !== undefined && activeSource.value !== null) {
    send({ type: "MOVE", from: activeSource.value, die });
    return;
  }
  if (sources.value.has(index)) {
    selected.value = selected.value === index ? null : index;
  } else {
    selected.value = null;
  }
}
function onBar(row: RowName) {
  if (row === "bottom" && sources.value.has(BAR)) selected.value = BAR;
}
function onTray(row: RowName) {
  const die = destinations.value.get(OFF);
  if (row === "bottom" && die !== undefined && activeSource.value !== null) {
    send({ type: "MOVE", from: activeSource.value, die });
  }
}

const canRoll = computed(() => can((a) => a.type === "ROLL"));
const roll = () => send({ type: "ROLL" });

// --- ダブリングキューブ ---

const canDoubleNow = computed(() => can((a) => a.type === "DOUBLE"));
const canRespond = computed(() => can((a) => a.type === "TAKE"));
/** 真ん中のキューブは 64 の面を上にして置く（値は 1） */
const cubeFace = computed(() =>
  props.state.cube.owner === null && props.state.cube.value === 1
    ? MAX_CUBE
    : props.state.cube.value,
);
const cubePlace = computed(() => {
  const owner = props.state.cube.owner;
  if (owner === null) return "center";
  return owner === viewer.value ? "bottom" : "top";
});

// 向かい合うポイント（k と 25 - k）は偶奇が違うので、番号の偶奇で塗り分ければ色が交互になる
const pointClass = (cell: Cell, row: RowName) => {
  const index = cell.index ?? -1;
  return {
    point: true,
    [row]: true,
    odd: (cell.pip ?? 0) % 2 === 1,
    movable: sources.value.has(index),
    selected: activeSource.value === index,
    target: destinations.value.has(index),
    "is-hint": hintMove.value?.from === index || hintDest.value === index,
  };
};
const barClass = (row: RowName) => ({
  bar: true,
  movable: row === "bottom" && sources.value.has(BAR),
  selected: row === "bottom" && activeSource.value === BAR,
  "is-hint": row === "bottom" && hintMove.value?.from === BAR,
});
const trayClass = (row: RowName) => ({
  target: row === "bottom" && destinations.value.has(OFF),
  "is-hint": row === "bottom" && hintDest.value === OFF,
});

// --- ダイス ---

const diceView = computed(() => {
  const left = [...props.state.remaining];
  return props.state.dice.map((value) => {
    const i = left.indexOf(value);
    if (i >= 0) left.splice(i, 1);
    return { value, used: i < 0 };
  });
});
const DIE_DOTS: Record<number, number[]> = {
  1: [5],
  2: [1, 9],
  3: [1, 5, 9],
  4: [1, 3, 7, 9],
  5: [1, 3, 5, 7, 9],
  6: [1, 3, 4, 6, 7, 9],
};
const pipsOfDie = (value: number) => DIE_DOTS[value] ?? [];

// --- 状況の文 ---

const statusText = computed(() => {
  const s = props.state;
  if (s.status === "WAITING") return t("ui.waiting");
  if (s.status === "FINISHED") {
    if (s.winner === undefined) return t("ui.draw");
    const who = sideLabel(s.winner);
    const score = s.score ?? 1;
    if (s.resignedBy !== undefined) return t("ui.winResign", { who, score });
    if (s.droppedBy !== undefined) return t("ui.winDrop", { who, score });
    return t(`ui.win_${s.winType ?? "single"}`, { who, score });
  }
  const who = sideLabel(s.turn);
  const mine = myRole.value !== undefined && s.turn === viewer.value;
  if (s.phase === "DOUBLE") {
    const value = s.cube.value * 2;
    if (mine) return t("ui.waitingResponse", { who: sideLabel(opponent.value), value });
    return myRole.value !== undefined
      ? t("ui.doubleOffered", { who, value })
      : t("ui.doubleOfferedSpectator", { who, value });
  }
  if (s.blocked !== undefined && s.phase === "ROLL") {
    const prefix = t("ui.blocked", { who: sideLabel(s.blocked) });
    return `${prefix} ${mine ? t("ui.yourRoll") : t("ui.theirRoll", { who })}`;
  }
  if (s.openingRoll && s.phase === "MOVE") {
    return t("ui.opening", {
      who,
      white: s.openingRoll[1],
      black: s.openingRoll[-1],
    });
  }
  if (s.phase === "ROLL") return mine ? t("ui.yourRoll") : t("ui.theirRoll", { who });
  return mine ? t("ui.yourMove") : t("ui.theirMove", { who });
});
</script>

<style scoped>
.bg-container {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  box-sizing: border-box;
  background: radial-gradient(circle at 50% 30%, #2b1d14, #120c08);
  color: #f3e9dc;
  font-family: system-ui, sans-serif;
  overflow: auto;
}
.bg-wrapper {
  width: 100%;
  max-width: 820px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.bg-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.side-card {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(255, 255, 255, 0.04);
  opacity: 0.65;
  transition: all 0.25s ease;
}
.side-card.active {
  opacity: 1;
  border-color: #f2b544;
  box-shadow: 0 0 14px rgba(242, 181, 68, 0.35);
}
.side-name {
  font-weight: 700;
}
.pip {
  font-size: 0.8rem;
  color: #c9b49a;
}
.checker-icon {
  width: 16px;
  height: 16px;
  border-radius: 50%;
}
.status {
  flex: 1;
  text-align: center;
  font-weight: 600;
  min-width: 200px;
}
.status.finished {
  color: #f2b544;
  font-size: 1.1rem;
}

/* 盤: 上下 2 段 × (6 ポイント | バー | 6 ポイント) + 右にベアオフの置き場 */
.board {
  position: relative;
  display: grid;
  grid-template-columns: 1fr 9%;
  grid-template-rows: 1fr 1fr;
  gap: 6px 6px;
  aspect-ratio: 1.45;
  padding: 10px;
  border-radius: 14px;
  background: #5a3a22;
  box-shadow:
    inset 0 0 0 4px #3d2715,
    0 12px 30px rgba(0, 0, 0, 0.5);
}
.half {
  display: grid;
  grid-template-columns: repeat(6, 1fr) 0.8fr repeat(6, 1fr);
  background: #e7d3ae;
  min-height: 0;
}
.half.top {
  border-radius: 6px 6px 0 0;
}
.half.bottom {
  border-radius: 0 0 6px 6px;
}

.point {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
  cursor: default;
}
.point::before {
  content: "";
  position: absolute;
  left: 4%;
  right: 4%;
  height: 86%;
  background: #8c2f1f;
  pointer-events: none;
}
.point.odd::before {
  background: #2f4f4a;
}
.point.top::before {
  top: 0;
  clip-path: polygon(0 0, 100% 0, 50% 100%);
}
.point.bottom {
  flex-direction: column-reverse;
}
.point.bottom::before {
  bottom: 0;
  clip-path: polygon(50% 0, 100% 100%, 0 100%);
}
.pip-label {
  position: relative;
  z-index: 1;
  font-size: 0.68rem;
  font-weight: 700;
  color: #fdf6e8;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
  line-height: 1.5;
}
.stack {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
}
.point.bottom .stack {
  flex-direction: column-reverse;
}

.checker {
  width: 86%;
  aspect-ratio: 1;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 0.7rem;
  font-weight: 800;
  box-sizing: border-box;
  margin: -1px 0;
}
.white {
  background: radial-gradient(circle at 35% 30%, #fffdf6, #d9cdb5);
  border: 2px solid #a8987a;
  color: #4a3a20;
}
.black {
  background: radial-gradient(circle at 35% 30%, #5b5b5b, #151515);
  border: 2px solid #000;
  color: #f2e6cf;
}

.bar {
  display: flex;
  align-items: center;
  justify-content: center;
  background: #3d2715;
}
.half.top .bar {
  align-items: flex-start;
}
.half.bottom .bar {
  align-items: flex-end;
}
.half.bottom .bar .stack {
  flex-direction: column-reverse;
}

.tray {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  border-radius: 6px;
  background: #3d2715;
  font-size: 0.75rem;
}
.tray-count {
  font-size: 1.3rem;
  font-weight: 800;
}
.tray-label {
  color: #c9b49a;
}

/* 操作できるところ */
.movable {
  cursor: pointer;
}
/* 盤の端から積むので、DOM の最後の駒が一番上（動かす駒） */
.movable .stack .checker:last-child {
  box-shadow: 0 0 0 2px #f2b544;
}
.selected .stack .checker:last-child {
  box-shadow: 0 0 0 3px #fff176 !important;
}
.target {
  cursor: pointer;
}
.target::after {
  content: "";
  position: absolute;
  inset: 0;
  background: rgba(120, 220, 120, 0.35);
  border-radius: 4px;
  pointer-events: none;
}
.tray.target {
  position: relative;
  outline: 2px solid #78dc78;
}
.is-hint {
  outline: 3px solid #4fc3f7;
  outline-offset: -3px;
  border-radius: 4px;
}

.dice-area {
  position: absolute;
  left: 68%;
  top: 50%;
  transform: translate(-50%, -50%);
  z-index: 2;
  display: flex;
  align-items: center;
  /* 狭い盤面ではダイスとボタンを折り返して盤の中に収める */
  flex-wrap: wrap;
  justify-content: center;
  width: max-content;
  max-width: 56%;
  gap: 8px;
  pointer-events: none;
}
.die {
  width: clamp(24px, 5vw, 38px);
  aspect-ratio: 1;
  border-radius: 6px;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  grid-template-rows: repeat(3, 1fr);
  padding: 3px;
  box-sizing: border-box;
  box-shadow: 0 3px 6px rgba(0, 0, 0, 0.4);
  transition: opacity 0.2s;
}
.die.used {
  opacity: 0.35;
}
.dot {
  width: 70%;
  aspect-ratio: 1;
  border-radius: 50%;
  place-self: center;
  background: currentColor;
}
.d1 {
  grid-area: 1 / 1;
}
.d3 {
  grid-area: 1 / 3;
}
.d4 {
  grid-area: 2 / 1;
}
.d5 {
  grid-area: 2 / 2;
}
.d6 {
  grid-area: 2 / 3;
}
.d7 {
  grid-area: 3 / 1;
}
.d9 {
  grid-area: 3 / 3;
}
.roll-btn {
  pointer-events: auto;
  white-space: nowrap;
  padding: 8px 18px;
  border-radius: 999px;
  border: none;
  background: #f2b544;
  color: #2b1d14;
  font-weight: 800;
  cursor: pointer;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.4);
}
.roll-btn:hover {
  background: #ffc960;
}
.cube-btn {
  background: #e8e0cf;
}
.drop-btn {
  background: #c9b49a;
}

/* 右の列（ベアオフの置き場）と同じ幅の枠の中に置く */
.cube-slot {
  position: absolute;
  right: 10px;
  width: calc((100% - 20px) * 0.09);
  display: flex;
  justify-content: center;
  z-index: 2;
  pointer-events: none;
}
.cube-slot.center {
  top: 50%;
  transform: translateY(-50%);
}
.cube-slot.top {
  top: 14px;
}
.cube-slot.bottom {
  bottom: 14px;
}
.cube {
  width: clamp(24px, 4vw, 40px);
  aspect-ratio: 1;
  display: flex;
  justify-content: center;
  align-items: center;
  border-radius: 6px;
  background: #f7f1e3;
  color: #2b1d14;
  font-weight: 900;
  font-size: 0.9rem;
  box-shadow: 0 3px 8px rgba(0, 0, 0, 0.5);
}

@media (max-width: 600px) {
  .dice-area {
    gap: 4px;
  }
  .roll-btn {
    padding: 6px 10px;
    font-size: 0.8rem;
  }
}
</style>
