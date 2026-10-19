// サンドボックス: バンドルのコードがホストの API に触れないこと・上限で止まること・ゲームの契約（関数・乱数・スキーマ・
// クラスで書いたルールセット・関数に付いた項目）が境界を越えて動くこと。
import { afterEach, describe, expect, test } from "bun:test";
import { createSecret, type AnyRuleset, type IGameRNG, type SubGameDefinition } from "@engine/sdk";
import { ExtensionSandbox, SandboxError } from "@engine/extension-sandbox/sandbox";

const sandboxes: ExtensionSandbox[] = [];

async function load(
  files: Record<string, string>,
  options: {
    callTimeoutMs?: number;
    loadTimeoutMs?: number;
    memoryBytes?: number;
    resolveSubGame?: (type: string) => SubGameDefinition | undefined;
    globals?: Record<string, string>;
  } = {},
): Promise<{ sandbox: ExtensionSandbox; exported: unknown }> {
  const sandbox = await ExtensionSandbox.create({
    name: "@test/sandbox",
    files: new Map(Object.entries(files)),
    limits: {
      callTimeoutMs: options.callTimeoutMs,
      loadTimeoutMs: options.loadTimeoutMs,
      memoryBytes: options.memoryBytes,
    },
    log: () => {},
    resolveSubGame: options.resolveSubGame,
    globals: options.globals,
  });
  sandboxes.push(sandbox);
  const mod = await sandbox.importEntry("server/index.js");
  return { sandbox, exported: mod.default };
}

const entry = (body: string) => ({ "server/index.js": body });

afterEach(() => {
  for (const s of sandboxes.splice(0)) s.dispose();
});

async function sandboxError(fn: () => unknown): Promise<SandboxError> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof SandboxError) return err;
    throw err;
  }
  throw new Error("expected a SandboxError");
}

describe("isolation", () => {
  test("the bundle sees no host API", async () => {
    const { exported } = await load(
      entry(`export default {
        process: typeof process, require: typeof require, fetch: typeof fetch, Bun: typeof Bun,
        std: typeof std, os: typeof os, hostCall: typeof __uge_host_call, sharedType: typeof globalThis.__UGE_SHARED__,
      };`),
    );
    expect(exported).toEqual({
      process: "undefined",
      require: "undefined",
      fetch: "undefined",
      Bun: "undefined",
      std: "undefined",
      os: "undefined",
      hostCall: "undefined",
      sharedType: "object",
    });
  });

  test("Node built-ins and packages cannot be imported", async () => {
    const err = await sandboxError(() =>
      load(entry(`import fs from "node:fs"; export default fs;`)),
    );
    expect(err.code).toBe("LOAD_FAILED");
    expect(err.message).toContain("node:fs");
    const err2 = await sandboxError(() => load(entry(`import x from "lodash"; export default x;`)));
    expect(err2.message).toContain("can import only their own files");
  });

  test("relative imports resolve inside the bundle only", async () => {
    const { exported } = await load({
      "server/index.js": `import { x } from "./chunks/a.js"; export default { x };`,
      "server/chunks/a.js": `export const x = 42;`,
    });
    expect(exported).toEqual({ x: 42 });
    const err = await sandboxError(() =>
      load({ "server/index.js": `import "../../../etc/passwd"; export default 1;` }),
    );
    expect(err.message).toContain("outside the bundle");
  });

  test("values are copies: the bundle cannot mutate host objects", async () => {
    const { exported } = await load(
      entry(`export default { mutate(o) { o.hacked = true; o.list.push(1); return o; } };`),
    );
    const host = { list: [] as number[] };
    const out = (exported as { mutate(o: unknown): typeof host }).mutate(host);
    expect(host).toEqual({ list: [] });
    expect(out).toEqual({ list: [1], hacked: true } as unknown as typeof host);
  });

  test("frozen host arguments arrive frozen (mutating rules fail like in the host)", async () => {
    const { exported } = await load(
      entry(
        `export default { reduce(s) { s.count++; return s; }, reduce2(s) { return { ...s, count: s.count + 1 }; } };`,
      ),
    );
    const api = exported as { reduce(s: unknown): unknown; reduce2(s: unknown): unknown };
    const frozen = Object.freeze({ count: 1 });
    const err = await sandboxError(() => api.reduce(frozen));
    expect(err.code).toBe("GUEST_ERROR");
    expect(err.message).toContain("TypeError");
    expect(api.reduce({ count: 1 })).toEqual({ count: 2 });
    expect(api.reduce2(frozen)).toEqual({ count: 2 });
  });
});

