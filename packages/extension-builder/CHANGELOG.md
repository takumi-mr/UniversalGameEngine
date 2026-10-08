# 変更履歴 — `@takumi-mr/uge-extension-builder`

ビルダー（`uge-ext`）の版ごとの変更です。書式は [Keep a Changelog](https://keepachangelog.com/ja/1.1.0/) に倣います。

**版の決まり**: 0.x の間は、**マイナー（0.x.0）を上げたら破壊的変更**、パッチ（0.1.x）は追加と修正だけです。
ビルダーは SDK・エンジン・適合性テストを同梱し、SDK（`@takumi-mr/uge-sdk`）を `~<SDK の版>` の peer に持ちます。SDK を上げたら SDK を先に公開します。
版を上げるときは `package.json` の `version`・`BUILDER_VERSION`（`init.ts`）・この CHANGELOG を一緒に更新します（`changelog.test.ts` が照合します）。

## [Unreleased]

## [0.1.9] - 2026-10-08

SDK `~0.1.7` が必要です。

### 追加

- 見える範囲の一覧: `uge-ext check` の出力と開発サーバー（`uge-ext dev`）の画面に、状態のどの項目が平文で全員（観戦者を含む）に届き、どれが `Secret` で誰に見えるか（本人だけ / 誰にも見えない / 一部 / 全員）を出す。手札・山札・正解のような名前の項目が平文なら ⚠ を付ける（失敗にはしない）。(#176)
- 公開するパッケージに CHANGELOG.md を同梱する。(#176)

## [0.1.8] - 2026-10-08

SDK `~0.1.7` が必要です。

### 追加

- 開発サーバー `uge-ext dev <dir>`: ホスト無しにブラウザで遊びながら作れる。全席の切り替え・AI の席（ランダム / MCTS）・一手戻す・時間切れ・状態の表示・適合性テストの結果。保存するとビルドし直し、同じ局面に戻る。(#175)
- テストの道具 `@takumi-mr/uge-extension-builder/testing`: `createTestMatch` がサーバーと同じ経路で手を指す（`act` / `tryAct`・`view`・`timeout`・`playRandom`・`verifyReplay`、`createTestRng`）。(#175)
- `uge-ext init` が `dev` / `test` のスクリプトと、テストの道具を使う vitest の `src/rules.test.ts` を作る。(#175)

## [0.1.7] - 2026-10-08

SDK `~0.1.6` が必要です。

### 変更

- 同梱のエンジンを SDK 0.1.6 に合わせた（部屋の持ち時間 `turnClock`、`defineFlowRuleset`）。(#173)

## [0.1.6] - 2026-10-08

### 追加

- `uge-ext check` が作成時オプションの既定値を確かめる（`createOptionDefaults`: 既定値が検証を通り、省いたときと同じ初期状態になる）。(#170)

## [0.1.5] - 2026-10-07

### 修正

- 同梱の SDK を 0.1.4 に合わせた。(#166)

## [0.1.4] - 2026-10-07

### 追加

- 盤面が `?url&no-inline` で import したファイル（3D モデル・画像・音源）を、JS に埋め込まずバンドルの `assets/` に出力する。(#165)

## [0.1.3] - 2026-10-03

### 変更

- 同梱の SDK を 0.1.3 に合わせた。(#146)

## [0.1.2] - 2026-10-01

### 追加

- `uge-ext check` がヘルプを検査する（文言のそろい・図解と用語の参照・チュートリアルを通して遊べるか）。雛形にヘルプの例を入れた。(#142)

## [0.1.1] - 2026-09-27

### 追加

- ゲームの画像（`ui.icon` / `ui.background`）をバンドルに含める。雛形にアイコンを入れた。(#135)

## [0.1.0] - 2026-09-27

最初の公開版（GitHub Packages）。`uge-ext init / build / check / pack`。(#128〜#134)
