// 盤面（React）。ホスト（対局画面・リプレイ画面）が GameBoardProps と onAction を渡す。
// 「駒を選ぶ → 行き先を光らせる → 動かす」は SDK の useSelectAndMove が合法手（from / to）だけから扱うので、
// どの駒が動けるか・どこへ行けるかをここに書かない。自分の駒が下に来るように、席 "2" は盤を 180° 回して描く。
// このファイルは盤面だけ（サーバー向けのビルドでは空になる）。ルールは rules.ts に書く。
import { useMemo } from "react";
import {
  defineReactBoard,
  useBoardI18n,
  useGameSession,
  useSelectAndMove,
  type ReactBoardProps,
} from "@engine/sdk/react";
import {
  BreakthroughRuleset,
  CELLS,
  SIZE,
  xOf,
  yOf,
  type BreakthroughAction,
  type BreakthroughState,
} from "./rules";
import "./Board.css";

type MoveAction = Extract<BreakthroughAction, { type: "MOVE" }>;

function Board(props: ReactBoardProps<BreakthroughState, BreakthroughAction>) {
  const { state } = props;
  const { t } = useBoardI18n();
  const { isPlayer, isPlaying, isMyTurn, myRole, legalActions, send, isHint } = useGameSession(
    props,
    BreakthroughRuleset,
  );
  // 合法手の from / to から、選べる駒・行き先を決める（クリックで選択 → 送信）。from / to を持つ MOVE だけを渡す
  const moves = useMemo(
    () => legalActions.filter((a): a is MoveAction => a.type === "MOVE"),
    [legalActions],
  );
  const { selected, isTarget, click } = useSelectAndMove(moves, send);

  // 描く順のマス。席 "2" は 180° 回して、自分の駒が下に来るようにする（観戦者は席 "1" の向き）
  const cells = useMemo(() => {
    const order = Array.from({ length: CELLS }, (_, i) => i);
    return myRole === "2" ? order.reverse() : order;
  }, [myRole]);

  const isLast = (index: number) => state.lastMove?.from === index || state.lastMove?.to === index;
  // おすすめの手（ヒント・ヘルプの図解）の移動元と行き先を光らせる
  const isHintCell = (index: number) =>
    isHint((a) => a.type === "MOVE" && (a.from === index || a.to === index));

  const statusText =
    state.status === "FINISHED"
      ? (state.message ?? "")
      : isMyTurn
        ? t("games.breakthrough_react_template.board.your_turn")
        : isPlayer
          ? t("games.breakthrough_react_template.board.their_turn")
          : t("games.breakthrough_react_template.board.spectating");

  return (
    <div className="breakthrough-board">
      <p className="breakthrough-status">{statusText}</p>

      <div className="breakthrough-grid" style={{ gridTemplateColumns: `repeat(${SIZE}, 1fr)` }}>
        {cells.map((index) => {
          const piece = state.board[index];
          const classes = [
            "breakthrough-cell",
            (xOf(index) + yOf(index)) % 2 === 1 && "breakthrough-dark",
            selected === index && "breakthrough-selected",
            isTarget(index) && "breakthrough-target",
            isLast(index) && "breakthrough-last",
            isHintCell(index) && "breakthrough-hint",
          ].filter(Boolean);
          return (
            <button
              key={index}
              type="button"
              className={classes.join(" ")}
              aria-label={`${xOf(index)},${yOf(index)}`}
              onClick={() => click(index)}
            >
              {piece && <span className={`breakthrough-piece breakthrough-seat-${piece}`} />}
            </button>
          );
        })}
      </div>

      {isPlayer && (
        <button
          type="button"
          className="breakthrough-resign"
          disabled={!isPlaying}
          onClick={() => send({ type: "RESIGN" })}
        >
          {t("games.breakthrough_react_template.board.resign")}
        </button>
      )}
    </div>
  );
}

export default defineReactBoard(Board);
