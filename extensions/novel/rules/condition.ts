// extensions/novel/rules/condition.ts
//
// シナリオの条件ノードの式（"sanity >= 40 && minato_trust >= 1" など）を評価する。
// 以前は new Function で JavaScript として動かしていたが、ルールはブラウザでも動き（合法手の計算）、フロントの CSP は
// eval を許さないので（apps/frontend/src/security/csp.ts）、式を自分で読む。書けるのは:
//   名前（フラグ・sanity・syncRate）、数、文字列（"..." / '...'）、true / false / null、
//   比較（> >= < <= == != === !==）、!、&&、||、括弧
// 知らない名前・読めない式は例外にする（呼ぶ側が false として扱う。以前の ReferenceError と同じ）。
type Value = number | string | boolean | null | undefined;

type Token =
  | { kind: "num"; value: number }
  | { kind: "str"; value: string }
  | { kind: "name"; value: string }
  | { kind: "op"; value: string };

const OPERATORS = ["===", "!==", ">=", "<=", "==", "!=", "&&", "||", ">", "<", "!", "(", ")"];

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const num = /^\d+(\.\d+)?/.exec(source.slice(i));
    if (num) {
      tokens.push({ kind: "num", value: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    const name = /^[A-Za-z_$][\w$]*/.exec(source.slice(i));
    if (name) {
      tokens.push({ kind: "name", value: name[0] });
      i += name[0].length;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const end = source.indexOf(ch, i + 1);
      if (end < 0) throw new Error(`Unterminated string in condition: ${source}`);
      tokens.push({ kind: "str", value: source.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    const op = OPERATORS.find((o) => source.startsWith(o, i));
    if (!op) throw new Error(`Unexpected "${ch}" in condition: ${source}`);
    tokens.push({ kind: "op", value: op });
    i += op.length;
  }
  return tokens;
}

/** 条件の式を評価する。scope は名前 → 値（知らない名前は例外） */
export function evaluateExpression(
  source: string,
  scope: Readonly<Record<string, unknown>>,
): Value {
  const tokens = tokenize(source);
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (value: string) => {
    const t = peek();
    return t?.kind === "op" && t.value === value;
  };

  const primary = (): Value => {
    const t = tokens[pos++];
    if (!t) throw new Error(`Unexpected end of condition: ${source}`);
    if (t.kind === "num" || t.kind === "str") return t.value;
    if (t.kind === "name") {
      if (t.value === "true") return true;
      if (t.value === "false") return false;
      if (t.value === "null") return null;
      if (!Object.hasOwn(scope, t.value)) throw new Error(`${t.value} is not defined`);
      return scope[t.value] as Value;
    }
    if (t.value === "(") {
      const v = or();
      if (!isOp(")")) throw new Error(`Missing ")" in condition: ${source}`);
      pos++;
      return v;
    }
    if (t.value === "!") return !primary();
    throw new Error(`Unexpected "${t.value}" in condition: ${source}`);
  };

  const comparison = (): Value => {
    const left = primary();
    const t = peek();
    if (t?.kind !== "op" || ![">", ">=", "<", "<=", "==", "!=", "===", "!=="].includes(t.value)) {
      return left;
    }
    pos++;
    const right = primary();
    // 数とそれ以外を比べるときも JavaScript と同じ結果になるように、緩い比較は == / != のまま使う
    const l = left as number;
    const r = right as number;
    switch (t.value) {
      case ">":
        return l > r;
      case ">=":
        return l >= r;
      case "<":
        return l < r;
      case "<=":
        return l <= r;
      case "===":
        return left === right;
      case "!==":
        return left !== right;
      case "==":
        return left == right;
      default:
        return left != right;
    }
  };

  const and = (): Value => {
    let v = comparison();
    while (isOp("&&")) {
      pos++;
      const right = comparison();
      v = v && right;
    }
    return v;
  };

  const or = (): Value => {
    let v = and();
    while (isOp("||")) {
      pos++;
      const right = and();
      v = v || right;
    }
    return v;
  };

  const value = or();
  if (pos !== tokens.length) throw new Error(`Unexpected tokens in condition: ${source}`);
  return value;
}
