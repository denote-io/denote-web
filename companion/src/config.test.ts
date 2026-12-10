import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG, homeDir, libraryPath, loadOrCreateToken, normalizeConfig, openConfigStore } from "./config.ts";

describe("normalizeConfig", () => {
  it("fills defaults", () => {
    expect(normalizeConfig({})).toEqual(DEFAULT_CONFIG);
    expect(normalizeConfig(null)).toEqual(DEFAULT_CONFIG);
  });

  it("merges a partial update over the current config", () => {
    const base = normalizeConfig({ vaultPath: "/mock/vault", llm: { model: "mock-llama" } });
    const next = normalizeConfig({ llm: { baseUrl: "http://127.0.0.1:11434/" } }, base);
    expect(next.vaultPath).toBe("/mock/vault");
    expect(next.llm).toMatchObject({ model: "mock-llama", baseUrl: "http://127.0.0.1:11434" });
  });

  it.each([
    [{ vaultPath: "relative/vault" }, /absolute/],
    [{ libraryFolder: "../outside" }, /inside the vault/],
    [{ libraryFolder: "/abs" }, /inside the vault/],
    [{ llm: { provider: "cloud" } }, /llm.provider/],
    [{ llm: { baseUrl: "file:///etc/passwd" } }, /http or https/],
    [{ llm: { contextChars: 10 } }, /contextChars/],
    [{ whisper: { backend: "magic" } }, /whisper.backend/],
    [{ vaultPath: 42 }, /must be a string/],
  ])("rejects %j", (input, message) => {
    expect(() => normalizeConfig(input)).toThrow(message);
  });
});

describe("paths", () => {
  it("resolves the home directory from the environment", () => {
    expect(homeDir({ DENOTE_WEB_HOME: "/mock/home" })).toBe("/mock/home");
    expect(homeDir({ XDG_CONFIG_HOME: "/mock/xdg" })).toBe(join("/mock/xdg", "denote-web"));
  });

  it("puts the library in the vault when one is set", () => {
    expect(libraryPath(DEFAULT_CONFIG, "/mock/home")).toBe(join("/mock/home", "library"));
    expect(libraryPath({ ...DEFAULT_CONFIG, vaultPath: "/mock/vault" }, "/mock/home")).toBe(join("/mock/vault", "Denote Web"));
  });
});

describe("store", () => {
  let home: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "denote-web-test-"));
  });
  afterEach(() => rm(home, { recursive: true, force: true }));

  it("persists updates and keeps the previous config on invalid input", async () => {
    const store = await openConfigStore(home);
    await store.update({ vaultPath: "/mock/vault" });
    await expect(store.update({ libraryFolder: "../x" })).rejects.toThrow(/inside the vault/);
    expect(store.get().libraryFolder).toBe("Denote Web");
    expect((await openConfigStore(home)).get().vaultPath).toBe("/mock/vault");
  });

  it("starts from defaults when the file is corrupt", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await writeFile(join(home, "config.json"), "{ nope");
    expect((await openConfigStore(home)).get()).toEqual(DEFAULT_CONFIG);
    expect(error).toHaveBeenCalledOnce();
  });

  it("creates a private token once", async () => {
    const token = await loadOrCreateToken(home);
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(await loadOrCreateToken(home)).toBe(token);
    expect((await readFile(join(home, "token"), "utf8")).trim()).toBe(token);
    if (process.platform !== "win32") expect((await stat(join(home, "token"))).mode & 0o777).toBe(0o600);
  });
});
