<!--
  盤面コンポーネント。ホスト（対局画面・リプレイ画面）が GameBoardProps を渡し、`action` イベントを受け取る。
  石を選ぶ → 行き先（滑って止まるマス）を光らせる → 動かす、は SDK の useSelectAndMove が合法手（MOVE の from / to）から扱う。
  ステージの一覧と星は state.cleared から出す（部屋の中で続けて遊ぶ間の記録）。
-->
<template>
  <div class="slide-board">
    <template v-if="stage">
      <p class="slide-status">
        <template v-if="state.solved"
          >{{ t("games.slide_template.board.solved") }}
          {{ "★".repeat(state.cleared[stage.id] ?? 0) }}</template
        >
        <template v-else>{{
          t("games.slide_template.board.moves", { moves: state.moves, par: stage.par })
        }}</template>
      </p>

      <div
        class="slide-grid"
        :style="{
          gridTemplateColumns: `repeat(${stage.width}, 1fr)`,
          maxWidth: `${stage.width * 3.25}rem`,
        }"
      >
        <button
          v-for="(wall, index) in stage.walls"
          :key="index"
          type="button"
          class="slide-cell"
          :class="{
            'slide-wall': wall,
            'slide-selected': selected === index,
            'slide-target-cell': isTarget(index),
          }"
          :disabled="wall"
          @click="click(index)"
        >
          <span v-if="stage.targets.includes(index)" class="slide-goal">◎</span>
          <span v-if="state.stones.includes(index)" class="slide-stone" />
        </button>
      </div>

      <div v-if="isPlayer" class="slide-actions">
        <button
          type="button"
          :disabled="!can((a) => a.type === 'UNDO')"
          @click="send({ type: 'UNDO' })"
        >
          {{ t("games.slide_template.board.undo") }}
        </button>
        <button
          type="button"
          :disabled="!can((a) => a.type === 'RESET')"
          @click="send({ type: 'RESET' })"
        >
          {{ t("games.slide_template.board.reset") }}
        </button>
        <button
          v-if="state.solved && nextStage"
          type="button"
          class="slide-primary"
          @click="send({ type: 'SELECT', stageId: nextStage.id })"
        >
          {{ t("games.slide_template.board.next") }}
        </button>
      </div>
    </template>

    <!-- ステージの一覧（段ごと。やさしい順）。選べるかは合法手（SELECT）で決める -->
    <section v-if="isPlayer" class="slide-stages">
      <h3>{{ t("games.slide_template.board.stages") }}</h3>
      <div v-for="tier in tiers" :key="tier" class="slide-tier">
        <span class="slide-tier-name">{{ t(`games.slide_template.board.tiers.${tier}`) }}</span>
        <button
          v-for="(def, i) in stagesOf(tier)"
          :key="def.id"
          type="button"
          :class="{ 'slide-current': def.id === stage?.id }"
          :disabled="!can((a) => a.type === 'SELECT' && a.stageId === def.id)"
          @click="send({ type: 'SELECT', stageId: def.id })"
        >
          {{ i + 1 }}<small>{{ "★".repeat(state.cleared[def.id] ?? 0) }}</small>
        </button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import {
  useGameSession,
  useSelectAndMove,
  type GameBoardEmits,
  type GameBoardProps,
} from "@engine/sdk/vue";
import { SLIDE_STAGES } from "./puzzles/stages";
import { createSlideRuleset, type SlideAction, type SlideState } from "./rules";

const props = defineProps<GameBoardProps<SlideState>>();
const emit = defineEmits<GameBoardEmits<SlideAction>>();
const { t } = useI18n();

// 盤面でも同じステージ集からルールを作る（合法手の計算に使う）
const ruleset = createSlideRuleset(SLIDE_STAGES);
const { isPlayer, legalActions, can, send } = useGameSession(props, emit, ruleset);

type MoveAction = Extract<SlideAction, { type: "MOVE" }>;
const moves = computed(() => legalActions.value.filter((a): a is MoveAction => a.type === "MOVE"));
const { selected, isTarget, click } = useSelectAndMove(moves, send);

const state = computed(() => props.state);
const stage = computed(() => props.state.stage);

const tiers = [...new Set(SLIDE_STAGES.map((s) => s.tier))];
const stagesOf = (tier: string) => SLIDE_STAGES.filter((s) => s.tier === tier);
const nextStage = computed(() => {
  const at = SLIDE_STAGES.findIndex((s) => s.id === stage.value?.id);
  return SLIDE_STAGES[at + 1];
});
</script>

<style scoped>
.slide-board {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  padding: 1rem;
}
.slide-grid {
  display: grid;
  width: 100%;
  gap: 2px;
}
.slide-cell {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 1;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: #dbeafe;
  cursor: pointer;
}
.slide-cell.slide-wall {
  background: #475569;
  cursor: default;
}
.slide-cell.slide-selected {
  box-shadow: inset 0 0 0 3px #2563eb;
}
.slide-cell.slide-target-cell::after {
  content: "";
  position: absolute;
  width: 30%;
  height: 30%;
  border-radius: 50%;
  background: rgba(37, 99, 235, 0.6);
}
.slide-goal {
  position: absolute;
  color: #dc2626;
  font-size: 1.5rem;
}
.slide-stone {
  position: relative;
  width: 70%;
  height: 70%;
  border-radius: 30%;
  background: #94a3b8;
  border: 2px solid #334155;
}
.slide-actions,
.slide-tier {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
}
.slide-stages {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.slide-stages h3 {
  margin: 0;
  font-size: 1rem;
  text-align: center;
}
.slide-tier-name {
  min-width: 5rem;
}
.slide-actions button,
.slide-tier button {
  padding: 0.4rem 0.8rem;
  border-radius: 0.5rem;
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.slide-tier button.slide-current,
.slide-actions button.slide-primary {
  background: #2563eb;
  border-color: #2563eb;
  color: #fff;
}
button:disabled {
  opacity: 0.4;
  cursor: default;
}
.slide-tier small {
  margin-left: 0.25rem;
  color: #f59e0b;
}
</style>
