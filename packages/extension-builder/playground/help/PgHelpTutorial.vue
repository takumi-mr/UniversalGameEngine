<template>
  <div class="pg-tutorial" :data-tutorial="tutorialId">
    <div class="pg-row">
      <strong>{{ title }}</strong>
      <span class="pg-note">
        {{
          t("playground.help_progress", { n: Math.min(stepIndex + 1, stepCount), total: stepCount })
        }}
      </span>
      <span class="pg-spacer" />
      <button type="button" class="pg-btn" @click="start">
        {{ t("playground.help_restart") }}
      </button>
    </div>
    <p v-if="error" class="pg-help-missing">{{ error }}</p>
    <template v-else>
      <PgHelpMarkdown
        v-if="currentText"
        :source="currentText"
        :ext="ext"
        :help="help"
        @term="(id) => emit('term', id)"
      />
      <p
        v-if="feedback"
        class="pg-tutorial-feedback"
        :class="`pg-tutorial-feedback--${feedback.kind}`"
      >
        {{ feedback.text }}
      </p>
      <button
        v-if="!finished && isExplanation"
        type="button"
        class="pg-btn pg-primary"
        data-testid="tutorial-next"
        @click="next"
      >
        {{ t("playground.help_next") }}
      </button>
      <BoardMount
        v-if="view"
        :ext="ext"
        :state="view"
        :my-player-id="viewer"
        :hint="finished ? undefined : step?.hint"
        @action="onAction"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
// 操作できるチュートリアル（ui.help.tutorials）。ホストと同じく TutorialRunner がルールセットで局面を進め、
// ステップごとに説明を出して、指定の手を盤面で指してもらう（違う手・指せない手は理由を出す）
import { computed, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import type { AnyGameExtension, TutorialStep } from "@engine/sdk/ui";
import { TutorialRunner } from "@engine/shared/help/helpScenes";
import BoardMount from "@engine/extension-builder/playground/BoardMount.vue";
import PgHelpMarkdown from "@engine/extension-builder/playground/help/PgHelpMarkdown";
import type { HelpText } from "@engine/extension-builder/playground/help/helpText";

const props = defineProps<{ ext: AnyGameExtension; help: HelpText; tutorialId: string }>();
const emit = defineEmits<{ term: [id: string] }>();
const { t } = useI18n();

let runner: TutorialRunner | null = null;
const steps = shallowRef<TutorialStep<BaseGameState, BaseGameAction>[]>([]);
const view = shallowRef<BaseGameState | null>(null);
const stepIndex = ref(0);
const stepCount = ref(0);
const finished = ref(false);
const viewer = ref("you");
const error = ref<string | null>(null);
const feedback = ref<{ kind: "ok" | "warn" | "ng"; text: string } | null>(null);

const base = computed(() => `tutorials.${props.tutorialId}`);
const title = computed(() => props.help.text(`${base.value}.title`) ?? props.tutorialId);
const step = computed(() => (finished.value ? undefined : steps.value[stepIndex.value]));
const isExplanation = computed(() => !!step.value && !step.value.expect);
const currentText = computed(() => {
  if (finished.value) return props.help.text(`${base.value}.done`) ?? t("playground.help_done");
  if (!step.value) return "";
  const body = props.help.text(`${base.value}.steps.${step.value.id}`) ?? "";
  const intro = stepIndex.value === 0 ? props.help.text(`${base.value}.intro`) : undefined;
  return intro ? `${intro}\n\n${body}` : body;
});

function sync() {
  if (!runner) return;
  view.value = JSON.parse(JSON.stringify(runner.view())) as BaseGameState;
  stepIndex.value = runner.stepIndex;
  stepCount.value = runner.stepCount;
  finished.value = runner.finished;
}

function start() {
  feedback.value = null;
  error.value = null;
  const tutorial = props.ext.ui?.help?.tutorials?.[props.tutorialId];
  if (!tutorial) {
    error.value = `${props.tutorialId}: no such tutorial in ui.help.tutorials`;
    return;
  }
  try {
    runner = new TutorialRunner(props.ext, tutorial);
    steps.value = tutorial.steps;
    viewer.value = runner.viewer;
    sync();
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  }
}

function next() {
  if (runner?.next()) {
    feedback.value = null;
    sync();
  }
}

function onAction(action: BaseGameAction) {
  if (!runner || finished.value) return;
  try {
    const result = runner.submit(action);
    if (result.ok) {
      feedback.value = { kind: "ok", text: t("playground.help_correct") };
    } else if (result.kind === "illegal") {
      const reason = result.rejection
        ? props.help.text(`rejections.${result.rejection.code}`, result.rejection.params)
        : undefined;
      feedback.value = { kind: "ng", text: reason ?? t("playground.help_illegal") };
    } else if (result.kind === "unexpected") {
      feedback.value = { kind: "warn", text: t("playground.help_unexpected") };
    } else {
      feedback.value = { kind: "warn", text: t("playground.help_no_move") };
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  }
  sync();
}

watch(() => [props.ext, props.tutorialId], start, { immediate: true });
</script>

<style scoped>
.pg-tutorial {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0.75rem 0;
  padding: 0.75rem;
  border: 1px solid rgba(127, 127, 127, 0.3);
  border-radius: 8px;
}
.pg-tutorial-feedback {
  margin: 0;
  padding: 0.4rem 0.6rem;
  border-radius: 6px;
}
.pg-tutorial-feedback--ok {
  background: #dcfce7;
  color: #166534;
}
.pg-tutorial-feedback--warn {
  background: #fef3c7;
  color: #92400e;
}
.pg-tutorial-feedback--ng {
  background: #fee2e2;
  color: #991b1b;
}
</style>
