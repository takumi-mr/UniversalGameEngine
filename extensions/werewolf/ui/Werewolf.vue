<template>
  <div class="ww-board" :class="isNight ? 'night' : 'day'">
    <!-- 進行状況: 何日目・今のフェーズ・行動待ちの人数 -->
    <header class="hud">
      <div class="hud-phase">
        <span class="phase-icon">{{ phaseIcon }}</span>
        <div>
          <div class="phase-day">{{ t("ui.day", { n: state.day }) }}</div>
          <div class="phase-name" data-test="phase">{{ phaseName }}</div>
        </div>
      </div>
      <div class="hud-item">
        <span class="hud-label">{{ t("ui.alive") }}</span>
        <span class="hud-value"
          >{{ state.alivePlayers.length }} / {{ state.playerIds.length }}</span
        >
      </div>
      <div v-if="isPlaying" class="hud-item">
        <span class="hud-label">{{ t("ui.waiting") }}</span>
        <span class="hud-value">{{ waitingCount }}</span>
      </div>
    </header>

    <!-- 朝の知らせ・前日の処刑 -->
    <div v-if="announcement" class="announcement" data-test="announcement">
      {{ announcement }}
    </div>

    <!-- 終局: 勝った陣営と全員の役職 -->
    <section v-if="isFinished" class="results" data-test="results">
      <div class="results-title" :class="winningTeam">
        {{ winningTeam === "werewolf" ? t("ui.werewolf_win") : t("ui.village_win") }}
      </div>
    </section>

    <!-- 自分の役職と、自分にだけ見える情報 -->
    <section v-if="myRole" class="my-role" :class="`role-${myRole}`" data-test="my-role">
      <div class="my-role-head">
        <span class="role-icon">{{ ROLE_ICON[myRole] }}</span>
        <div>
          <div class="my-role-label">{{ t("ui.your_role") }}</div>
          <div class="my-role-name">{{ roleName(myRole) }}</div>
        </div>
        <span class="team-tag" :class="teamOf(myRole)">{{ t(`teams.${teamOf(myRole)}`) }}</span>
      </div>
      <p class="my-role-desc">{{ t(`role_desc.${myRole}`) }}</p>
      <ul v-if="privateNotes.length > 0" class="notes" data-test="notes">
        <li v-for="note in privateNotes" :key="note">{{ note }}</li>
      </ul>
      <div v-if="!amAlive && isPlaying" class="dead-note">{{ t("ui.you_are_dead") }}</div>
    </section>

    <!-- 村人一覧（相手を選ぶときはここを押す） -->
    <section class="players">
      <button
        v-for="p in playerCards"
        :key="p.id"
        type="button"
        class="player-card"
        :class="{
          me: p.isMe,
          dead: !p.alive,
          selectable: p.selectable,
          selected: p.id === selected,
          hinted: isHint((a) => a.target === p.id),
        }"
        :disabled="!p.selectable"
        :data-test="`player-${p.id}`"
        @click="select(p.id)"
      >
        <div class="player-head">
          <span class="player-name">{{ p.id }}</span>
          <span v-if="p.isMe" class="me-tag">{{ t("ui.you") }}</span>
          <span v-if="p.votesReceived > 0" class="votes-received">{{
            t("ui.votes_received", { n: p.votesReceived })
          }}</span>
        </div>
        <div class="player-tags">
          <span v-if="p.role" class="chip role" :class="`role-${p.role}`">
            {{ ROLE_ICON[p.role] }} {{ roleName(p.role) }}
          </span>
          <span v-if="p.divined" class="chip divined" :class="p.divined">
            {{ p.divined === "werewolf" ? t("ui.mark_black") : t("ui.mark_white") }}
          </span>
          <span v-if="!p.alive" class="chip dead">{{ deathText(p.death) }}</span>
          <template v-else-if="isPlaying">
            <span v-if="p.waiting" class="chip thinking">{{ t("ui.status_thinking") }}</span>
            <span v-else class="chip done">{{ t("ui.status_done") }}</span>
          </template>
          <span v-if="p.wolfPick" class="chip wolf-pick"
            >🐾 {{ t("ui.wolf_pick", { target: p.wolfPick }) }}</span
          >
        </div>
        <div v-if="p.votedFor !== undefined" class="vote-line">
          🗳 {{ p.votedFor === null ? t("ui.abstained") : `→ ${p.votedFor}` }}
        </div>
      </button>
    </section>

    <!-- 自分の操作 -->
    <footer v-if="isPlaying" class="dock">
      <div v-if="!isPlayer" class="dock-message">👀 {{ t("ui.spectating") }}</div>
      <div v-else-if="!amAlive" class="dock-message">👻 {{ t("ui.dead_watching") }}</div>
      <template v-else-if="isMyTurn">
        <!-- 相手を選ぶ手（夜の人狼・占い師・騎士、昼の投票） -->
        <template v-if="targetAction">
          <div class="dock-prompt">{{ t(`prompt.${promptKey}`) }}</div>
          <div class="dock-actions">
            <button
              type="button"
              class="primary-btn"
              :class="promptKey"
              :disabled="!selected"
              data-test="confirm"
              @click="confirm"
            >
              {{
                selected ? t(`confirm.${promptKey}`, { target: selected }) : t("ui.choose_player")
              }}
            </button>
            <button type="button" class="ghost-btn" data-test="pass" @click="pass">
              {{ phase === "DAY_VOTE" ? t("ui.abstain") : t("ui.do_nothing") }}
            </button>
          </div>
        </template>
        <!-- 夜に相手を選ばない役職（村人・霊媒師） -->
        <template v-else-if="phase === 'NIGHT_ACTION'">
          <div class="dock-prompt">{{ t("prompt.sleep") }}</div>
          <button
            type="button"
            class="primary-btn sleep"
            :class="{ hinted: isHint((a) => a.type === 'PASS') }"
            data-test="pass"
            @click="pass"
          >
            🌙 {{ t("ui.sleep") }}
          </button>
        </template>
        <!-- 議論 -->
        <template v-else-if="phase === 'DAY_DISCUSSION'">
          <div class="dock-prompt">{{ t("prompt.discuss") }}</div>
          <button
            type="button"
            class="primary-btn discuss"
            :class="{ hinted: isHint((a) => a.type === 'SKIP_DISCUSSION') }"
            data-test="skip"
            @click="skipDiscussion"
          >
            {{ t("ui.end_discussion") }}
          </button>
        </template>
      </template>
      <div v-else class="dock-message">
        {{ t("ui.waiting_others", { n: waitingCount }) }}
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import {
  WerewolfRuleset,
  getTeam,
  type DeadPlayer,
  type MediumResult,
  type SeerResult,
  type WerewolfAction,
  type WerewolfRole,
  type WerewolfState,
  type WerewolfTeam,
} from "@engine/ext-werewolf/rules/WerewolfRuleset";
import { useGameSession, revealed } from "@engine/sdk/vue";

