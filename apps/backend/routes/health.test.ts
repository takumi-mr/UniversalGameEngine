import { expect, test, describe } from "bun:test";
import request from "supertest";
import express from "express";

const app = express();
app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

describe("GET /health", () => {
  test("returns 200 OK and status ok", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });
});
