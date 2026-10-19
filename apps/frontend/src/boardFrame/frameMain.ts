// apps/frontend/src/boardFrame/frameMain.ts
//
// 拡張機能の盤面の iframe（board-frame.html）の中で動くコード。ホストから init を受け取り、バンドルのブラウザ向けのエントリ
// （SDK・Vue などをすべて含む）を読み込んで盤面を mount する。盤面の ctx はホストの GameBoardHost と同じ形にする:
//   props / send（ホストへ送る）/ host.createLocalEngine（このページのエンジン）/ i18n（ホストの文言の木）/ integrations は空
// この iframe は別オリジン扱い（sandbox="allow-scripts"）なので、ホストのページのものには何も触れられない。
import { createI18n } from "vue-i18n";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import type { BaseGameAction, BaseGameState } from "@engine/sdk/GameRules";
import { extensionsFromEntry } from "@engine/sdk/extension/loader";
import { getExtensionUI, type AnyGameExtension } from "@engine/sdk/ui/GameUI";
import {
  guardBoardTranslate,
  type BoardI18n,
  type GameHost,
  type MountedBoard,
} from "@engine/sdk/ui/board";
import {
  FRAME_HELLO,
  type FrameI18n,
  type FrameInit,
  type FrameTheme,
  type FrameToHost,
  type HostToFrame,
} from "@/boardFrame/protocol";

const root = document.getElementById("board")!;
let port: MessagePort | null = null;

const send = (message: FrameToHost) => port?.postMessage(message);
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function applyTheme(theme: FrameTheme): void {
  const html = document.documentElement;
  for (const [name, value] of Object.entries(theme.vars)) html.style.setProperty(name, value);
  html.style.colorScheme = theme.colorScheme;
  document.body.style.fontFamily = theme.fontFamily;
}

/** ホストの文言の木から、盤面に渡す BoardI18n を作る（フレームワークを使わない盤面の t と、Vue の盤面の vue-i18n の元） */
function createBoardI18n(initial: FrameI18n) {
  let current = initial;
  const i18n = createI18n({
    legacy: false,
    locale: initial.locale,
    messages: { [initial.locale]: initial.messages as Record<string, never> },
    missingWarn: false,
    fallbackWarn: false,
  });
  const listeners = new Set<() => void>();
  const board: BoardI18n = {
    get locale() {
      return current.locale;
    },
    get messages() {
      return current.messages;
    },
    // 読めない文言（書式の誤り）で盤面が落ちないよう、例外はキーにする（BoardI18n.t の約束）
    t: guardBoardTranslate((key, params) => i18n.global.t(key, params)),
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    board,
    update(next: FrameI18n) {
      current = next;
      i18n.global.setLocaleMessage(next.locale, next.messages as Record<string, never>);
      i18n.global.locale.value = next.locale;
      for (const listener of [...listeners]) listener();
    },
  };
}

const host: GameHost = {
  createLocalEngine: (ruleset, options = {}) => new UniversalEngine(ruleset, options),
};

function loadStyles(base: URL, styles: string[]): Promise<void> {
  return Promise.all(
    styles.map(
      (style) =>
        new Promise<void>((done) => {
          const link = document.createElement("link");
          link.rel = "stylesheet";
          link.href = new URL(style, base).href;
          link.onload = () => done();
          link.onerror = () => done();
          document.head.appendChild(link);
        }),
    ),
  ).then(() => undefined);
}

/** 中身の高さをホストに知らせる（枠の高さが中身で決まるとき） */
function reportSize(): void {
  const observer = new ResizeObserver(() =>
    send({ type: "size", height: root.getBoundingClientRect().height }),
  );
  observer.observe(root);
}

async function start(init: FrameInit): Promise<void> {
  applyTheme(init.theme);
  document.documentElement.dataset.sizing = init.sizing;
  const i18n = createBoardI18n(init.i18n);
  const base = new URL(init.bundle.baseUrl);

  const [mod] = await Promise.all([
    import(/* @vite-ignore */ new URL(init.bundle.entry, base).href) as Promise<unknown>,
    loadStyles(base, init.bundle.styles),
  ]);
  const ext = extensionsFromEntry<AnyGameExtension>(mod, init.bundle.id).find(
    (e) => e.type === init.game.type && e.version === init.game.version,
  );
  if (!ext)
    throw new Error(`${init.bundle.id} does not contain ${init.game.type}@${init.game.version}`);
  const loader = getExtensionUI(ext)?.board;
  if (!loader) throw new Error(`${init.game.type} has no board`);
  const board = (await loader()).default;

  let props = init.props;
  let mounted: MountedBoard<BaseGameState> | null = board.mount(root, {
    props,
    send: (action: BaseGameAction) => send({ type: "action", action }),
    host,
    i18n: i18n.board,
    integrations: {},
  });
  if (init.sizing === "content") reportSize();
  send({ type: "ready" });

  port!.onmessage = (event: MessageEvent<HostToFrame>) => {
    const data = event.data;
    try {
      switch (data.type) {
        case "props":
          props = data.props;
          mounted?.update(props);
          break;
        case "i18n":
          i18n.update({ locale: data.locale, messages: data.messages });
          break;
        case "theme":
          applyTheme(data.theme);
          break;
        case "unmount":
          mounted?.unmount();
          mounted = null;
          break;
      }
    } catch (err) {
      send({ type: "error", message: errorText(err) });
    }
  };
}

// 親（ホストのページ）からの init を 1 回だけ受け取る
window.addEventListener("message", function onInit(event: MessageEvent) {
  if (event.source !== window.parent) return;
  const data = event.data as Partial<FrameInit> | null;
  if (data?.type !== "init" || !event.ports[0] || port) return;
  window.removeEventListener("message", onInit);
  port = event.ports[0];
  start(data as FrameInit).catch((err: unknown) => {
    console.error("[board frame]", err);
    send({ type: "error", message: errorText(err) });
  });
});
window.parent.postMessage({ type: FRAME_HELLO }, "*");
