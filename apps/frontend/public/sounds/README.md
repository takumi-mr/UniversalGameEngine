# sounds/

全ゲーム共通の効果音の置き場（Vite がそのまま `/sounds/...` で配信する）。ゲーム固有の音源はここではなく拡張機能に同梱する（`extensions/<name>/ui/assets/sounds/`）。
**音源ファイルはリポジトリに含めていない。** 各ディレクトリの README に書かれたファイル名で mp3 を置くと鳴る。
未配置の音源は起動時にコンソールへ 1 回だけ警告が出て無音になる（ゲームは普通に動く）。

- 定義: 共通音は `src/sound/common.ts`、ゲーム固有は拡張機能の `extensions/<name>/ui/sound/`（音源は `ui/assets/sounds/`）
- 再生: `src/sound/SoundDriver.ts`（Web Audio）、配線は `src/sound/useGameSound.ts`
- 音量設定: 画面右上のスピーカーアイコン（`src/store/sound.ts` が localStorage に保存）
