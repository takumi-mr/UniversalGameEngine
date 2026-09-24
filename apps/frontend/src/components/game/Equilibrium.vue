<template>
  <div class="eq-view">
    <!-- 進行状況 -->
    <header class="eq-header">
      <div class="turn">{{ t("ui.turn", { turn: state.turnCount, max: MAX_TURNS }) }}</div>
      <div class="phase" :class="state.phase.toLowerCase()">
        {{ t(`ui.phase_${state.phase}`) }}
      </div>
      <div v-if="isPlaying && actingNames" class="acting">
        {{ t("ui.acting", { names: actingNames }) }}
      </div>
      <div v-if="!isPlayer" class="spectating">👀 {{ t("ui.spectating") }}</div>
    </header>

    <!-- 終局 -->
    <div v-if="isFinished" class="result-banner" data-test="result">
      <div class="result-title">
        {{
          winnerIds.length > 0
            ? t("ui.winner", { names: winnerIds.map(displayName).join(", ") })
            : t("ui.draw")
        }}
      </div>
      <div v-if="state.message" class="result-message">{{ state.message }}</div>
    </div>

    <div class="eq-layout">
      <div class="eq-main">
        <!-- 相手プレイヤー -->
        <section class="opponents">
          <div
            v-for="p in opponents"
            :key="p.id"
            class="player-panel"
            :class="[`status-${p.status}`, { targetable: isTargetable(p.id) }]"
            data-test="opponent"
          >
            <div class="panel-head">
              <span class="player-name">{{ p.id }}</span>
              <span class="status-chip">{{ t(`ui.status_${p.status}`) }}</span>
            </div>
            <div class="hp-row">
              <span class="stat-label">❤️ {{ t("ui.hp") }}</span>
              <div class="hp-bar">
                <div class="hp-fill" :style="{ width: `${hpRatio(p.data.hp)}%` }" />
              </div>
              <span class="stat-value">{{ Math.max(0, p.data.hp) }}</span>
            </div>
            <div class="stat-row">
              <span
                >👻 {{ t("ui.sp") }} <b>{{ p.data.soulPoints }}</b></span
              >
              <span>🂠 {{ t("ui.hand_count", { n: p.handCount }) }}</span>
            </div>
            <div v-if="p.data.fakeReveal" class="info-line exposed">
              <span class="info-label">{{ t("ui.exposed") }}</span>
              <span class="mini-card" :class="`type-${p.data.fakeReveal.type.toLowerCase()}`">
                {{ TYPE_ICON[p.data.fakeReveal.type] }} {{ cardName(p.data.fakeReveal.name) }}
              </span>
            </div>
            <div v-if="p.peekedGoal" class="info-line">
              <span class="info-label">{{ t("ui.peeked_goal") }}</span>
              <span class="mini-card type-goal">🎯 {{ cardName(p.peekedGoal.name) }}</span>
            </div>
            <div class="board-row">
              <span
                v-for="(c, i) in p.data.board"
                :key="`${c.id}-${i}`"
                class="board-chip"
                :class="`type-${c.type.toLowerCase()}`"
                :title="cardDesc(c)"
              >
                {{ TYPE_ICON[c.type] }}
              </span>
              <span v-if="p.data.board.length === 0" class="muted">{{ t("ui.board_empty") }}</span>
            </div>
            <button
              v-if="isTargetable(p.id)"
              class="btn btn-target"
              data-test="target"
              @click="playWithTarget(p.id)"
            >
              {{ t("ui.target_this") }}
            </button>
          </div>
        </section>

        <!-- 中央: オークション / 直前のカード -->
        <section v-if="isPlaying" class="stage">
          <template v-if="state.phase === 'AUCTION'">
            <div class="stage-title">
              {{ t("ui.auction_title", { n: state.auctionPool.length }) }}
            </div>
            <div class="pool">
              <CardFace v-for="c in state.auctionPool" :key="c.id" :card="c" />
              <div v-if="state.auctionPool.length === 0" class="muted">
                {{ t("ui.auction_empty") }}
              </div>
            </div>
            <p class="hint">{{ t("ui.auction_hint") }}</p>

            <div v-if="canBid || canPassAuction" class="bid-panel" data-test="bid-panel">
              <div class="stepper">
                <button class="btn btn-step" :disabled="bidAmount <= 1" @click="bidAmount--">
                  −
                </button>
                <input
                  v-model.number="bidAmount"
                  type="range"
                  min="1"
                  :max="Math.max(1, mySp)"
                  :disabled="!canBid"
                  class="slider"
                />
                <button class="btn btn-step" :disabled="bidAmount >= mySp" @click="bidAmount++">
                  +
                </button>
              </div>
              <div class="bid-buttons">
                <button
                  class="btn btn-primary"
                  :disabled="!canBid"
                  data-test="bid"
                  @click="submitBid"
                >
                  {{ t("ui.bid_place", { n: bidAmount }) }}
                </button>
                <button class="btn btn-ghost" data-test="pass" @click="passAuction">
                  {{ t("ui.bid_pass") }}
                </button>
              </div>
              <!-- ブラフは手番中ならオークション中にも使える -->
              <button
                class="btn btn-ghost btn-small bluff-inline"
                :disabled="!canBluff"
                data-test="bluff"
                @click="bluffOpen = true"
              >
                {{ t("ui.bluff") }}
              </button>
            </div>
            <div v-else-if="myBid !== undefined" class="stage-note">
              {{ t("ui.bid_done", { n: myBid }) }}
            </div>
            <div v-else-if="iPassed" class="stage-note">{{ t("ui.bid_passed") }}</div>
            <div v-else-if="isPlayer && myAlive" class="stage-note">{{ t("ui.bid_waiting") }}</div>
          </template>

          <template v-else>
            <div class="stage-title">{{ t("ui.last_played") }}</div>
            <div class="pool">
              <CardFace v-if="state.lastPlayedCard" :card="state.lastPlayedCard" />
              <div v-else class="muted">—</div>
            </div>
            <div v-if="!isMyTurn && actingNames" class="stage-note">
              {{ t("ui.main_waiting", { name: actingNames }) }}
            </div>
          </template>
        </section>

        <!-- 自分 -->
        <section v-if="myData" class="me-panel" :class="{ dead: !myAlive }">
          <div class="me-stats">
            <div class="player-name">
              {{ myId }} <span class="you-tag">{{ t("ui.you") }}</span>
            </div>
            <div class="hp-row">
              <span class="stat-label">❤️ {{ t("ui.hp") }}</span>
              <div class="hp-bar">
                <div class="hp-fill" :style="{ width: `${hpRatio(myData.hp)}%` }" />
              </div>
              <span class="stat-value">{{ Math.max(0, myData.hp) }}</span>
            </div>
            <div class="stat-row">
              <span
                >👻 {{ t("ui.sp") }} <b>{{ myData.soulPoints }}</b></span
              >
            </div>
            <div v-if="myData.fakeReveal" class="info-line exposed">
              {{ t("ui.my_bluff", { card: cardName(myData.fakeReveal.name) }) }}
            </div>
          </div>
          <div class="goal-box">
            <div class="info-label">{{ t("ui.my_goal") }}</div>
            <template v-if="myGoal">
              <div class="goal-name">🎯 {{ cardName(myGoal.name) }}</div>
              <div class="goal-desc">{{ cardDesc(myGoal) }}</div>
              <div v-if="goalProgress" class="goal-progress">
                <div class="progress-bar">
                  <div class="progress-fill" :style="{ width: `${goalProgress.ratio * 100}%` }" />
                </div>
                <span>{{ goalProgress.label }}</span>
              </div>
            </template>
            <div v-else class="muted">{{ t("ui.goal_none") }}</div>
          </div>
          <div class="my-board">
            <div class="info-label">{{ t("ui.board") }}</div>
            <div class="board-row">
              <span
                v-for="(c, i) in myData.board"
                :key="`${c.id}-${i}`"
                class="board-chip wide"
                :class="`type-${c.type.toLowerCase()}`"
                :title="cardDesc(c)"
              >
                {{ TYPE_ICON[c.type] }} {{ cardName(c.name) }}
              </span>
              <span v-if="myData.board.length === 0" class="muted">{{ t("ui.board_empty") }}</span>
            </div>
          </div>
        </section>

        <!-- 手札 -->
        <section v-if="myData" class="hand-section">
          <div class="section-title">{{ t("ui.my_hand") }}</div>
          <div v-if="pendingCard" class="target-banner">
            {{ t("ui.choose_target", { card: cardName(pendingCard.name) }) }}
            <button class="btn btn-ghost btn-small" @click="pendingCard = null">
              {{ t("ui.cancel") }}
            </button>
          </div>
          <div class="hand">
            <CardFace
              v-for="c in myHand"
              :key="c.id"
              :card="c"
              :selected="pendingCard?.id === c.id"
              :dimmed="!isMyTurn || state.phase !== 'MAIN'"
              data-test="hand-card"
            >
              <button
                v-if="c.type === 'GOAL'"
                class="btn btn-goal btn-small"
                :disabled="!canAlterGoal(c)"
                data-test="set-goal"
                @click="alterGoal(c)"
              >
                {{ t("ui.set_goal") }}
              </button>
              <button
                v-else
                class="btn btn-primary btn-small"
                :disabled="!canPlay(c)"
                data-test="play"
                @click="startPlay(c)"
              >
                {{ needsTarget(c) ? t("ui.needs_target") : t("ui.play") }}
              </button>
            </CardFace>
            <div v-if="myHand.length === 0" class="muted">{{ t("ui.hand_empty") }}</div>
          </div>
        </section>

        <!-- 操作 -->
        <footer v-if="isMyTurn && state.phase === 'MAIN'" class="action-bar">
          <button
            class="btn btn-ghost"
            :disabled="!canBluff"
            data-test="bluff"
            @click="bluffOpen = true"
          >
            {{ t("ui.bluff") }}
          </button>
          <button
            class="btn btn-danger-soft"
            :disabled="!canSacrifice"
            data-test="sacrifice"
            @click="send({ type: 'SACRIFICE' })"
          >
            {{ t("ui.sacrifice") }}
          </button>
          <button
            class="btn btn-end"
            :disabled="!canEndTurn"
            data-test="end-turn"
            @click="send({ type: 'END_TURN' })"
          >
            {{ t("ui.end_turn") }}
          </button>
        </footer>
      </div>

      <!-- ログ -->
      <aside class="log-panel">
        <div class="section-title">{{ t("ui.log_title") }}</div>
        <ol v-if="logLines.length > 0" class="log">
          <li v-for="(line, i) in logLines" :key="i" :class="line.kind.toLowerCase()">
            <span class="log-turn">T{{ line.turn }}</span>
            <span>{{ line.text }}</span>
          </li>
        </ol>
        <div v-else class="muted">{{ t("ui.log_empty") }}</div>
      </aside>
    </div>

    <!-- ブラフの選択 -->
    <div v-if="bluffOpen" class="modal-backdrop" @click.self="bluffOpen = false">
      <div class="modal">
        <div class="modal-title">{{ t("ui.bluff_title") }}</div>
        <p class="hint">{{ t("ui.bluff_hint") }}</p>
        <div class="bluff-grid">
          <button
            v-for="tpl in CARD_CATALOG"
            :key="tpl.name"
            class="bluff-option"
            :class="`type-${tpl.type.toLowerCase()}`"
            @click="bluff(tpl)"
          >
            {{ TYPE_ICON[tpl.type] }} {{ cardName(tpl.name) }}
          </button>
        </div>
        <button class="btn btn-ghost" @click="bluffOpen = false">{{ t("ui.cancel") }}</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, defineComponent, h, ref, watch, type PropType } from "vue";
