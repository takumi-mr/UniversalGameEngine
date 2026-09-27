// packages/sdk/rulesVersion.ts
//
// ルールのバージョン（GameDefinition.version）の互換判定。
// バージョンは semver（MAJOR.MINOR.PATCH）で、ホストは部屋とリプレイ記録に作成時のバージョンを残す。
// - MAJOR: 状態・アクションの形や遷移が変わり、記録済みの対局を今のルールで再現できない変更
// - MINOR: 互換を保った追加（新しい任意項目・新しいアクション）
// - PATCH: 挙動を変えない修正
// 記録のメジャーが今のルールと違えば、ホストは対局の復元・リプレイの再生を拒否する。
// 0.x の間は MINOR を MAJOR とみなす（semver の慣習）。

/** バージョンを記録するようになる前の部屋・リプレイの扱い（全ゲームの最初のバージョン） */
export const LEGACY_RULES_VERSION = "1.0.0";

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:[-+][0-9A-Za-z.-]+)?$/;

export interface RulesVersion {
  major: number;
  minor: number;
  patch: number;
}

/** semver の文字列を解釈する。形式が違えば null */
export function parseRulesVersion(version: string): RulesVersion | null {
  const m = SEMVER.exec(version);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

/**
 * 記録されたバージョン（recorded）の対局・リプレイを、今のルール（current）で扱えるか。
 * recorded が無い記録は LEGACY_RULES_VERSION とみなす。形式が不正なら互換なしとする。
 */
export function isRulesVersionCompatible(recorded: string | undefined, current: string): boolean {
  const a = parseRulesVersion(recorded ?? LEGACY_RULES_VERSION);
  const b = parseRulesVersion(current);
  if (!a || !b) return false;
  if (a.major !== b.major) return false;
  // 0.x は MINOR が破壊的変更の単位
  return a.major !== 0 || a.minor === b.minor;
}

/** semver の大小（a < b なら負、同じなら 0、a > b なら正）。形式が不正なものは一番小さいとみなす */
export function compareRulesVersions(a: string, b: string): number {
  const x = parseRulesVersion(a);
  const y = parseRulesVersion(b);
  if (!x || !y) return (x ? 1 : 0) - (y ? 1 : 0);
  return x.major - y.major || x.minor - y.minor || x.patch - y.patch;
}
