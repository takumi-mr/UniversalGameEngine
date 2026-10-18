// ビルダーのテスト用の拡張機能: ルールが Node の組み込み（assert）に頼る（riichi の一盃口判定と同じ形）。
// ブラウザ向けのビルドでは assert が空のモジュールに置き換わり、ホストはサーバー向けのコードをサンドボックス
// （Node の組み込みが無い）で動かすので、ビルドが失敗することを確かめる。
import assert from "assert";

/** 2 つの配列が同じなら true（assert.deepStrictEqual が投げなければ同じ） */
function sameTiles(a: number[], b: number[]): boolean {
  try {
    assert.deepStrictEqual(a, b);
    return true;
  } catch {
    return false;
  }
}

export default [
  {
    type: "node_builtin_fixture",
    version: "1.0.0",
    name: "Node builtin fixture",
    ruleset: { sameTiles },
  },
];