import { useI18n } from "vue-i18n";
import {
  CARD_CATALOG,
  EquilibriumRuleset,
  INITIAL_HP,
  MAX_TURNS,
  cardNeedsTarget,
  type Card,
  type CardTemplate,
  type CardType,
  type EquilibriumAction,
  type EquilibriumState,
  type PlayerState,
} from "@engine/shared/rules/EquilibriumRuleset";
import { useGameSession } from "@/composables/useGameSession";
import { revealed } from "@/utils/revealed";

const props = defineProps<{
  state: EquilibriumState;
  myPlayerId?: string;
}>();

const emit = defineEmits<{ (e: "action", action: EquilibriumAction): void }>();

const { t: $t, te } = useI18n();
const t = (key: string, params?: Record<string, unknown>) =>
  $t(`games.equilibrium.${key}`, params ?? {});

const { isPlayer, isPlaying, isMyTurn, can, send } = useGameSession(
  props,
  emit,
  EquilibriumRuleset,
);

const TYPE_ICON: Record<CardType, string> = {
  ATTACK: "⚔️",
  DEFENSE: "🛡️",
  TRICK: "🃏",
  GOAL: "🎯",
  SYPHON: "🌀",
};

const cardName = (name: string) =>
  te(`games.equilibrium.cards.${name}.name`) ? t(`cards.${name}.name`) : name.replace(/_/g, " ");
