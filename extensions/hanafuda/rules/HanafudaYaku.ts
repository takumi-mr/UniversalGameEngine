// extensions/hanafuda/rules/HanafudaYaku.ts
//
// こいこいの役と点数（文）。札のコードは「月 + 種類」（a = 光、b = タネ、c = 短冊、d1〜d3 = カス）。
//
// 役（追加の札は 1 枚ごとに +1 文）:
//   五光 10 / 四光 8（柳を含まない 4 枚）/ 雨四光 7（柳を含む 4 枚）/ 三光 5（柳を含まない 3 枚）
//   花見で一杯 5（桜に幕 + 菊に盃）/ 月見で一杯 5（芒に月 + 菊に盃）
//   猪鹿蝶 5（+ タネ）/ 赤短 5・青短 5（+ 短冊）/ 赤短・青短の重複 10（+ 短冊）
//   タネ 5 枚で 1 / 短冊 5 枚で 1 / カス 10 枚で 1（菊に盃はカスとしても数える）
// 勝負したときの点: 合計が 7 文以上なら 2 倍、相手がこいこいしていたらさらに 2 倍。

export type HanafudaCard = string;

export type YakuId =
  | "goko"
  | "shiko"
  | "ame_shiko"
  | "sanko"
  | "hanami"
  | "tsukimi"
  | "inoshikacho"
  | "akatan_aotan"
  | "akatan"
  | "aotan"
  | "tane"
  | "tanzaku"
  | "kasu";

export interface Yaku {
  id: YakuId;
  points: number;
}

/** 柳に小野道風（雨） */
const RAIN = "11a";
const SAKE_CUP = "9b";
const AKATAN = ["1c", "2c", "3c"];
const AOTAN = ["6c", "9c", "10c"];
const INOSHIKACHO = ["7b", "10b", "6b"];

const kindOf = (card: HanafudaCard) => card.replace(/^\d+/, "").charAt(0);

/** 取った札でできている役（強い順）。何も無ければ空 */
export function evaluateYaku(captured: readonly HanafudaCard[]): Yaku[] {
  const has = (c: HanafudaCard) => captured.includes(c);
  const lights = captured.filter((c) => kindOf(c) === "a");
  const tane = captured.filter((c) => kindOf(c) === "b");
  const tanzaku = captured.filter((c) => kindOf(c) === "c");
  // 菊に盃はタネとカスのどちらにも数える
  const kasu = captured.filter((c) => kindOf(c) === "d" || c === SAKE_CUP);
  const yaku: Yaku[] = [];

  const rain = lights.includes(RAIN);
  if (lights.length === 5) yaku.push({ id: "goko", points: 10 });
  else if (lights.length === 4)
    yaku.push(rain ? { id: "ame_shiko", points: 7 } : { id: "shiko", points: 8 });
  else if (lights.length === 3 && !rain) yaku.push({ id: "sanko", points: 5 });

  if (has("3a") && has(SAKE_CUP)) yaku.push({ id: "hanami", points: 5 });
  if (has("8a") && has(SAKE_CUP)) yaku.push({ id: "tsukimi", points: 5 });

  if (INOSHIKACHO.every(has)) yaku.push({ id: "inoshikacho", points: 5 + (tane.length - 3) });

  const aka = AKATAN.every(has);
  const ao = AOTAN.every(has);
  if (aka && ao) yaku.push({ id: "akatan_aotan", points: 10 + (tanzaku.length - 6) });
  else if (aka) yaku.push({ id: "akatan", points: 5 + (tanzaku.length - 3) });
  else if (ao) yaku.push({ id: "aotan", points: 5 + (tanzaku.length - 3) });

  if (tane.length >= 5) yaku.push({ id: "tane", points: 1 + (tane.length - 5) });
  if (tanzaku.length >= 5) yaku.push({ id: "tanzaku", points: 1 + (tanzaku.length - 5) });
  if (kasu.length >= 10) yaku.push({ id: "kasu", points: 1 + (kasu.length - 10) });

  return yaku;
}

/** 役の合計（倍づけの前） */
export const yakuTotal = (yaku: readonly Yaku[]): number =>
  yaku.reduce((sum, y) => sum + y.points, 0);

/** 勝負したときの点: 7 文以上で 2 倍、相手がこいこいしていたら 2 倍 */
export function finalScore(base: number, opponentCalledKoikoi: boolean): number {
  let score = base;
  if (base >= 7) score *= 2;
  if (opponentCalledKoikoi) score *= 2;
  return score;
}
