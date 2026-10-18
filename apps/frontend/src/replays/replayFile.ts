// リプレイのファイル（終局した対局の GameRecord をそのまま JSON にしたもの）の保存と読み込み。
// 部屋は誰もいなくなると自動で片付けられ、手元のサーバー（オフラインモード・LAN）では記録も一緒に消えるので、
// 残したい対局は終局後にファイルに保存し、リプレイの画面で読み込んで見る
import type { BaseGameAction, BaseGameState, GameRecord } from "@engine/sdk";
import { API_BASE_URL } from "@/config";

export type AnyGameRecord = GameRecord<BaseGameState, BaseGameAction>;

/** 保存するファイルの拡張子（中身は JSON。読み込みは .json も受け付ける） */
export const REPLAY_FILE_SUFFIX = ".uge-replay.json";

/** サーバーから記録を取れなかった理由（画面の文言 `replay.errors.<code>` に対応） */
export type ReplayFetchError = "NOT_FOUND" | "INCOMPATIBLE" | "FAILED";

export class ReplayLoadError extends Error {
  readonly code: ReplayFetchError | "INVALID_FILE";
  readonly params: Record<string, string>;
  constructor(code: ReplayLoadError["code"], params: Record<string, string> = {}) {
    super(code);
    this.name = "ReplayLoadError";
    this.code = code;
    this.params = params;
  }
}

/**
 * 終局した対局の記録をサーバーから取る（GET /replays/:id）。部屋が片付けられた後・対局中・
 * 参加していないプライベートの部屋は NOT_FOUND
 */
export async function fetchReplayRecord(gameId: string, token: string): Promise<AnyGameRecord> {
  const response = await fetch(`${API_BASE_URL}/replays/${encodeURIComponent(gameId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.ok) return (await response.json()) as AnyGameRecord;
  if (response.status === 404) throw new ReplayLoadError("NOT_FOUND");
  if (response.status === 409) {
    const body: { recordedVersion?: string; installedVersion?: string } = await response
      .json()
      .catch(() => ({}));
    throw new ReplayLoadError("INCOMPATIBLE", {
      recorded: body.recordedVersion ?? "?",
      installed: body.installedVersion ?? "?",
    });
  }
  throw new ReplayLoadError("FAILED", { status: String(response.status) });
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 保存するファイルの名前（`<ゲーム>-<日時>-<記録の ID の先頭>.uge-replay.json`） */
export function replayFileName(record: AnyGameRecord, gameType: string, now = new Date()): string {
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const id = (record.gameId ?? "replay").replace(/[^A-Za-z0-9-]/g, "").slice(0, 8) || "replay";
  const type = (record.gameType ?? gameType).replace(/[^A-Za-z0-9_-]/g, "") || "game";
  return `${type}-${stamp}-${id}${REPLAY_FILE_SUFFIX}`;
}

/** 記録をファイルとして保存させる（ブラウザ・デスクトップ版のダウンロード） */
export function downloadReplay(record: AnyGameRecord, gameType: string): string {
  const name = replayFileName(record, gameType);
  const blob = new Blob([JSON.stringify(record, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // クリックの処理が終わってから放す（すぐ放すと保存が始まらないブラウザがある）
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}

/**
 * 別のゲームのリプレイの画面へ渡す記録（読み込んだファイルが今の画面と違うゲームのとき、そのゲームの
 * 画面に移ってから再生する。移った先の画面が 1 回だけ受け取る）
 */
const handedOff = new Map<string, AnyGameRecord>();

export function handOffRecord(gameType: string, record: AnyGameRecord): void {
  handedOff.set(gameType, record);
}

export function takeHandedOffRecord(gameType: string): AnyGameRecord | undefined {
  const record = handedOff.get(gameType);
  handedOff.delete(gameType);
  return record;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** 読み込んだファイルの中身を記録として確かめる（再生できる形か。中身の正しさは再生するルールが確かめる） */
export function parseReplayFile(text: string): AnyGameRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ReplayLoadError("INVALID_FILE");
  }
  if (
    !isRecord(parsed) ||
    !isRecord(parsed.initialState) ||
    !Array.isArray(parsed.actions) ||
    !parsed.actions.every((a) => isRecord(a) && typeof a.type === "string") ||
    (parsed.gameType !== undefined && typeof parsed.gameType !== "string")
  ) {
    throw new ReplayLoadError("INVALID_FILE");
  }
  return parsed as unknown as AnyGameRecord;
}
