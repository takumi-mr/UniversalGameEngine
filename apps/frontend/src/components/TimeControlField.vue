<template>
  <div class="time-control" data-testid="time-control">
    <v-select
      :model-value="modelValue ?? REALTIME"
      :items="items"
      item-title="title"
      item-value="value"
      :label="$t('common.async_play.title')"
      :hint="modelValue ? $t('common.async_play.hint') : undefined"
      :persistent-hint="!!modelValue"
      density="compact"
      variant="outlined"
      class="rounded-lg"
      data-testid="time-control-select"
      @update:model-value="onSelect"
    />
  </div>
</template>

<script setup lang="ts">
// 対局の形式: リアルタイム（既定）か、非同期（1 手 N 日）か。null がリアルタイム
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { ASYNC_TURN_DAY_CHOICES } from "@/asyncPlay/timeControl";

defineProps<{ modelValue: number | null }>();
const emit = defineEmits<{ "update:modelValue": [value: number | null] }>();
const { t } = useI18n();

// v-select の値に null を使うと「未選択」扱いになるので、リアルタイムは 0 で表す
const REALTIME = 0;

const items = computed(() => [
  { title: t("common.async_play.realtime"), value: REALTIME },
  ...ASYNC_TURN_DAY_CHOICES.map((n) => ({ title: t("common.async_play.days", { n }), value: n })),
]);

const onSelect = (value: unknown) => {
  emit("update:modelValue", typeof value === "number" && value > 0 ? value : null);
};
</script>