const props = defineProps<{
  state: WerewolfState;
  myPlayerId?: string;
  // おすすめの手（ヘルプの図解・チュートリアル・ヒント）。相手のカードやボタンを光らせる
  hint?: WerewolfAction;
}>();

const emit = defineEmits<{ (e: "action", action: WerewolfAction): void }>();

const { t: $t } = useI18n();
const t = (key: string, params?: Record<string, unknown>) =>
  $t(`games.werewolf.${key}`, params ?? {});

const { isPlayer, isPlaying, isMyTurn, can, send, isHint } = useGameSession(
  props,
  emit,
  WerewolfRuleset,
);

const ROLE_ICON: Record<WerewolfRole, string> = {
  villager: "🧑‍🌾",
  werewolf: "🐺",
  seer: "🔮",
  guard: "🛡️",
  medium: "👻",
};
const ROLES = Object.keys(ROLE_ICON) as WerewolfRole[];
const isRole = (r: unknown): r is WerewolfRole => ROLES.includes(r as WerewolfRole);
const roleName = (role: WerewolfRole) => t(`roles.${role}`);
const teamOf = (role: WerewolfRole): WerewolfTeam => getTeam(role);

const me = computed(() => props.myPlayerId ?? "");
const phase = computed(() => props.state.phase);
const isFinished = computed(() => props.state.status === "FINISHED");
const isNight = computed(() => isPlaying.value && phase.value === "NIGHT_ACTION");
const amAlive = computed(() => props.state.alivePlayers.includes(me.value));

// 届く状態はマスク済み: 見えない役職は "unknown"、見えない記録は空
const roleOf = (id: string): WerewolfRole | undefined => {
  const r = revealed(props.state.roles[id]);
  return isRole(r) ? r : undefined;
};
const myRole = computed(() => (isPlayer.value ? roleOf(me.value) : undefined));

const phaseIcon = computed(() =>
  isFinished.value
    ? "🏁"
    : phase.value === "NIGHT_ACTION"
      ? "🌙"
      : phase.value === "DAY_DISCUSSION"
        ? "☀️"
        : "🗳️",
);
const phaseName = computed(() =>
  isFinished.value ? t("phase.FINISHED") : t(`phase.${phase.value}`),
);

