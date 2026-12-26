import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMPANION_API_VERSION, type CompanionConfig, type JobSnapshot } from "../../shared/types.ts";
import { DEFAULT_CONFIG, normalizeConfig } from "./config.ts";
import type { JobManager } from "./jobs.ts";
import { createCompanionServer } from "./server.ts";

const TOKEN = "mock-token-0123456789-0123456789-0123456789";
const EXTENSION = `chrome-extension://${"a".repeat(32)}`;
const JOB_ID = "11111111-2222-3333-4444-555555555555";

describe("companion server", () => {
  let server: Server;
  let base: string;
  let config: CompanionConfig;
  let library: string;
  const snapshot: JobSnapshot = { id: JOB_ID, state: "running", steps: [], error: null, result: null, startedAt: 0, finishedAt: null, estimatedTotalMs: null };
  const jobs = {
    start: vi.fn(() => ({ snapshot, done: Promise.resolve() })),
    get: vi.fn((id: string) => (id === JOB_ID ? snapshot : null)),
    cancel: vi.fn((id: string) => id === JOB_ID),
  };

  const call = (path: string, init: RequestInit & { token?: string | null } = {}) => {
    const { token = TOKEN, headers, ...rest } = init;
    return fetch(`${base}${path}`, {
      ...rest,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    });
  };

  beforeEach(async () => {
    config = DEFAULT_CONFIG;
    library = "/mock/missing-library";
    vi.clearAllMocks();
    server = createCompanionServer({
      token: TOKEN,
      jobs: jobs as unknown as JobManager,
      getConfig: () => config,
      updateConfig: async (input) => (config = normalizeConfig(input, config)),
      libraryPath: () => library,
      now: () => new Date("2026-03-04T05:06:07Z"),
      status: async () => ({
        apiVersion: COMPANION_API_VERSION,
        version: "0.0.0-test",
        libraryPath: "/mock/missing-library",
        tools: [],
        llm: { available: false, provider: null, location: "local", baseUrl: null, models: [], detail: "mock" },
        whisper: { name: "whisper", available: false, detail: "mock" },
      }),
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => new Promise((resolve) => server.close(resolve)));

  it("answers health without a token and nothing else", async () => {
    expect(await (await call("/health", { token: null })).json()).toEqual({ ok: true, apiVersion: COMPANION_API_VERSION });
    expect((await call("/status", { token: null })).status).toBe(401);
    expect((await call("/status", { token: "wrong" })).status).toBe(401);
    expect((await call("/status")).status).toBe(200);
  });

  it("rejects web origins and unexpected hosts, allows the extension", async () => {
    expect((await call("/status", { headers: { Origin: "https://evil.example.test" } })).status).toBe(403);
    const allowed = await call("/status", { headers: { Origin: EXTENSION } });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("access-control-allow-origin")).toBe(EXTENSION);
    const preflight = await call("/jobs", { method: "OPTIONS", token: null, headers: { Origin: EXTENSION } });
    expect(preflight.status).toBe(204);
  });

  it("validates and starts jobs", async () => {
    const bad = await call("/jobs", { method: "POST", body: JSON.stringify({ videoId: "nope", prompt: "p" }) });
    expect(bad.status).toBe(400);
    expect(jobs.start).not.toHaveBeenCalled();

    const good = await call("/jobs", { method: "POST", body: JSON.stringify({ videoId: "abcDEF12345", prompt: "p" }) });
    expect(good.status).toBe(202);
    expect(jobs.start).toHaveBeenCalledWith(expect.objectContaining({ videoId: "abcDEF12345", saveToVault: true }));

    expect((await call("/jobs", { method: "POST", body: "{nope" })).status).toBe(400);
    expect((await call("/jobs", { method: "POST", body: "x".repeat(13_000_000) })).status).toBe(413);
    expect((await call("/config", { method: "PUT", body: "x".repeat(300_000) })).status).toBe(413);
  });

  it("reads and cancels jobs", async () => {
    expect(await (await call(`/jobs/${JOB_ID}`)).json()).toMatchObject({ id: JOB_ID });
    expect((await call("/jobs/00000000-0000-0000-0000-000000000000")).status).toBe(404);
    expect(await (await call(`/jobs/${JOB_ID}`, { method: "DELETE" })).json()).toEqual({ cancelled: true });
  });

  it("updates config and reports invalid values", async () => {
    const saved = await call("/config", { method: "PUT", body: JSON.stringify({ vaultPath: "/mock/vault" }) });
    expect(((await saved.json()) as CompanionConfig).vaultPath).toBe("/mock/vault");
    const invalid = await call("/config", { method: "PUT", body: JSON.stringify({ vaultPath: "relative" }) });
    expect(invalid.status).toBe(400);
    expect(((await invalid.json()) as { error: string }).error).toMatch(/absolute/);
    expect(((await (await call("/config")).json()) as CompanionConfig).vaultPath).toBe("/mock/vault");
  });

  it("serves the library and hides missing notes", async () => {
    expect(await (await call("/library?q=anything")).json()).toEqual({ libraryPath: "/mock/missing-library", entries: [] });
    expect((await call("/library/note?path=..%2F..%2Fetc%2Fpasswd")).status).toBe(404);
    expect((await call("/nope")).status).toBe(404);
  });

  it("writes the read-later queue as a checklist note and never replaces one", async () => {
    library = await mkdtemp(join(tmpdir(), "denote-web-test-"));
    try {
      const items = [
        { url: "https://mock.example/a", title: "Mock A", kind: "page", addedAt: 1_700_000_000_000, read: false },
        { url: "https://mock.example/b.pdf", title: "Mock B", kind: "pdf", addedAt: 1_700_000_000_000, read: true },
      ];
      const save = () => call("/library/read-later", { method: "POST", body: JSON.stringify({ items }) });
      const first = await save();
      expect(first.status).toBe(201);
      const notePath = join(library, "read-later", "read-later-2026-03-04.md");
      expect(await first.json()).toEqual({ notePath });
      const note = await readFile(notePath, "utf8");
      expect(note).toContain("- [ ] [Mock A](<https://mock.example/a>) · Page · mock.example · added 2023-11-14");
      expect(note).toContain("- [x] [Mock B](<https://mock.example/b.pdf>) · PDF · mock.example · added 2023-11-14");

      expect(await (await save()).json()).toEqual({ notePath: notePath.replace(/\.md$/, "-2.md") });
      expect(await readFile(notePath, "utf8")).toBe(note);

      const invalid = await call("/library/read-later", { method: "POST", body: JSON.stringify({ items: [{ url: "chrome://settings" }] }) });
      expect(invalid.status).toBe(400);
      expect(((await invalid.json()) as { error: string }).error).toMatch(/items\[0\]\.url/);
      expect((await call("/library/read-later", { method: "POST", token: null, body: JSON.stringify({ items }) })).status).toBe(401);
      expect(await readdir(join(library, "read-later"))).toHaveLength(2);
      // Queue notes are not summaries, so the library does not list them.
      expect(await (await call("/library")).json()).toEqual({ libraryPath: library, entries: [] });
    } finally {
      await rm(library, { recursive: true, force: true });
    }
  });
});