const cardDesc = (card: Pick<Card, "name" | "value">) =>
  te(`games.equilibrium.cards.${card.name}.desc`)
    ? t(`cards.${card.name}.desc`, { value: card.value })
    : "";
const displayName = (id: string) => (id === myId.value ? `${id} (${t("ui.you")})` : id);

// --- カード表示（プール・直前のカード・手札で共通） ---
const CardFace = defineComponent({
  props: {
    card: { type: Object as PropType<Card>, required: true },
    selected: Boolean,
    dimmed: Boolean,
  },
  setup(cardProps, { slots }) {
    return () =>
      h(
        "div",
        {
          class: [
            "card-face",
            `type-${cardProps.card.type.toLowerCase()}`,
            { selected: cardProps.selected, dimmed: cardProps.dimmed },
          ],
        },
        [
          h("div", { class: "card-top" }, [
            h("span", { class: "card-type" }, [
              `${TYPE_ICON[cardProps.card.type]} ${t(`types.${cardProps.card.type}`)}`,
            ]),
            cardProps.card.cost > 0
              ? h("span", { class: "card-cost" }, [`👻 ${cardProps.card.cost}`])
              : null,
          ]),
          h("div", { class: "card-name" }, [cardName(cardProps.card.name)]),
          h("div", { class: "card-desc" }, [cardDesc(cardProps.card)]),
          slots.default ? h("div", { class: "card-actions" }, slots.default()) : null,
        ],
      );
  },
});