const waitingCount = computed(() => props.state.activePlayers?.length ?? 0);

// 朝は前夜の結果、夜は前日の処刑を知らせる
const announcement = computed(() => {
  if (!isPlaying.value) return "";
  if (phase.value === "NIGHT_ACTION") {
    if (props.state.day <= 1) return t("ui.first_night");
    return props.state.lastExecutedPlayerId
      ? t("ui.executed", { target: props.state.lastExecutedPlayerId })
      : t("ui.no_execution");
  }
  const attacked = props.state.lastNightResult?.attackedPlayerId;
  if (props.state.lastNightResult === null) return "";
  return attacked ? t("ui.attacked", { target: attacked }) : t("ui.peaceful");
});

const winningTeam = computed<WerewolfTeam>(() =>
  props.state.alivePlayers.some((id) => roleOf(id) === "werewolf") ? "werewolf" : "village",
);

// 自分にだけ見える記録（他人には空の配列・空のオブジェクト・null で届く）
const seerResults = computed(() => (revealed(props.state.seerResults) as SeerResult[]) ?? []);
const mediumResults = computed(() => (revealed(props.state.mediumResults) as MediumResult[]) ?? []);
const wolfVotes = computed(
  () => (revealed(props.state.wolfVotes) as Record<string, string> | undefined) ?? {},
);
const lastGuardTarget = computed(() => revealed(props.state.lastGuardTarget) as string | null);

const privateNotes = computed(() => {
  const notes: string[] = [];
  const role = myRole.value;
  if (role === "werewolf") {
    const allies = props.state.playerIds.filter(
      (id) => id !== me.value && roleOf(id) === "werewolf",
    );
    notes.push(
      `${ROLE_ICON.werewolf} ` +
        (allies.length > 0 ? t("ui.allies", { list: allies.join(", ") }) : t("ui.lone_wolf")),
    );
  }
  if (role === "seer" || isFinished.value) {
    for (const r of seerResults.value) {
      notes.push(
        `${ROLE_ICON.seer} ` +
          t("ui.seer_result", { day: r.day, target: r.target, team: t(`teams.${r.team}`) }),
      );
    }
  }
  if (role === "medium" || isFinished.value) {
    for (const r of mediumResults.value) {
      notes.push(
        `${ROLE_ICON.medium} ` +
          t("ui.medium_result", { target: r.target, team: t(`teams.${r.team}`) }),
      );
    }
  }
  if (role === "guard" && lastGuardTarget.value && isPlaying.value) {
    notes.push(`${ROLE_ICON.guard} ` + t("ui.last_guard", { target: lastGuardTarget.value }));
  }
  return notes;
});

// --- 手の選択 ---
// 相手を選ぶ手の種類。選べる相手は合法手（ルールセットの getLegalActions）から引く
const targetAction = computed<"NIGHT_ACTION" | "VOTE" | null>(() => {
  if (!isMyTurn.value) return null;
  if (phase.value === "DAY_VOTE") return "VOTE";
  if (phase.value === "NIGHT_ACTION" && can((a) => a.type === "NIGHT_ACTION")) {
    return "NIGHT_ACTION";
  }
  return null;
});
const promptKey = computed(() =>
  targetAction.value === "VOTE" ? "vote" : (myRole.value ?? "villager"),
);
const canTarget = (id: string) =>
  !!targetAction.value && can((a) => a.type === targetAction.value && a.target === id);

const selected = ref<string | null>(null);
// フェーズや手番が変わったら選択を外す
watch(
  () => [phase.value, props.state.day, isMyTurn.value],
  () => {
    selected.value = null;
  },
);
const select = (id: string) => {
  if (!canTarget(id)) return;
  selected.value = selected.value === id ? null : id;
};
const confirm = () => {
  const target = selected.value;
  if (!target || !targetAction.value || !canTarget(target)) return;
  send({ type: targetAction.value, target });
  selected.value = null;
};
const pass = () => {
  if (!isMyTurn.value) return;
  send({ type: "PASS" });
  selected.value = null;
};
const skipDiscussion = () => {
  if (!can((a) => a.type === "SKIP_DISCUSSION")) return;
  send({ type: "SKIP_DISCUSSION" });
};

