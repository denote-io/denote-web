import { describe, expect, it, vi } from "vitest";
import { CompanionError, createCompanionClient } from "./companion.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("companion client", () => {
  it("sends the token and JSON bodies to localhost", async () => {
    const fetcher = vi.fn(async () => json({ id: "job" }, 202));
    const client = createCompanionClient(47600, "mock-token", fetcher as unknown as typeof fetch);
    await client.startJob({ kind: "video", videoId: "abcDEF12345", templateName: "T", prompt: "p", language: null, summaryLanguage: "it", saveToVault: true, includeTranscript: true });
    expect(fetcher).toHaveBeenCalledWith("http://127.0.0.1:47600/jobs", {
      method: "POST",
      headers: { Authorization: "Bearer mock-token", "Content-Type": "application/json" },
      body: expect.stringContaining('"videoId":"abcDEF12345"'),
    });
  });

  it("sends the read-later queue to be written as a note", async () => {
    const fetcher = vi.fn(async () => json({ notePath: "/mock/vault/denote-web/read-later/read-later-2026-03-04.md" }, 201));
    const client = createCompanionClient(47600, "mock-token", fetcher as unknown as typeof fetch);
    const items = [{ url: "https://mock.example/a", title: "Mock A", kind: "page" as const, addedAt: 1_000, read: false }];
    expect(await client.saveQueue(items)).toEqual({ notePath: "/mock/vault/denote-web/read-later/read-later-2026-03-04.md" });
    expect(fetcher).toHaveBeenCalledWith("http://127.0.0.1:47600/library/read-later", {
      method: "POST",
      headers: { Authorization: "Bearer mock-token", "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
  });

  it("encodes query parameters and omits empty ones", async () => {
    const fetcher = vi.fn(async () => json({ libraryPath: "/mock", entries: [] }));
    const client = createCompanionClient(47600, "t", fetcher as unknown as typeof fetch);
    await client.library({ q: "a b&c", videoId: undefined });
    await client.library({});
    await client.note("Mock Channel/Note [id].md");
    expect(fetcher.mock.calls.map((call) => (call as unknown[])[0])).toEqual([
      "http://127.0.0.1:47600/library?q=a+b%26c",
      "http://127.0.0.1:47600/library",
      "http://127.0.0.1:47600/library/note?path=Mock+Channel%2FNote+%5Bid%5D.md",
    ]);
  });

  it("classifies failures", async () => {
    const offline = createCompanionClient(47600, "t", (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch);
    await expect(offline.status()).rejects.toMatchObject({ kind: "offline", message: expect.stringContaining("npm run companion") });

    const unauthorized = createCompanionClient(47600, "t", (async () => json({ error: "bad token" }, 401)) as unknown as typeof fetch);
    await expect(unauthorized.status()).rejects.toMatchObject({ kind: "unauthorized", message: "bad token" });

    const broken = createCompanionClient(47600, "t", (async () => new Response("oops", { status: 500 })) as unknown as typeof fetch);
    const error = await broken.status().catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(CompanionError);
    expect(error).toMatchObject({ kind: "request", message: "The companion answered 500." });
  });
});
