import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRateBook, openRateBook } from "./rates.ts";

describe("createRateBook", () => {
  it("averages runs and ignores meaningless ones", () => {
    const rates = createRateBook();
    expect(rates.get("model:mock")).toBeNull();
    rates.record("model:mock", 0, 100);
    expect(rates.get("model:mock")).toBeNull();
    rates.record("model:mock", 10, 100);
    expect(rates.get("model:mock")).toBe(10);
    rates.record("model:mock", 10, 200);
    expect(rates.get("model:mock")).toBe(15);
  });
});

describe("openRateBook", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "denote-web-test-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("remembers rates across restarts", async () => {
    const file = join(dir, "rates.json");
    (await openRateBook(file)).record("whisper", 2, 10);
    await vi.waitFor(async () => expect((await openRateBook(file)).get("whisper")).toBe(5));
  });

  it("starts empty when the file is broken", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const file = join(dir, "rates.json");
    await writeFile(file, "not json");
    expect((await openRateBook(file)).get("whisper")).toBeNull();
    expect(error).toHaveBeenCalledOnce();
    await writeFile(file, '{"whisper": "fast", "model:m": 3}');
    const rates = await openRateBook(file);
    expect([rates.get("whisper"), rates.get("model:m")]).toEqual([null, 3]);
    error.mockRestore();
  });
});
