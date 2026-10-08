// @engine/ext-cyber-strike のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { CyberStrikeRuleset } from "@engine/ext-cyber-strike/rules/CyberStrikeRuleset";
import ja from "@engine/ext-cyber-strike/locales/ja.json";
import en from "@engine/ext-cyber-strike/locales/en.json";

const cyberStrikeExtension = defineGameExtension({
  type: "cyber_strike",
  // 1.0.1: 終局した状態でも checkWinCondition が決着を返す（勝者の記録・レーティングが取れる）
  version: "1.0.1",
  name: "Cyber Strike",
  ruleset: CyberStrikeRuleset,
  minPlayers: 1,
  maxPlayers: 2,
  description: "入力予測とロールバックを備えたリアルタイム2Dサイバーアリーナ対戦アクション。",
  emoji: "⚡",
  rules:
    "WASD/矢印キーで移動、Spaceでブーストダッシュ、クリック/Enterでレーザーショット。障害物や壁の反射、パワーアップを活用して相手のHPを0に削り切ろう！",
  ui: {
    category: "Special",
    board: vueBoard(() => import("@engine/ext-cyber-strike/ui/CyberStrike.vue")),
    replay: false,
    messages: { ja: ja.cyber_strike, en: en.cyber_strike },
  },
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [cyberStrikeExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