// --- 自分と相手 ---
const myId = computed(() => props.myPlayerId ?? "");
const myData = computed<PlayerState | undefined>(() => props.state.playerData[myId.value]);
const myAlive = computed(() => (myData.value?.hp ?? 0) > 0);
const mySp = computed(() => myData.value?.soulPoints ?? 0);
// サーバーから届く手札・目標・入札は本人の分だけ中身が見える（getMaskedState 済み）
const myHand = computed(() => (myData.value ? (revealed(myData.value.hand) ?? []) : []));
const myGoal = computed(() => (myData.value ? revealed(myData.value.hiddenGoal) : null) ?? null);
const myBid = computed(() => {
  const bid = revealed(props.state.currentBids[myId.value]) as unknown;
  return typeof bid === "number" ? bid : undefined;
});
const iPassed = computed(() => props.state.passedPlayers.includes(myId.value));

const isFinished = computed(() => props.state.status === "FINISHED");
const winnerIds = computed(() => props.state.winnerIds ?? []);
const aliveIds = computed(() =>
  Object.keys(props.state.playerData).filter((id) => props.state.playerData[id].hp > 0),
);
const actingNames = computed(() => (props.state.activePlayers ?? []).join(", "));

type PlayerStatus = "dead" | "bid" | "passed" | "thinking" | "acting" | "done" | "waiting";

