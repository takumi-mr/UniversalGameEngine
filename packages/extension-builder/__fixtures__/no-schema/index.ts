// ビルダーのテスト用の拡張機能: ルールとして動かない（actionSchema も合法手も無い）ので、uge-ext check が理由つきで落とす。
export default [
  {
    type: "no_schema_fixture",
    version: "1.0.0",
    name: "No schema fixture",
    ruleset: {},
  },
];
