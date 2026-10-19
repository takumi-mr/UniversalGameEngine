// apps/frontend/src/boardFrame/frameBoard.ts
//
// サーバーから読み込んだ拡張機能（バンドル）の盤面を、別オリジン扱いの iframe（board-frame.html、sandbox="allow-scripts"）に載せる
// GameBoard。ホストの GameBoardHost.vue からは普通の盤面と同じに見える（mount → update / unmount）。
// 拡張機能のコードは iframe の中でだけ動くので、ページのトークン（localStorage）・DOM・ログインしたユーザーとしての API の呼び出しに
// 触れられない。iframe の中ではバンドルのブラウザ向けのエントリ（SDK・Vue などをすべて含む。形式 2）を読み込む。やりとりは protocol.ts。
import type { BaseGameAction, BaseGameState } from "@engine/sdk/GameRules";
import type { AnyGameBoard, BoardContext, GameBoardProps } from "@engine/sdk/ui/board";
import {
  FRAME_HELLO,
  plain,
  type FrameBundle,
  type FrameI18n,
  type FrameInit,
  type FrameSizing,
  type FrameTheme,
  type FrameToHost,
  type HostToFrame,
} from "@/boardFrame/protocol";

/** iframe のページ（apps/frontend/board-frame.html。ホストと同じ場所から配る） */
export const boardFrameUrl = (): string =>
  new URL(`${import.meta.env.BASE_URL}board-frame.html`, window.location.href).href;

/** テーマの CSS 変数を持つ要素（Vuetify の v-theme--<名前> のクラスを持つ一番近い祖先。無ければ html） */
const themeElementOf = (el: Element): Element =>
  el.closest('[class*="v-theme--"]') ?? document.documentElement;

/** ページのスタイルシートに書かれた Vuetify の CSS 変数の名前（--v-...） */
function vuetifyVariableNames(): Set<string> {
  const names = new Set<string>();
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // 別オリジンのスタイルシート（フォントなど）は読めない
    }
    for (const rule of Array.from(rules)) {
      if (!(rule instanceof CSSStyleRule)) continue;
      for (const name of Array.from(rule.style)) if (name.startsWith("--v-")) names.add(name);
    }
  }
  return names;
}

/** 今のテーマ（盤面を載せる要素から見た値） */
export function currentTheme(el: Element): FrameTheme {
  const style = getComputedStyle(themeElementOf(el));
  const vars: Record<string, string> = {};
  for (const name of vuetifyVariableNames()) {
    const value = style.getPropertyValue(name).trim();
    if (value) vars[name] = value;
  }
  return {
    vars,
    colorScheme: style.colorScheme || "normal",
    fontFamily: getComputedStyle(el).fontFamily,
  };
}

const isAction = (value: unknown): value is BaseGameAction =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { type?: unknown }).type === "string";

export interface FrameBoardSource {
  bundle: FrameBundle;
  game: { type: string; version: string };
}

/** バンドルの盤面を iframe に載せる盤面 */
export function frameBoard(source: FrameBoardSource): AnyGameBoard {
  return {
    mount(el, ctx) {
      return mountFrame(el, ctx, source);
    },
  };
}

function mountFrame(
  el: HTMLElement,
  ctx: BoardContext<BaseGameState, BaseGameAction>,
  source: FrameBoardSource,
) {
  // 枠の高さが決まっているか（中身の無い要素の高さが 0 なら、枠の高さは中身で決まる）
  const sizing: FrameSizing = el.clientHeight > 0 ? "fill" : "content";
  const iframe = document.createElement("iframe");
  // allow-same-origin を付けないので、iframe の中はどのオリジンとも違う（ページの localStorage・Cookie・DOM に触れない）。
  // ページの移動・ポップアップ・フォームの送信も許さない
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.setAttribute("allow", "autoplay; fullscreen");
  iframe.title = source.game.type;
  iframe.className = "uge-board-frame";
  Object.assign(iframe.style, {
    display: "block",
    width: "100%",
    height: sizing === "fill" ? "100%" : "0px",
    border: "0",
    background: "transparent",
    colorScheme: "normal",
  });
  iframe.src = boardFrameUrl();

  let props: GameBoardProps<BaseGameState> = ctx.props;
  let port: MessagePort | null = null;
  let closed = false;
  let errorBox: HTMLElement | null = null;

  const i18nSnapshot = (): FrameI18n => ({
    locale: ctx.i18n?.locale ?? "en",
    messages: plain({ ...(ctx.i18n?.messages ?? {}) }),
  });
  const post = (message: HostToFrame) => {
    if (closed || !port) return;
    try {
      port.postMessage(message);
    } catch (err) {
      console.error("[board frame] could not send to the board:", err);
    }
  };

  const showError = (message: string) => {
    errorBox ??= el.appendChild(document.createElement("div"));
    errorBox.className = "board-error";
    errorBox.textContent = `⚠️ ${message}`;
  };

  const onPortMessage = (event: MessageEvent<FrameToHost>) => {
    const data = event.data;
    if (closed || typeof data !== "object" || data === null) return;
    switch (data.type) {
      case "action":
        if (isAction(data.action)) ctx.send(data.action);
        break;
      case "error":
        showError(String(data.message));
        break;
      case "size":
        if (sizing === "content" && Number.isFinite(data.height)) {
          iframe.style.height = `${Math.max(0, Math.ceil(data.height))}px`;
        }
        break;
    }
  };

  // iframe の HELLO を待って port を渡す（送り元が自分の iframe のものだけ）
  const onHello = (event: MessageEvent) => {
    if (event.source !== iframe.contentWindow || port || closed) return;
    if ((event.data as { type?: unknown } | null)?.type !== FRAME_HELLO) return;
    const channel = new MessageChannel();
    port = channel.port1;
    port.onmessage = onPortMessage;
    const init: FrameInit = {
      type: "init",
      bundle: source.bundle,
      game: source.game,
      props: plain(props),
      i18n: i18nSnapshot(),
      theme: currentTheme(el),
      sizing,
    };
    // iframe のオリジンは opaque なので "*" で送る（受け取れるのは event.source の iframe だけ）
    iframe.contentWindow?.postMessage(init, "*", [channel.port2]);
    window.removeEventListener("message", onHello);
  };
  window.addEventListener("message", onHello);

  const stopI18n = ctx.i18n?.onChange(() => post({ type: "i18n", ...i18nSnapshot() }));
  // テーマの切り替え（v-theme--<名前> のクラスが変わる）に追従する
  const observer = new MutationObserver(() => post({ type: "theme", theme: currentTheme(el) }));
  observer.observe(themeElementOf(el), { attributes: true, attributeFilter: ["class"] });

  el.appendChild(iframe);

  return {
    update(next: GameBoardProps<BaseGameState>) {
      props = next;
      post({ type: "props", props: plain(next) });
    },
    unmount() {
      post({ type: "unmount" });
      closed = true;
      window.removeEventListener("message", onHello);
      stopI18n?.();
      observer.disconnect();
      port?.close();
      iframe.remove();
      errorBox?.remove();
    },
  };
}