describe("limits", () => {
  test("an infinite loop is interrupted and the sandbox keeps working", async () => {
    const { exported } = await load(
      entry(`export default { spin() { for (;;) {} }, ok() { return "ok"; } };`),
      { callTimeoutMs: 100 },
    );
    const api = exported as { spin(): void; ok(): string };
    const started = Date.now();
    const err = await sandboxError(() => api.spin());
    expect(err.code).toBe("TIMEOUT");
    expect(Date.now() - started).toBeLessThan(2000);
    expect(api.ok()).toBe("ok");
  });

  test("catching the interrupt does not keep the loop running", async () => {
    const { exported } = await load(
      entry(`export default { spin() { for (;;) { try { for (;;) {} } catch {} } } };`),
      { callTimeoutMs: 100 },
    );
    const err = await sandboxError(() => (exported as { spin(): void }).spin());
    expect(err.code).toBe("TIMEOUT");
  });

  test("an infinite loop while loading the entry is interrupted", async () => {
    // SDK・zod の準備（〜150ms）より長く、ループはそれを過ぎたら止まる
    const err = await sandboxError(() =>
      load(entry(`for (;;) {} export default 1;`), { loadTimeoutMs: 1000 }),
    );
    expect(err.code).toBe("TIMEOUT");
  });

  test("allocating past the memory limit fails the call", async () => {
    const { exported } = await load(
      entry(
        `export default { grow() { const a = []; const s = "x".repeat(1 << 20); for (;;) a.push(s + a.length); } };`,
      ),
      { memoryBytes: 32 * 1024 * 1024 },
    );
    const err = await sandboxError(() => (exported as { grow(): void }).grow());
    expect(err.code).toBe("OUT_OF_MEMORY");
  });
});