const statusOf = (id: string): PlayerStatus => {
  const s = props.state;
  if (s.playerData[id].hp <= 0) return "dead";
  if (s.phase === "AUCTION") {
    if (s.currentBids[id] !== undefined) return "bid";
    if (s.passedPlayers.includes(id)) return "passed";
    return "thinking";
  }
  if (s.activePlayers?.includes(id)) return "acting";
  if (s.passedPlayers.includes(id)) return "done";
  return "waiting";
};

const opponents = computed(() =>
  Object.entries(props.state.playerData)
    .filter(([id]) => id !== myId.value)
    .map(([id, data]) => ({
      id,
      data,
      status: statusOf(id),
      handCount: revealed(data.hand)?.length ?? 0,
      // Peep で覗いた目標だけが中身つきで届く（それ以外は null）
      peekedGoal: revealed(data.hiddenGoal) ?? null,
    })),
);

const hpRatio = (hp: number) => Math.max(0, Math.min(100, (hp / INITIAL_HP) * 100));

// --- 目標の進み具合（公開情報と自分の状態から） ---
const goalProgress = computed(() => {
  const goal = myGoal.value;
  const me = myData.value;
  if (!goal || !me) return null;
  const make = (n: number, max: number) => ({
    ratio: max > 0 ? Math.min(1, n / max) : 0,
    label: t(`ui.goal_progress_${goal.name}`, { n, max }),
  });
  switch (goal.name) {
    case "Annihilator": {
      const others = Object.keys(props.state.playerData).length - 1;
      const left = aliveIds.value.filter((id) => id !== myId.value).length;
      return {
        ...make(others - left, others),
        label: t("ui.goal_progress_Annihilator", { n: left }),
      };
    }
    case "Collector":
      return make(me.board.length, goal.value);
    case "Pacifist":
      return make(props.state.turnCount, goal.value);
    case "Soul_Hoarder":
      return make(me.soulPoints, goal.value);
    case "Sudden_Death":
      return make(me.kills, goal.value);
    default:
      return null;
  }
});

// --- 合法手（ルールセットの getLegalActions から） ---
const canBid = computed(() => can((a) => a.type === "BID"));
const canPassAuction = computed(() => can((a) => a.type === "PASS_AUCTION"));
const canSacrifice = computed(() => can((a) => a.type === "SACRIFICE"));
const canEndTurn = computed(() => can((a) => a.type === "END_TURN"));
// ブラフは手番中ならいつでも（合法手には列挙されない。騙れるカードが無数にあるため）
const canBluff = computed(() => isMyTurn.value && mySp.value >= 1);
const canPlay = (card: Card) => can((a) => a.type === "PLAY_CARD" && a.cardId === card.id);
const canAlterGoal = (card: Card) =>
  can((a) => a.type === "ALTER_GOAL" && a.newGoalCardId === card.id);
const needsTarget = (card: Card) => cardNeedsTarget(card, props.state.lastPlayedCard);

// --- 入札 ---
const bidAmount = ref(1);
watch(mySp, (sp) => {
  bidAmount.value = Math.min(Math.max(1, bidAmount.value), Math.max(1, sp));
});
const submitBid = () => {
  if (!can((a) => a.type === "BID" && a.amount === bidAmount.value)) return;
  send({ type: "BID", amount: bidAmount.value });
};
const passAuction = () => {
  if (!canPassAuction.value) return;
  send({ type: "PASS_AUCTION" });
};

// --- カードの使用（対象を取るカードは相手パネルで対象を選ぶ） ---
const pendingCard = ref<Card | null>(null);
const startPlay = (card: Card) => {
  if (!canPlay(card)) return;
  if (needsTarget(card)) {
    pendingCard.value = pendingCard.value?.id === card.id ? null : card;
    return;
  }
  send({ type: "PLAY_CARD", cardId: card.id });
};
const isTargetable = (targetId: string) =>
  !!pendingCard.value &&
  can(
    (a) => a.type === "PLAY_CARD" && a.cardId === pendingCard.value!.id && a.targetId === targetId,
  );