// --- 村人一覧 ---
const deaths = computed(() => new Map(props.state.deadPlayers.map((d) => [d.playerId, d])));
const deathText = (d: DeadPlayer | undefined) => (d ? t(`death.${d.cause}`, { day: d.day }) : "");
// 投票はその日の投票中と、次の投票が始まるまで（前日の分）見せる
const showVotes = computed(() => phase.value !== "DAY_DISCUSSION");
const votesReceived = computed(() => {
  const tally: Record<string, number> = {};
  if (!showVotes.value) return tally;
  for (const target of Object.values(props.state.votes)) {
    if (target) tally[target] = (tally[target] ?? 0) + 1;
  }
  return tally;
});
const divined = computed(() => new Map(seerResults.value.map((r) => [r.target, r.team])));

const playerCards = computed(() =>
  props.state.playerIds.map((id) => {
    const alive = props.state.alivePlayers.includes(id);
    // 死者の役職は終局まで伏せたまま（届くのは "unknown"）
    const deadRole = revealed(deaths.value.get(id)?.role);
    const role = roleOf(id) ?? (isRole(deadRole) ? deadRole : undefined);
    return {
      id,
      isMe: id === me.value,
      alive,
      death: deaths.value.get(id),
      // 自分の役職は上のカードに出すので、一覧には他人の分（仲間の人狼・終局後）だけ
      role: id === me.value && !isFinished.value ? undefined : role,
      divined: myRole.value === "seer" ? divined.value.get(id) : undefined,
      waiting: alive && !!props.state.activePlayers?.includes(id),
      wolfPick: isNight.value ? wolfVotes.value[id] : undefined,
      votedFor: showVotes.value && id in props.state.votes ? props.state.votes[id] : undefined,
      votesReceived: votesReceived.value[id] ?? 0,
      selectable: canTarget(id),
    };
  }),
);
</script>

