import { describe, expect, test } from "bun:test";
import {
  parseRepositoryIndex,
  REPOSITORY_FORMAT,
  resolveRepositoryUrl,
} from "@engine/sdk/extension/repository";

const SHA = "a".repeat(64);

const index = (over: Record<string, unknown> = {}, version: Record<string, unknown> = {}) => ({
  format: REPOSITORY_FORMAT,
  name: "Test repository",
  extensions: [
    {
      id: "@test/foo",
      versions: [
        {
          version: "1.0.0",
          sdk: "0.1.15",
          url: "foo-1.0.0.ugex",
          sha256: SHA,
          size: 100,
          games: [{ type: "foo", version: "1.0.0", name: "Foo" }],
          ...version,
        },
      ],
    },
  ],
  ...over,
});

describe("parseRepositoryIndex", () => {
  test("正しいカタログを読み、知らない項目は落とす", () => {
    const parsed = parseRepositoryIndex({
      ...index(),
      extra: true,
      extensions: [
        {
          ...index().extensions[0],
          tags: ["party"],
          homepage: "https://example.com",
          unknown: 1,
        },
      ],
    });
    expect(parsed).toEqual({
      format: 1,
      name: "Test repository",
      extensions: [
        {
          id: "@test/foo",
          homepage: "https://example.com",
          tags: ["party"],
          versions: [
            {
              version: "1.0.0",
              sdk: "0.1.15",
              url: "foo-1.0.0.ugex",
              sha256: SHA,
              size: 100,
              games: [{ type: "foo", version: "1.0.0", name: "Foo" }],
            },
          ],
        },
      ],
    });
  });

  test("ゲームの説明・人数・ロケールごとの文言を読む", () => {
    const parsed = parseRepositoryIndex(
      index(
        {},
        {
          games: [
            {
              type: "foo",
              version: "1.0.0",
              name: "Foo",
              emoji: "🎲",
              minPlayers: 2,
              maxPlayers: 4,
              messages: { ja: { name: "ふー", description: "説明" } },
            },
          ],
        },
      ),
    );
    expect(parsed.extensions[0]!.versions[0]!.games[0]).toEqual({
      type: "foo",
      version: "1.0.0",
      name: "Foo",
      emoji: "🎲",
      minPlayers: 2,
      maxPlayers: 4,
      messages: { ja: { name: "ふー", description: "説明" } },
    });
  });

  test("形式・URL・ハッシュ・重複が不正なら断る", () => {
    expect(() => parseRepositoryIndex(index({ format: 2 }))).toThrow(/format/);
    expect(() => parseRepositoryIndex(index({}, { url: "file:///etc/passwd" }))).toThrow(/url/);
    expect(() => parseRepositoryIndex(index({}, { url: "javascript:alert(1)" }))).toThrow(/url/);
    expect(() => parseRepositoryIndex(index({}, { sha256: "xyz" }))).toThrow(/sha256/);
    expect(() => parseRepositoryIndex(index({}, { version: "latest" }))).toThrow(/semver/);
    expect(() => parseRepositoryIndex(index({}, { games: [] }))).toThrow(/games/);
    const ext = index().extensions[0]!;
    expect(() => parseRepositoryIndex(index({ extensions: [ext, ext] }))).toThrow(/twice/);
    expect(() =>
      parseRepositoryIndex(index({ extensions: [{ ...ext, homepage: "javascript:x" }] })),
    ).toThrow(/homepage/);
  });
});

describe("resolveRepositoryUrl", () => {
  test("相対 URL はカタログの場所から解決し、http(s) 以外は断る", () => {
    expect(resolveRepositoryUrl("https://example.com/repo/uge-repository.json", "a.ugex")).toBe(
      "https://example.com/repo/a.ugex",
    );
    expect(
      resolveRepositoryUrl("https://example.com/repo/index.json", "https://cdn.example.com/a.ugex"),
    ).toBe("https://cdn.example.com/a.ugex");
    expect(() => resolveRepositoryUrl("https://example.com/", "ftp://example.com/a")).toThrow();
  });
});
