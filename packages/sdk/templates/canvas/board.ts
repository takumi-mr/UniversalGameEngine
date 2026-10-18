// 盤面（Vue を使わない）。ホストは要素を 1 つ渡して mount(el, ctx) を呼び、props が変わるたびに update、
// 画面を閉じるときに unmount する。ここでは Canvas 2D に直接描く（Three.js・PixiJS なども同じ形で載せられる）。
//
// Vue の盤面との違い:
//   - 「自分は誰か・何ができるか」は useGameSession の代わりに、ルールの getLegalActions を直接呼んで決める
//   - 文言は ctx.i18n.t（Vue の盤面の t と同じキー）。言語が変わったら ctx.i18n.onChange で描き直す
//   - mount で作った要素・イベント・監視は unmount で必ず片付ける
import { defineGameBoard, type GameBoardProps } from "@engine/sdk/ui/board";
import { CELLS, GomokuRuleset, SIZE, type GomokuAction, type GomokuState } from "./rules";

/** 盤の色・石の色 */
const COLORS = {
  board: "#e3b96f",
  grid: "#7c5a2a",
  black: "#1c1917",
  white: "#fafaf9",
  last: "#dc2626",
  line: "#2563eb",
  hint: "#f59e0b",
};

export default defineGameBoard<GomokuState, GomokuAction>({
  mount(el, ctx) {
    let props: GameBoardProps<GomokuState> = ctx.props;
    // マウスが指している交点（置ける所なら薄く石を描く）
    let hover: number | null = null;

    // 古いホスト（ctx.i18n が無い）ではキーの末尾を出す
    const t = (key: string, params?: Record<string, string | number>) =>
      ctx.i18n?.t(`games.gomoku_template.board.${key}`, params) ?? key;

    // --- 要素を作る（el の中だけを使う。unmount で外す） ---
    const root = document.createElement("div");
    root.className = "gomoku-board";
    Object.assign(root.style, {
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: "0.75rem",
      padding: "1rem",
    });
    const status = document.createElement("p");
    status.style.margin = "0";
    const canvas = document.createElement("canvas");
    Object.assign(canvas.style, {
      width: "100%",
      maxWidth: "28rem",
      aspectRatio: "1",
      touchAction: "none",
    });
    const resign = document.createElement("button");
    resign.type = "button";
    Object.assign(resign.style, {
      padding: "0.5rem 1rem",
      borderRadius: "0.5rem",
      border: "1px solid currentColor",
      background: "transparent",
      color: "inherit",
      cursor: "pointer",
    });
    root.append(status, canvas, resign);
    el.append(root);

    // --- 自分は誰か・何ができるか（ルールの合法手から決める。ルール判定をここに書かない） ---
    const me = () => props.myPlayerId;
    const isPlayer = () => !!me() && Object.values(props.state.players ?? {}).includes(me()!);
    const isMyTurn = () =>
      props.state.status === "PLAYING" &&
      isPlayer() &&
      !!props.state.activePlayers?.includes(me()!);
    const canPlace = (cell: number) =>
      isMyTurn() &&
      GomokuRuleset.getLegalActions(props.state, me()!).some(
        (a) => a.type === "PLACE" && a.cell === cell,
      );
    // ctx.send はそのまま届く（Vue の useGameSession の send と同じく playerId を付けて送る）
    const send = (action: GomokuAction) => ctx.send({ ...action, playerId: me() });

    // --- 描く ---
    const geometry = () => {
      const size = canvas.width;
      const margin = size / (SIZE + 1);
      return { size, margin, step: (size - 2 * margin) / (SIZE - 1) };
    };
    const pointOf = (cell: number) => {
      const { margin, step } = geometry();
      return { x: margin + (cell % SIZE) * step, y: margin + Math.floor(cell / SIZE) * step };
    };

    function draw() {
      const g = canvas.getContext("2d");
      if (!g) return;
      const { size, margin, step } = geometry();
      const { state, hint } = props;
      g.fillStyle = COLORS.board;
      g.fillRect(0, 0, size, size);
      g.strokeStyle = COLORS.grid;
      g.lineWidth = Math.max(1, size / 400);
      for (let i = 0; i < SIZE; i++) {
        const p = margin + i * step;
        g.beginPath();
        g.moveTo(margin, p);
        g.lineTo(size - margin, p);
        g.moveTo(p, margin);
        g.lineTo(p, size - margin);
        g.stroke();
      }
      const stone = (cell: number, color: string, alpha = 1) => {
        const { x, y } = pointOf(cell);
        g.globalAlpha = alpha;
        g.beginPath();
        g.arc(x, y, step * 0.42, 0, Math.PI * 2);
        g.fillStyle = color;
        g.fill();
        g.strokeStyle = COLORS.black;
        g.stroke();
        g.globalAlpha = 1;
      };
      const ring = (cell: number, color: string, radius: number) => {
        const { x, y } = pointOf(cell);
        g.beginPath();
        g.arc(x, y, step * radius, 0, Math.PI * 2);
        g.strokeStyle = color;
        g.lineWidth = Math.max(2, size / 150);
        g.stroke();
        g.lineWidth = Math.max(1, size / 400);
      };
      for (let cell = 0; cell < CELLS; cell++) {
        const seat = state.board[cell];
        if (seat) stone(cell, seat === "1" ? COLORS.black : COLORS.white);
      }
      // 置ける交点を指しているときは、置く石を薄く出す
      if (hover !== null && canPlace(hover)) {
        const seat = Object.entries(state.players ?? {}).find(([, id]) => id === me())?.[0];
        stone(hover, seat === "1" ? COLORS.black : COLORS.white, 0.4);
      }
      if (state.last !== null) ring(state.last, COLORS.last, 0.18);
      for (const cell of state.line) ring(cell, COLORS.line, 0.5);
      // おすすめの手（ヒント・ヘルプの図解）。props.hint は型を消して届く（このゲームの合法手であることはホストが保証する）
      const suggested = hint as GomokuAction | undefined;
      if (suggested?.type === "PLACE") ring(suggested.cell, COLORS.hint, 0.5);
    }

    function render() {
      const { state } = props;
      status.textContent =
        state.status === "FINISHED"
          ? (state.message ?? "")
          : isMyTurn()
            ? t("your_turn")
            : isPlayer()
              ? t("their_turn")
              : t("spectating");
      resign.textContent = t("resign");
      resign.hidden = !isPlayer();
      resign.disabled = state.status !== "PLAYING";
      canvas.setAttribute("aria-label", t("board_label"));
      canvas.style.cursor = isMyTurn() ? "pointer" : "default";
      draw();
    }

    // --- 大きさ: 表示の大きさ × 画素の密度で描く（にじまないように） ---
    const resize = () => {
      const px = Math.round(canvas.clientWidth * (window.devicePixelRatio || 1));
      if (px > 0 && px !== canvas.width) {
        canvas.width = px;
        canvas.height = px;
      }
      draw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    // --- 操作 ---
    const cellAt = (event: PointerEvent): number | null => {
      const rect = canvas.getBoundingClientRect();
      const { margin, step } = geometry();
      const scale = canvas.width / rect.width;
      const x = Math.round(((event.clientX - rect.left) * scale - margin) / step);
      const y = Math.round(((event.clientY - rect.top) * scale - margin) / step);
      return x >= 0 && y >= 0 && x < SIZE && y < SIZE ? y * SIZE + x : null;
    };
    const onMove = (event: PointerEvent) => {
      const cell = cellAt(event);
      if (cell !== hover) {
        hover = cell;
        draw();
      }
    };
    const onLeave = () => {
      hover = null;
      draw();
    };
    const onClick = (event: PointerEvent) => {
      const cell = cellAt(event);
      if (cell !== null && canPlace(cell)) send({ type: "PLACE", cell });
    };
    const onResign = () => send({ type: "RESIGN" });
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("pointerup", onClick);
    resign.addEventListener("click", onResign);
    const offLocale = ctx.i18n?.onChange(render);

    resize();
    render();

    return {
      update(next) {
        props = next;
        render();
      },
      unmount() {
        observer.disconnect();
        offLocale?.();
        canvas.removeEventListener("pointermove", onMove);
        canvas.removeEventListener("pointerleave", onLeave);
        canvas.removeEventListener("pointerup", onClick);
        resign.removeEventListener("click", onResign);
        root.remove();
      },
    };
  },
});