describe("the game contract across the boundary", () => {
  test("shared modules: SDK and zod work inside, actionSchema is parsed inside", async () => {
    const { exported } = await load(
      entry(`
        const { z } = await globalThis.__UGE_SHARED__.import("zod");
        const { createSecret } = await globalThis.__UGE_SHARED__.import("@engine/sdk");
        const ruleset = {
          actionSchema: z.object({ type: z.literal("PLAY"), x: z.number().int() }),
          getInitialState: () => ({ status: "WAITING", hand: createSecret([1, 2], ["a"]) }),
          reduce: (s) => s,
        };
        export default [{ type: "t", ruleset }];
      `),
    );
    const [def] = exported as { ruleset: AnyRuleset }[];
    const schema = def!.ruleset.actionSchema as { safeParse(v: unknown): unknown };
    expect(schema.safeParse({ type: "PLAY", x: 1, extra: true })).toEqual({
      success: true,
      data: { type: "PLAY", x: 1 },
    });
    const bad = schema.safeParse({ type: "PLAY", x: 1.5 }) as { success: boolean };
    expect(bad.success).toBe(false);
    expect(def!.ruleset.getInitialState()).toEqual({
      status: "WAITING",
      hand: createSecret([1, 2], ["a"]),
    } as never);
  });

  test("state-dependent actionSchema", async () => {
    const { exported } = await load(
      entry(`
        const { z } = await globalThis.__UGE_SHARED__.import("zod");
        export default { reduce: (s) => s, actionSchema: (s) => z.object({ type: z.literal(s.allowed) }) };
      `),
    );
    const rules = exported as Pick<AnyRuleset, "actionSchema">;
    expect(typeof rules.actionSchema).toBe("function");
    const schema = (rules.actionSchema as (s: unknown) => { safeParse(v: unknown): unknown })({
      allowed: "B",
    });
    expect(schema.safeParse({ type: "B" })).toEqual({ success: true, data: { type: "B" } });
    expect((schema.safeParse({ type: "A" }) as { success: boolean }).success).toBe(false);
  });

  test("class rulesets keep this and private fields; functions keep their properties", async () => {
    const { exported } = await load(
      entry(`
        const { integerOption } = await globalThis.__UGE_SHARED__.import("@engine/sdk");
        class Rules {
          #size = 3;
          helper(n) { return n * this.#size; }
          reduce(s) { return { n: this.helper(s.n) }; }
        }
        export default { ruleset: new Rules(), createOptions: { size: integerOption(3, 9, { default: 5 }) } };
      `),
    );
    const def = exported as {
      ruleset: { reduce(s: unknown): unknown };
      createOptions: { size: ((v: unknown) => unknown) & { field?: unknown } };
    };
    expect(def.ruleset.reduce({ n: 2 })).toEqual({ n: 6 });
    expect(def.createOptions.size(4)).toBe(4);
    expect(def.createOptions.size(10)).toBeUndefined();
    expect(def.createOptions.size.field).toEqual({ kind: "integer", min: 3, max: 9, default: 5 });
  });

  test("the host rng is callable during the call (and not after)", async () => {
    const { exported } = await load(
      entry(`
        let kept;
        export default {
          roll(rng) { kept = rng; return [rng.nextInt(1, 6), rng.nextFloat()]; },
          later() { return kept.nextFloat(); },
        };
      `),
    );
    class FixedRng implements IGameRNG {
      private n = 0;
      nextFloat() {
        return 0.25 + this.n++;
      }
      nextInt(min: number, max: number) {
        return min + max;
      }
    }
    const api = exported as { roll(rng: IGameRNG): unknown; later(): unknown };
    expect(api.roll(new FixedRng())).toEqual([7, 0.25]);
    const err = await sandboxError(() => api.later());
    expect(err.message).toContain("no longer available");
  });

  test("undefined, null and errors keep their meaning", async () => {
    const { exported } = await load(
      entry(`export default {
        none() {}, nothing() { return null; }, fail() { throw new RangeError("bad move"); },
        echo(...a) { return a; },
      };`),
    );
    const api = exported as Record<string, (...a: unknown[]) => unknown>;
    expect(api.none!()).toBeUndefined();
    expect(api.nothing!()).toBeNull();
    const err = await sandboxError(() => api.fail!());
    expect(err.code).toBe("GUEST_ERROR");
    expect(err.message).toContain("RangeError: bad move");
    expect(api.echo!({ $uge: "fn", id: 1 }, "x")).toEqual([{ $uge: "fn", id: 1 }, "x"]);
  });

  test("Math.random goes through the host (so the conformance tests can see it)", async () => {
    const { exported } = await load(entry(`export default { r: () => Math.random() };`));
    const original = Math.random;
    let calls = 0;
    Math.random = () => {
      calls++;
      return 0.5;
    };
    try {
      expect((exported as { r(): number }).r()).toBe(0.5);
    } finally {
      Math.random = original;
    }
    expect(calls).toBe(1);
  });

  test("structuredClone and console exist", async () => {
    const logs: string[] = [];
    const sandbox = await ExtensionSandbox.create({
      name: "x",
      files: new Map([
        [
          "server/index.js",
          `export default { f(s) { console.log("hi", { a: 1 }); const c = structuredClone(s); c.a.push(2); return [s, c]; } };`,
        ],
      ]),
      log: (level, message) => logs.push(`${level}:${message}`),
    });
    sandboxes.push(sandbox);
    const api = (await sandbox.importEntry("server/index.js")).default as {
      f(s: unknown): unknown;
    };
    expect(api.f({ a: [1] })).toEqual([{ a: [1] }, { a: [1, 2] }]);
    expect(logs).toEqual(['log:hi {"a":1}']);
  });

  test("meta games resolve sub-games from the host registry", async () => {
    // ホストのレジストリ（setSubGameResolver）はプロセス全体で共有するので、ここでは差し替えずに渡す
    const resolveSubGame = (type: string): SubGameDefinition | undefined =>
      type === "host_game"
        ? {
            type,
            name: "Host game",
            minPlayers: 1,
            maxPlayers: 1,
            ruleset: {
              getInitialState: () => ({ status: "PLAYING", n: 0 }),
              isValidAction: () => true,
              reduce: (s) => ({ ...s, n: (s as unknown as { n: number }).n + 1 }) as never,
              checkWinCondition: () => ({ isFinished: false }),
              getLegalActions: () => [],
            },
          }
        : undefined;
    const { exported } = await load(
      entry(`
        const { resolveSubGame } = await globalThis.__UGE_SHARED__.import("@engine/sdk");
        export default { play() {
          const sub = resolveSubGame("host_game");
          return sub.ruleset.reduce(sub.ruleset.getInitialState(), { type: "X" });
        } };
      `),
      { resolveSubGame },
    );
    expect((exported as { play(): unknown }).play()).toEqual({ status: "PLAYING", n: 1 });
  });
});

