<template>
  <div v-if="fields.length > 0" class="create-options" data-testid="create-options">
    <div class="d-flex align-center mb-2">
      <span class="text-body-1 font-weight-medium">{{ $t("common.room_options.title") }}</span>
      <v-spacer />
      <v-btn
        variant="text"
        size="x-small"
        prepend-icon="mdi-restore"
        data-testid="create-options-reset"
        @click="reset"
      >
        {{ $t("common.room_options.reset") }}
      </v-btn>
    </div>

    <template v-for="{ key, field } in fields" :key="key">
      <v-switch
        v-if="field.kind === 'boolean'"
        :model-value="modelValue[key] === true"
        :label="labelOf(key)"
        :hint="hintOf(key)"
        :persistent-hint="!!hintOf(key)"
        :hide-details="!hintOf(key)"
        color="primary"
        density="compact"
        inset
        class="mb-2"
        :data-testid="`create-option-${key}`"
        @update:model-value="set(key, $event === true)"
      />
      <v-select
        v-else-if="selectValues(field)"
        :model-value="modelValue[key]"
        :items="selectItems(key, selectValues(field)!)"
        item-title="title"
        item-value="value"
        :label="labelOf(key)"
        :hint="hintOf(key)"
        :persistent-hint="!!hintOf(key)"
        :error-messages="errorOf(key, field)"
        density="compact"
        variant="outlined"
        class="rounded-lg mb-2"
        :data-testid="`create-option-${key}`"
        @update:model-value="set(key, $event)"
      />
      <v-text-field
        v-else-if="field.kind === 'integer' || field.kind === 'number'"
        :model-value="modelValue[key] ?? ''"
        type="number"
        :min="field.min"
        :max="field.max"
        :step="field.step ?? (field.kind === 'integer' ? 1 : 'any')"
        :label="labelOf(key)"
        :hint="numberHint(key, field)"
        persistent-hint
        :error-messages="errorOf(key, field)"
        density="compact"
        variant="outlined"
        class="rounded-lg mb-2"
        :data-testid="`create-option-${key}`"
        @update:model-value="set(key, toNumber($event))"
      />
      <v-text-field
        v-else-if="field.kind === 'string'"
        :model-value="modelValue[key] ?? ''"
        :maxlength="field.maxLength"
        :label="labelOf(key)"
        :hint="hintOf(key)"
        :persistent-hint="!!hintOf(key)"
        :error-messages="errorOf(key, field)"
        density="compact"
        variant="outlined"
        class="rounded-lg mb-2"
        :data-testid="`create-option-${key}`"
        @update:model-value="set(key, $event === '' ? undefined : $event)"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
// 部屋作成画面の「ルールの設定」。ゲームの createOptions（入力欄を持つもの）から入力欄を作る。
// 値は v-model の options（キー → 値。未入力は undefined）で、送る前のチェックは invalidKeys で受け取る
import { watch } from "vue";
import { useI18n } from "vue-i18n";
import type { CreateOptionField } from "@engine/sdk";
import { useHelpMessages } from "@/help/helpMessages";
import { createOptionDefaults, selectValues, type CreateOptionEntry } from "@/games/createOptions";

const props = defineProps<{
  gameType: string;
  fields: readonly CreateOptionEntry[];
  modelValue: Record<string, unknown>;
  /** サーバーが受け付けない値のキー（invalidCreateOptionKeys） */
  invalidKeys: readonly string[];
}>();
const emit = defineEmits<{ "update:modelValue": [value: Record<string, unknown>] }>();

const { t } = useI18n();
// 文言は拡張機能の `games.<type>.options.<key>`。`{}` や `|` を含んでも崩れないよう生の文字列を読む
const { text, record } = useHelpMessages();

const labelOf = (key: string) => text(props.gameType, `options.${key}.label`) ?? key;
const hintOf = (key: string) => text(props.gameType, `options.${key}.hint`);

/** 選択肢の項目。表示名は `options.<key>.choices.<値>`、無ければ値そのもの */
function selectItems(key: string, values: readonly (string | number)[]) {
  const names = record(props.gameType, `options.${key}`).choices;
  const map = typeof names === "object" && names !== null ? (names as Record<string, unknown>) : {};
  return values.map((value) => {
    const name = map[String(value)];
    return { value, title: typeof name === "string" ? name : String(value) };
  });
}

function numberHint(key: string, field: Extract<CreateOptionField, { min: number }>) {
  const range = t("common.room_options.range", { min: field.min, max: field.max });
  const hint = hintOf(key);
  return hint ? `${hint}（${range}）` : range;
}

function errorOf(key: string, field: CreateOptionField): string[] {
  if (!props.invalidKeys.includes(key)) return [];
  const value = props.modelValue[key];
  // 範囲内（整数なら刻みも合う）なのに通らないのは、他の項目との組み合わせ（refineCreateOptions）で落ちたとき
  const inRange =
    "min" in field &&
    typeof value === "number" &&
    value >= field.min &&
    value <= field.max &&
    (field.kind !== "integer" ||
      (Number.isInteger(value) && (value - field.min) % (field.step ?? 1) === 0));
  return [t(inRange ? "common.room_options.invalid_combination" : "common.room_options.invalid")];
}

const toNumber = (v: unknown): number | undefined => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

// 最後に送った値。props は親の再描画まで古いままなので、同じ tick に続けて変えても前の変更を消さないようにする
let latest = props.modelValue;
watch(
  () => props.modelValue,
  (v) => (latest = v),
);

function reset() {
  latest = createOptionDefaults(props.fields);
  emit("update:modelValue", latest);
}

function set(key: string, value: unknown) {
  latest = { ...latest, [key]: value };
  emit("update:modelValue", latest);
}
</script>
