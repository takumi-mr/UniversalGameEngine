<template>
  <div class="help-tutorial">
    <div class="d-flex align-center mb-3">
      <div class="text-subtitle-1 font-weight-bold">{{ title }}</div>
      <v-spacer />
      <v-chip size="small" variant="tonal" class="mr-2">
        {{
          $t("help.tutorial.progress", { n: Math.min(stepIndex + 1, stepCount), total: stepCount })
        }}
      </v-chip>
      <v-btn size="small" variant="text" prepend-icon="mdi-restart" @click="restart">
        {{ $t("help.tutorial.restart") }}
      </v-btn>
    </div>

    <v-alert v-if="failed" type="error" variant="tonal" density="compact">
      {{ $t("help.tutorial.error") }}
    </v-alert>

    <template v-else>
      <div class="tutorial-text">
        <HelpMarkdown
          v-if="finished"
          :source="doneText"
          :game-type="gameType"
          :rules-version="rulesVersion"
          @term="(id) => emit('term', id)"
        />
        <HelpMarkdown
          v-else-if="stepText"
          :source="stepText"
          :game-type="gameType"
          :rules-version="rulesVersion"
          @term="(id) => emit('term', id)"
        />
      </div>

      <v-alert
        v-if="feedback"
        :type="feedback.kind"
        variant="tonal"
        density="compact"
        class="my-2"
        data-test="tutorial-feedback"
      >
        {{ feedback.text }}
      </v-alert>

      <div class="d-flex my-2">
        <v-btn
          v-if="!finished && isExplanation"
          color="primary"
          variant="flat"
          append-icon="mdi-chevron-right"
          data-test="tutorial-next"
          @click="next"
        >
          {{ $t("help.tutorial.next") }}
        </v-btn>
        <v-btn
          v-if="finished"
          color="primary"
          variant="tonal"
          prepend-icon="mdi-restart"
          @click="restart"
        >
          {{ $t("help.tutorial.again") }}
        </v-btn>
      </div>

      <HelpBoard
        v-if="view"
        :game-type="gameType"
        :rules-version="rulesVersion"
        :state="view"
        :viewer="viewer"
        :hint="finished ? undefined : currentHint"
        :read-only="finished || isExplanation"
        @action="onAction"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
// 操作できるチュートリアル（ui.help.tutorials）。TutorialRunner がルールセットで局面を進め、
// ステップごとに説明を出して、指定の手を盤面で指してもらう
import { computed, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import type { TutorialStep } from "@engine/sdk/ui";
import { TutorialRunner } from "@engine/shared/help/helpScenes";
import HelpBoard from "@/components/help/HelpBoard.vue";
import HelpMarkdown from "@/components/help/HelpMarkdown";
import { helpDefinition, useHelpMessages } from "@/help/helpMessages";

const props = defineProps<{ gameType: string; rulesVersion?: string; tutorialId: string }>();
const emit = defineEmits<{ (e: "term", id: string): void }>();

const { t } = useI18n();
const { text } = useHelpMessages();

// runner は Vue の外で状態を持つので、描くものは sync() でリアクティブな値に写す
let runner: TutorialRunner | null = null;
const steps = shallowRef<TutorialStep<BaseGameState, BaseGameAction>[]>([]);
const view = shallowRef<BaseGameState | null>(null);
const stepIndex = ref(0);
const stepCount = ref(0);
const finished = ref(false);
const failed = ref(false);
const viewer = ref("you");
const feedback = ref<{ kind: "success" | "warning" | "error"; text: string } | null>(null);

const base = computed(() => `tutorials.${props.tutorialId}`);
const title = computed(() => text(props.gameType, `${base.value}.title`) ?? props.tutorialId);
const step = computed(() => (finished.value ? undefined : steps.value[stepIndex.value]));
const isExplanation = computed(() => !!step.value && !step.value.expect);
const currentHint = computed(() => step.value?.hint);
const stepText = computed(() => {
  if (!step.value) return "";
  const body = text(props.gameType, `${base.value}.steps.${step.value.id}`) ?? "";
  const intro = stepIndex.value === 0 ? text(props.gameType, `${base.value}.intro`) : undefined;
  return intro ? `${intro}\n\n${body}` : body;
});
const doneText = computed(
  () => text(props.gameType, `${base.value}.done`) ?? t("help.tutorial.done_default"),
);

function sync() {
  if (!runner) return;
  view.value = runner.view();
  stepIndex.value = runner.stepIndex;
  stepCount.value = runner.stepCount;
  finished.value = runner.finished;
}

function start() {
  feedback.value = null;
  failed.value = false;
  const found = helpDefinition(props.gameType, props.rulesVersion);
  const tutorial = found?.help?.tutorials?.[props.tutorialId];
  if (!found || !tutorial) {
    failed.value = true;
    return;
  }
  try {
    runner = new TutorialRunner(found.def, tutorial);
    steps.value = tutorial.steps;
    viewer.value = runner.viewer;
    sync();
  } catch (err) {
    console.error(`[help] tutorial ${props.gameType}/${props.tutorialId} failed:`, err);
    failed.value = true;
  }
}

function restart() {
  start();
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
      feedback.value = { kind: "success", text: t("help.tutorial.correct") };
    } else if (result.kind === "illegal") {
      const reason = result.rejection
        ? text(props.gameType, `rejections.${result.rejection.code}`, result.rejection.params)
        : undefined;
      feedback.value = { kind: "error", text: reason ?? t("help.tutorial.illegal") };
    } else if (result.kind === "unexpected") {
      feedback.value = { kind: "warning", text: t("help.tutorial.unexpected") };
    } else {
      feedback.value = { kind: "warning", text: t("help.tutorial.no_move") };
    }
  } catch (err) {
    console.error(`[help] tutorial ${props.gameType}/${props.tutorialId} failed:`, err);
    failed.value = true;
  }
  sync();
}

watch(() => [props.gameType, props.rulesVersion, props.tutorialId], start, { immediate: true });

defineExpose<{ submit: (action: BaseGameAction) => void }>({ submit: onAction });
</script>

<style scoped>
.tutorial-text {
  min-height: 48px;
}
</style>