describe("promises returned by the bundle", () => {
  test("lazy imports and async functions settle and arrive as host promises", async () => {
    const { exported } = await load({
      "server/index.js": `export default {
        sound: () => import("./chunks/sound.js"),
        prepare: async (n) => ({ size: n * 2 }),
        fail: async () => { throw new TypeError("bad options"); },
      };`,
      "server/chunks/sound.js": `export default { se: { move: { src: "move.ogg" } }, onAction: (a) => a.type };`,
    });
    const api = exported as {
      sound: () => Promise<{ default: { se: unknown; onAction: (a: unknown) => unknown } }>;
      prepare: (n: number) => Promise<unknown>;
      fail: () => Promise<unknown>;
    };
    const sound = await api.sound();
    expect(sound.default.se).toEqual({ move: { src: "move.ogg" } });
    // 決着した値の関数もサンドボックスの関数として呼べる
    expect(sound.default.onAction({ type: "MOVE" })).toBe("MOVE");
    expect(await api.prepare(3)).toEqual({ size: 6 });
    await expect(api.fail()).rejects.toThrow("TypeError: bad options");
  });

  test("globals are set before the bundle runs (the page sets the bundle URL for assets)", async () => {
    const { exported } = await load(
      entry(`export default globalThis.__UGE_ASSET_BASE__ + "assets/a.png";`),
      {
        globals: { __UGE_ASSET_BASE__: "https://api.example/extensions/files/x/" },
      },
    );
    expect(exported).toBe("https://api.example/extensions/files/x/assets/a.png");
  });

  test("a promise that waits for something that never happens fails instead of hanging", async () => {
    const { exported } = await load(entry(`export default { wait: () => new Promise(() => {}) };`));
    const err = await sandboxError(() => (exported as { wait: () => Promise<unknown> }).wait());
    expect(err.code).toBe("GUEST_ERROR");
    expect(err.message).toContain("did not settle");
  });
});

describe("large arguments are remembered inside the sandbox", () => {
  const bigState = (n: number) => ({
    n,
    cells: Array.from({ length: 200 }, (_, i) => ({ i, owner: (i + n) % 3 })),
  });

  test("the same content is passed by reference and stays correct after eviction", async () => {
    const { exported } = await load(
      entry(
        `export default { sum(s) { return s.n + s.cells.reduce((a, c) => a + c.owner, 0); } };`,
      ),
    );
    const api = exported as { sum(s: unknown): number };
    const expected = (n: number) => n + bigState(n).cells.reduce((a, c) => a + c.owner, 0);
    // 覚えられる数（8）を超える異なる状態を渡してから、最初のものをもう一度渡す
    for (let n = 0; n < 12; n++) expect(api.sum(bigState(n))).toBe(expected(n));
    for (let n = 0; n < 12; n++) expect(api.sum(bigState(n))).toBe(expected(n));
    // 中身が同じなら別のオブジェクトでもよい
    expect(api.sum(bigState(3))).toBe(expected(3));
  });

  test("remembered arguments are frozen, so mutating rules fail instead of leaking into the next call", async () => {
    const { exported } = await load(
      entry(`export default { bump(s) { s.n++; return s.n; }, read(s) { return s.n; } };`),
    );
    const api = exported as { bump(s: unknown): number; read(s: unknown): number };
    const err = await sandboxError(() => api.bump(bigState(1)));
    expect(err.message).toContain("TypeError");
    expect(api.read(bigState(1))).toBe(1);
  });
});

describe("shared modules", () => {
  test("the sandbox provides the host's core modules and nothing that needs Vue", async () => {
    const ids = [
      "@engine/sdk",
      "@engine/sdk/extension/bundle",
      "@engine/sdk/helpers/ScenarioEngine",
      "@engine/sdk/prediction",
      "@engine/sdk/ui/GameUI",
      "@engine/sdk/ui/board",
      "zod",
      "@engine/sdk/ui",
      "vue",
      "three",
    ];
    const { exported } = await load(
      entry(`
        const ids = ${JSON.stringify(ids)};
        const out = {};
        for (const id of ids) {
          try { const m = await globalThis.__UGE_SHARED__.import(id); out[id] = Object.keys(m).length > 0; }
          catch (e) { out[id] = String(e.message); }
        }
        export default out;
      `),
    );
    const result = exported as Record<string, unknown>;
    for (const id of ids.slice(0, 8)) expect(result[id]).toBe(true);
    expect(result.vue).toContain('does not provide "vue"');
    expect(result.three).toContain('does not provide "three"');
  });
});