const playWithTarget = (targetId: string) => {
  const card = pendingCard.value;
  if (!card || !isTargetable(targetId)) return;
  send({ type: "PLAY_CARD", cardId: card.id, targetId });
  pendingCard.value = null;
};
const alterGoal = (card: Card) => {
  if (!canAlterGoal(card)) return;
  send({ type: "ALTER_GOAL", newGoalCardId: card.id });
};

// --- ブラフ ---
const bluffOpen = ref(false);
const bluff = (tpl: CardTemplate) => {
  bluffOpen.value = false;
  if (!canBluff.value) return;
  send({ type: "BLUFF_REVEAL", fakeCard: { ...tpl, id: "bluff" } });
};

// 手番が移ったら選択中の操作を閉じる
watch(isMyTurn, (mine) => {
  if (!mine) {
    pendingCard.value = null;
    bluffOpen.value = false;
  }
});
watch(
  () => props.state.version,
  () => {
    if (pendingCard.value && !canPlay(pendingCard.value)) pendingCard.value = null;
  },
);

// --- ログ（新しいものを上に） ---
const logLines = computed(() =>
  [...(props.state.log ?? [])].reverse().map((e) => {
    const player = e.playerId ? displayName(e.playerId) : "";
    let text: string;
    switch (e.kind) {
      case "ROUND_START":
        text = t("log.ROUND_START", { turn: e.turn });
        break;
      case "AUCTION_WON":
        text = t("log.AUCTION_WON", { player, amount: e.amount, cards: e.cards });
        break;
      case "PLAY": {
        const card = cardName(e.card ?? "");
        text = e.targetId
          ? t("log.PLAY_TARGET", { player, card, target: displayName(e.targetId) })
          : t("log.PLAY", { player, card });
        if (e.echoOf) text += t("log.ECHO", { card: cardName(e.echoOf) });
        break;
      }
      case "DEFEATED":
        text = e.targetId
          ? t("log.DEFEATED_BY", { player, by: displayName(e.targetId) })
          : t("log.DEFEATED", { player });
        break;
      default:
        text = t(`log.${e.kind}`, { player });
    }
    return { kind: e.kind, turn: e.turn, text };
  }),
);
</script>

<style scoped>
.eq-view {
  --bg: #0f0a1f;
  --panel: rgba(255, 255, 255, 0.05);
  --panel-border: rgba(255, 255, 255, 0.1);
  --muted: #94a3b8;
  --accent: #a78bfa;
  --hp: #f87171;
  --sp: #c4b5fd;

  position: relative;
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  height: 100%;
  overflow-y: auto;
  padding: 18px;
  box-sizing: border-box;
  color: #e2e8f0;
  background:
    radial-gradient(ellipse at top, rgba(139, 92, 246, 0.22), transparent 60%),
    linear-gradient(180deg, #140d2b 0%, var(--bg) 100%);
}

/* --- ヘッダー --- */
.eq-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.turn {
  font-weight: 800;
  font-size: 1.05rem;
  font-variant-numeric: tabular-nums;
}
.phase {
  padding: 3px 12px;
  border-radius: 999px;
  font-weight: 700;
  font-size: 0.85rem;
}
.phase.auction {
  background: rgba(251, 191, 36, 0.18);
  color: #fde68a;
}
.phase.main {
  background: rgba(167, 139, 250, 0.2);
  color: #ddd6fe;
}
.acting,
.spectating {
  color: var(--muted);
  font-size: 0.9rem;
}

/* --- 終局 --- */
.result-banner {
  padding: 14px 18px;
  border-radius: 14px;
  background: rgba(251, 191, 36, 0.12);
  border: 1px solid rgba(251, 191, 36, 0.45);
}
.result-title {
  font-size: 1.2rem;
  font-weight: 800;
  color: #fde68a;
}
.result-message {
  margin-top: 4px;
  font-size: 0.85rem;
  color: var(--muted);
}

/* --- レイアウト --- */
.eq-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 260px;
  gap: 14px;
  align-items: start;
}
.eq-main {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}
@media (max-width: 900px) {
  .eq-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}

