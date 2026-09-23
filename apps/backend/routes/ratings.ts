// apps/backend/routes/ratings.ts
//
// ゲーム毎のユーザーレーティングおよびリーダーボード取得用エンドポイント。
//   GET /ratings/:gameType/leaderboard?limit=20 → 200 LeaderboardEntry[]
//   GET /ratings/user/:username                 → 200 Record<string, UserGameRating>
import { Router, type Request, type Response } from "express";
import { userRepo } from "@engine/backend/auth/userStore";
import { normalizeGameType } from "@engine/backend/store/sessionStore";

const router = Router();

const getParam = (val: string | string[] | undefined): string =>
  Array.isArray(val) ? (val[0] ?? "") : (val ?? "");

/**
 * 指定ゲームタイプのリーダーボード（レート上位順）を取得する
 */
router.get("/:gameType/leaderboard", async (req: Request, res: Response) => {
  const gameType = normalizeGameType(getParam(req.params.gameType));
  const limitParam = Number(req.query.limit);
  const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 100) : 20;

  try {
    const leaderboard = await userRepo.getLeaderboard(gameType, limit);
    res.json(leaderboard);
  } catch (err) {
    console.error("[/ratings/leaderboard] Error:", err);
    res.status(500).json({ error: "Failed to fetch leaderboard", code: "INTERNAL" });
  }
});

/**
 * 指定ユーザーの全ゲームレーティングを取得する
 */
router.get("/user/:username", async (req: Request, res: Response) => {
  const username = getParam(req.params.username);
  try {
    const user = await userRepo.findByUsername(username);
    if (!user) {
      res.status(404).json({ error: "User not found", code: "USER_NOT_FOUND" });
      return;
    }
    const ratings = await userRepo.getRatings(username);
    res.json(ratings);
  } catch (err) {
    console.error("[/ratings/user] Error:", err);
    res.status(500).json({ error: "Failed to fetch user ratings", code: "INTERNAL" });
  }
});

export default router;
