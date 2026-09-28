// apps/backend/routes/ratings.test.ts
import { describe, expect, it, beforeEach } from "bun:test";
import request from "supertest";
import express from "express";
import ratingsRoutes from "@engine/backend/routes/ratings";
import authRoutes from "@engine/backend/routes/auth";
import { userRepo } from "@engine/backend/auth/userStore";
import { InMemoryUserRepository } from "@engine/backend/auth/InMemoryUserRepository";
import { signUserToken } from "@engine/backend/auth/token";

const app = express();
app.use(express.json());
app.use("/ratings", ratingsRoutes);
app.use("/auth", authRoutes);

describe("Ratings Routes", () => {
  const inMemory = userRepo as InMemoryUserRepository;

  beforeEach(async () => {
    inMemory.clear();
    await userRepo.createUser({ username: "alice", passwordHash: "pass1" });
    await userRepo.createUser({ username: "bob", passwordHash: "pass2" });
    await userRepo.createUser({ username: "charlie", passwordHash: "pass3" });

    // レートを設定
    await userRepo.updateRating("alice", "reversi", { newRating: 1600, outcome: "win" });
    await userRepo.updateRating("bob", "reversi", { newRating: 1550, outcome: "win" });
    await userRepo.updateRating("charlie", "reversi", { newRating: 1450, outcome: "loss" });

    await userRepo.updateRating("alice", "chess", { newRating: 1700, outcome: "win" });
  });

  describe("GET /ratings/:gameType/leaderboard", () => {
    it("指定ゲームのリーダーボードがレート降順で取得できること", async () => {
      const res = await request(app).get("/ratings/reversi/leaderboard");
      expect(res.status).toBe(200);
      expect(res.body.length).toBe(3);
      expect(res.body[0].username).toBe("alice");
      expect(res.body[0].rating).toBe(1600);
      expect(res.body[1].username).toBe("bob");
      expect(res.body[1].rating).toBe(1550);
      expect(res.body[2].username).toBe("charlie");
      expect(res.body[2].rating).toBe(1450);
    });

    it("limit パラメータが正しく適用されること", async () => {
      const res = await request(app).get("/ratings/reversi/leaderboard?limit=2");
      expect(res.status).toBe(200);
      expect(res.body.length).toBe(2);
      expect(res.body[0].username).toBe("alice");
      expect(res.body[1].username).toBe("bob");
    });

    it("該当ゲームの対局者がいない場合は空配列を返すこと", async () => {
      const res = await request(app).get("/ratings/shogi/leaderboard");
      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });
  });

  describe("GET /ratings/user/:username", () => {
    it("存在するユーザーの全ゲームレーティングを取得できること", async () => {
      const res = await request(app).get("/ratings/user/alice");
      expect(res.status).toBe(200);
      expect(res.body.reversi.rating).toBe(1600);
      expect(res.body.chess.rating).toBe(1700);
    });

    it("大文字小文字を区別せずユーザーを特定できること", async () => {
      const res = await request(app).get("/ratings/user/ALICE");
      expect(res.status).toBe(200);
      expect(res.body.reversi.rating).toBe(1600);
    });

    it("存在しないユーザーの場合は 404 を返すこと", async () => {
      const res = await request(app).get("/ratings/user/nonexistent");
      expect(res.status).toBe(404);
      expect(res.body.code).toBe("USER_NOT_FOUND");
    });
  });

  describe("GET /auth/me に ratings が含まれること", () => {
    it("プロフィール情報に ratings が含まれること", async () => {
      const token = signUserToken("alice");
      const res = await request(app).get("/auth/me").set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(200);
      expect(res.body.userId).toBe("alice");
      expect(res.body.ratings.reversi.rating).toBe(1600);
      expect(res.body.ratings.chess.rating).toBe(1700);
    });
  });
});