.section-title,
.info-label,
.stage-title {
  font-size: 0.72rem;
  letter-spacing: 0.08em;
  color: var(--muted);
}
.muted {
  color: var(--muted);
  font-size: 0.82rem;
}
.hint {
  margin: 0;
  font-size: 0.78rem;
  color: var(--muted);
}

/* --- プレイヤー --- */
.opponents {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 10px;
}
.player-panel,
.me-panel,
.stage,
.log-panel,
.hand-section {
  background: var(--panel);
  border: 1px solid var(--panel-border);
  border-radius: 14px;
  padding: 12px;
}
.player-panel {
  display: flex;
  flex-direction: column;
  gap: 7px;
  transition:
    border-color 0.2s,
    box-shadow 0.2s;
}
.player-panel.status-acting,
.player-panel.status-thinking {
  border-color: rgba(167, 139, 250, 0.6);
}
.player-panel.status-dead {
  opacity: 0.45;
  filter: grayscale(0.8);
}
.player-panel.targetable {
  border-color: #f87171;
  box-shadow: 0 0 14px rgba(248, 113, 113, 0.35);
}
.panel-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
}
.player-name {
  font-weight: 800;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.you-tag {
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 6px;
  background: #7c3aed;
  font-size: 0.68rem;
  vertical-align: middle;
}
.status-chip {
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 0.7rem;
  background: rgba(255, 255, 255, 0.08);
  white-space: nowrap;
}
.status-bid .status-chip,
.status-done .status-chip {
  background: rgba(52, 211, 153, 0.18);
  color: #a7f3d0;
}
.status-thinking .status-chip,
.status-acting .status-chip {
  background: rgba(167, 139, 250, 0.25);
  color: #ddd6fe;
}
.status-dead .status-chip {
  background: rgba(248, 113, 113, 0.2);
  color: #fecaca;
}
.hp-row {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 8px;
}
.stat-label {
  font-size: 0.75rem;
  color: var(--muted);
}
.stat-value {
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.hp-bar,
.progress-bar {
  height: 8px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.1);
  overflow: hidden;
}
.hp-fill {
  height: 100%;
  background: linear-gradient(90deg, #ef4444, #f87171);
  transition: width 0.3s;
}
.progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #8b5cf6, #c4b5fd);
  transition: width 0.3s;
}
.stat-row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.85rem;
}
.stat-row b {
  color: var(--sp);
}
.info-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 0.8rem;
}
.info-line.exposed {
  color: #fde68a;
}
.mini-card {
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 0.78rem;
  font-weight: 700;
  border: 1px solid currentColor;
}
.board-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.board-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: 6px;
  font-size: 0.78rem;
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid currentColor;
}

/* カード種別の色 */
.type-attack {
  color: #fca5a5;
}
.type-defense {
  color: #93c5fd;
}
.type-trick {
  color: #d8b4fe;
}
.type-goal {
  color: #fcd34d;
}
.type-syphon {
  color: #5eead4;
}

/* --- ステージ --- */
.stage {
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  text-align: center;
  border-color: rgba(167, 139, 250, 0.35);
}
.pool {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
}
.stage-note {
  font-weight: 700;
}
.bid-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  max-width: 420px;
}
.stepper {
  display: flex;
  align-items: center;
  gap: 10px;
}
.slider {
  flex: 1;
  accent-color: #8b5cf6;
}
.bid-buttons {
  display: grid;
  grid-template-columns: 2fr 1fr;
  gap: 8px;
}
.bluff-inline {
  align-self: center;
}