<style scoped>
.ww-board {
  --panel: rgba(255, 255, 255, 0.06);
  --panel-border: rgba(255, 255, 255, 0.12);
  --muted: #94a3b8;
  --wolf: #f87171;
  --village: #4ade80;
  --accent: #fbbf24;

  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  height: 100%;
  overflow-y: auto;
  padding: 20px;
  box-sizing: border-box;
  color: #f1f5f9;
  transition: background 0.6s;
}
.ww-board.night {
  background:
    radial-gradient(circle at 85% 10%, rgba(226, 232, 240, 0.18), transparent 18%),
    linear-gradient(180deg, #0f172a 0%, #020617 100%);
}
.ww-board.day {
  background:
    radial-gradient(ellipse at top, rgba(251, 191, 36, 0.18), transparent 60%),
    linear-gradient(180deg, #3b2f20 0%, #1c1917 100%);
}

/* --- HUD --- */
.hud {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.hud-phase {
  flex: 1 1 200px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  border-radius: 12px;
  background: var(--panel);
  border: 1px solid var(--panel-border);
}
.phase-icon {
  font-size: 2rem;
}
.phase-day {
  font-size: 0.75rem;
  color: var(--muted);
  letter-spacing: 0.08em;
}
.phase-name {
  font-size: 1.2rem;
  font-weight: 800;
}
.hud-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 16px;
  border-radius: 12px;
  background: var(--panel);
  border: 1px solid var(--panel-border);
  min-width: 90px;
}
.hud-label {
  font-size: 0.72rem;
  color: var(--muted);
}
.hud-value {
  font-size: 1.2rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

/* --- 知らせ --- */
.announcement {
  padding: 10px 14px;
  border-radius: 10px;
  background: rgba(251, 191, 36, 0.1);
  border: 1px solid rgba(251, 191, 36, 0.3);
  color: #fde68a;
}

/* --- 結果 --- */
.results {
  padding: 16px;
  border-radius: 14px;
  background: var(--panel);
  border: 1px solid var(--panel-border);
  text-align: center;
}
.results-title {
  font-size: 1.4rem;
  font-weight: 800;
}
.results-title.werewolf {
  color: var(--wolf);
}
.results-title.village {
  color: var(--village);
}

/* --- 自分の役職 --- */
.my-role {
  padding: 14px 16px;
  border-radius: 14px;
  background: rgba(59, 130, 246, 0.12);
  border: 1px solid rgba(96, 165, 250, 0.5);
}
.my-role.role-werewolf {
  background: rgba(127, 29, 29, 0.35);
  border-color: rgba(248, 113, 113, 0.6);
}
.my-role-head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.role-icon {
  font-size: 2.2rem;
}
.my-role-label {
  font-size: 0.72rem;
  color: var(--muted);
}
.my-role-name {
  font-size: 1.3rem;
  font-weight: 800;
}
.team-tag {
  margin-left: auto;
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 700;
}
.team-tag.village {
  background: rgba(74, 222, 128, 0.2);
  color: #bbf7d0;
}
.team-tag.werewolf {
  background: rgba(248, 113, 113, 0.25);
  color: #fecaca;
}
.my-role-desc {
  margin: 8px 0 0;
  font-size: 0.88rem;
  color: #cbd5e1;
}
.notes {
  margin: 8px 0 0;
  padding-left: 1.2em;
  font-size: 0.9rem;
}
.dead-note {
  margin-top: 8px;
  color: var(--muted);
}

/* --- 村人一覧 --- */
.players {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 10px;
}
.player-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--panel);
  border: 1px solid var(--panel-border);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: default;
  transition: all 0.2s;
}
.player-card.me {
  border-color: rgba(96, 165, 250, 0.7);
}
.player-card.dead {
  opacity: 0.5;
}
.player-card.selectable {
  cursor: pointer;
  border-style: dashed;
  border-color: rgba(251, 191, 36, 0.6);
}
.player-card.selectable:hover {
  background: rgba(251, 191, 36, 0.1);
}
.player-card.hinted:not(.selected) {
  animation: hint-pulse 1.2s ease-in-out infinite;
}
.primary-btn.hinted {
  animation: hint-pulse 1.2s ease-in-out infinite;
}
@keyframes hint-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 rgba(251, 191, 36, 0.7);
  }
  50% {
    box-shadow: 0 0 0 6px rgba(251, 191, 36, 0.25);
  }
}
.player-card.selected {
  border-style: solid;
  border-color: var(--accent);
  background: rgba(251, 191, 36, 0.2);
  box-shadow: 0 0 12px rgba(251, 191, 36, 0.35);
}
.player-head {
  display: flex;
  align-items: center;
  gap: 6px;
}
.player-name {
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.me-tag {
  padding: 1px 6px;
  border-radius: 6px;
  background: #3b82f6;
  font-size: 0.68rem;
}
.player-tags {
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
.chip.role-werewolf {
  background: rgba(248, 113, 113, 0.25);
  color: #fecaca;
}
.chip.divined.werewolf {
  background: rgba(0, 0, 0, 0.6);
  color: #fecaca;
  border: 1px solid var(--wolf);
}
.chip.divined.village {
  background: rgba(255, 255, 255, 0.85);
  color: #0f172a;
}
.chip.dead {
  background: rgba(100, 116, 139, 0.3);
}
.chip.thinking {
  background: rgba(251, 191, 36, 0.18);
  color: #fde68a;
}
.chip.done {
  background: rgba(52, 211, 153, 0.18);
  color: #a7f3d0;
}
.chip.wolf-pick {
  background: rgba(248, 113, 113, 0.18);
  color: #fecaca;
}
.vote-line {
  font-size: 0.8rem;
  color: #e2e8f0;
}
.votes-received {
  margin-left: auto;
  padding: 1px 8px;
  border-radius: 999px;
  background: rgba(251, 191, 36, 0.22);
  font-size: 0.75rem;
  font-weight: 800;
  color: var(--accent);
  white-space: nowrap;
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
  background: rgba(2, 6, 23, 0.9);
  border: 1px solid var(--panel-border);
  backdrop-filter: blur(6px);
}
.dock-prompt {
  font-weight: 700;
  text-align: center;
}
.dock-message {
  font-weight: 700;
  text-align: center;
}
.dock-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
}
.primary-btn {
  padding: 12px 22px;
  border: none;
  border-radius: 12px;
  color: white;
  font-weight: 800;
  font-size: 1rem;
  cursor: pointer;
  background: linear-gradient(160deg, #2563eb, #1e3a8a);
}
.primary-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.primary-btn.werewolf {
  background: linear-gradient(160deg, #dc2626, #7f1d1d);
}
.primary-btn.seer {
  background: linear-gradient(160deg, #9333ea, #4c1d95);
}
.primary-btn.guard {
  background: linear-gradient(160deg, #0891b2, #164e63);
}
.primary-btn.vote {
  background: linear-gradient(160deg, #d97706, #92400e);
}
.primary-btn.sleep {
  background: linear-gradient(160deg, #475569, #1e293b);
}
.ghost-btn {
  padding: 12px 18px;
  border-radius: 12px;
  border: 1px solid var(--panel-border);
  background: transparent;
  color: #cbd5e1;
  cursor: pointer;
}
.ghost-btn:hover {
  background: rgba(255, 255, 255, 0.06);
}

@media (max-width: 560px) {
  .village {
    padding: 12px;
  }
  .players {
    grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
  }
}
</style>
