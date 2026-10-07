// 部屋作成画面の「ルールの設定」の入力欄まわりの純粋な処理（画面は components/CreateOptionsForm.vue）
import type { CreateOptionField } from "@engine/sdk";

/** 入力欄 1 つ（GameCatalogEntry.createOptions の要素） */
export interface CreateOptionEntry {
  key: string;
  field: CreateOptionField;
}

// 整数の候補がこの数以下なら選択肢にする（盤のサイズなど）
const MAX_INTEGER_CHOICES = 12;

/** 入力欄の初期値（各項目の既定値。真偽値は既定が無ければ false、それ以外は未入力） */
export function createOptionDefaults(
  fields: readonly CreateOptionEntry[],
): Record<string, unknown> {
  return Object.fromEntries(
    fields.map(({ key, field }) => [
      key,
      field.default ?? (field.kind === "boolean" ? false : undefined),
    ]),
  );
}

/** 選択肢で出す項目の候補（choice・候補の少ない整数）。テキストで入れる項目は undefined */
export function selectValues(field: CreateOptionField): readonly (string | number)[] | undefined {
  if (field.kind === "choice") return field.choices;
  if (field.kind !== "integer") return undefined;
  const step = field.step ?? 1;
  const count = Math.floor((field.max - field.min) / step) + 1;
  if (count > MAX_INTEGER_CHOICES) return undefined;
  return Array.from({ length: count }, (_, i) => field.min + i * step);
}

/** 送る options（未入力の項目を除く） */
export function filledCreateOptions(values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined));
}