/* --- カード --- */
:deep(.card-face) {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 150px;
  min-height: 150px;
  padding: 10px;
  border-radius: 12px;
  background: linear-gradient(160deg, #241a45, #150f2c);
  border: 1.5px solid currentColor;
  box-shadow: 0 6px 14px rgba(0, 0, 0, 0.35);
  text-align: left;
  transition:
    transform 0.15s,
    box-shadow 0.15s;
}
:deep(.card-face.selected) {
  transform: translateY(-6px);
  box-shadow: 0 0 0 2px #f87171;
}
:deep(.card-face.dimmed) {
  opacity: 0.7;
}
:deep(.card-top) {
  display: flex;
  justify-content: space-between;
  font-size: 0.72rem;
}
:deep(.card-cost) {
  color: var(--sp);
  font-weight: 700;
}
:deep(.card-name) {
  font-weight: 800;
  font-size: 0.95rem;
  color: #f8fafc;
}
:deep(.card-desc) {
  font-size: 0.74rem;
  color: #cbd5e1;
  flex: 1;
}
:deep(.card-actions) {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

/* --- 自分 --- */
.me-panel {
  display: grid;
  grid-template-columns: minmax(180px, 1fr) minmax(200px, 1.2fr) minmax(180px, 1.5fr);
  gap: 14px;
  border-color: rgba(167, 139, 250, 0.5);
}
.me-panel.dead {
  opacity: 0.5;
}
@media (max-width: 720px) {
  .me-panel {
    grid-template-columns: minmax(0, 1fr);
  }
}
.me-stats {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.goal-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.goal-name {
  font-weight: 800;
  color: #fcd34d;
}
.goal-desc {
  font-size: 0.8rem;
}
.goal-progress {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.75rem;
  color: var(--muted);
}
.my-board {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* --- 手札 --- */
.hand-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.hand {
  display: flex;
  gap: 10px;
  overflow-x: auto;
  padding: 8px 2px 4px;
}
.hand :deep(.card-face) {
  flex-shrink: 0;
}
.target-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 12px;
  border-radius: 10px;
  background: rgba(248, 113, 113, 0.12);
  border: 1px dashed #f87171;
  color: #fecaca;
  font-weight: 700;
  font-size: 0.85rem;
}

/* --- 操作 --- */
.action-bar {
  position: sticky;
  bottom: 0;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px;
  border-radius: 14px;
  background: rgba(15, 10, 31, 0.92);
  border: 1px solid var(--panel-border);
  backdrop-filter: blur(6px);
}

.btn {
  border: none;
  border-radius: 8px;
  padding: 8px 14px;
  font-weight: 700;
  cursor: pointer;
  color: white;
  transition:
    background 0.15s,
    opacity 0.15s;
}
.btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.btn-small {
  padding: 5px 10px;
  font-size: 0.78rem;
}
.btn-primary {
  background: #7c3aed;
}
.btn-primary:hover:not(:disabled) {
  background: #6d28d9;
}
.btn-ghost {
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid var(--panel-border);
}
.btn-ghost:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.15);
}
.btn-goal {
  background: #b45309;
}
.btn-target {
  background: #dc2626;
}
.btn-danger-soft {
  background: rgba(159, 18, 57, 0.8);
}
.btn-end {
  background: #2563eb;
}
.btn-step {
  width: 36px;
  background: rgba(255, 255, 255, 0.1);
}

/* --- ログ --- */
.log-panel {
  position: sticky;
  top: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 70vh;
  overflow-y: auto;
}
.log {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.8rem;
}
.log li {
  display: flex;
  gap: 8px;
  line-height: 1.35;
}
.log-turn {
  flex-shrink: 0;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.log li.defeated {
  color: #fca5a5;
  font-weight: 700;
}
.log li.auction_won {
  color: #fde68a;
}

/* --- ブラフのモーダル --- */
.modal-backdrop {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.6);
  z-index: 20;
}
.modal {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: 520px;
  padding: 18px;
  border-radius: 16px;
  background: #1a1333;
  border: 1px solid rgba(167, 139, 250, 0.5);
}
.modal-title {
  font-weight: 800;
}
.bluff-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 6px;
}
.bluff-option {
  padding: 8px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid currentColor;
  cursor: pointer;
  font-weight: 700;
  font-size: 0.8rem;
}
.bluff-option:hover {
  background: rgba(255, 255, 255, 0.12);
}
</style>
