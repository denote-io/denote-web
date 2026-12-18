import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRateBook, openRateBook } from "./rates.ts";

describe("createRateBook", () => {
  it("knows nothing until something meaningful was measured", () => {
    const rates = createRateBook();
    rates.record("model:mock", 0, 100);
    expect(rates.estimate("model:mock", [10], 0)).toBeNull();
  });

  it("scales one measurement by size, on top of the assumed fixed cost", () => {
    const rates = createRateBook({ whisper: [[10, 100]], "model:mock": [[10, 100]] });
    expect(rates.estimate("whisper", [20], 0)).toBeCloseTo(200);
    expect(rates.estimate("model:mock", [10], 10)).toBeCloseTo(100);
    expect(rates.estimate("model:mock", [20, 20], 10)).toBeCloseTo(300);
  });

  it("ignores size when a reasoning model takes longer on shorter texts", () => {
    const rates = createRateBook();
    rates.record("model:mock", 24_000, 370_000);
    rates.record("model:mock", 1600, 613_000);
    expect(rates.estimate("model:mock", [20_000], 24_000)).toBeCloseTo(491_500);
  });

  it("learns that larger texts take longer and never goes below zero", () => {
    const rates = createRateBook({ "model:mock": [[1000, 1000], [20_000, 60_000], [24_000, 75_000]] });
    const at = (size: number) => rates.estimate("model:mock", [size], 0) ?? Number.NaN;
    expect(at(22_000)).toBeGreaterThan(55_000);
    expect(at(1000)).toBeLessThan(10_000);
    expect(at(1)).toBeGreaterThanOrEqual(0);
  });

  it("forgets old runs", () => {
    const rates = createRateBook();
    rates.record("whisper", 10, 1_000_000);
    for (let run = 0; run < 12; run++) rates.record("whisper", 10, 100);
    expect(rates.estimate("whisper", [10], 0)).toBeCloseTo(100);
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
    await vi.waitFor(async () => expect((await openRateBook(file)).estimate("whisper", [4], 0)).toBeCloseTo(20));
  });

  it("starts empty when the file is broken", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const file = join(dir, "rates.json");
    await writeFile(file, "not json");
    expect((await openRateBook(file)).estimate("whisper", [1], 0)).toBeNull();
    expect(error).toHaveBeenCalledOnce();
    await writeFile(file, '{"whisper": 38.2, "model:m": [[10, 100], ["x", 1], [5]]}');
    const rates = await openRateBook(file);
    expect(rates.estimate("whisper", [1], 0)).toBeNull();
    expect(rates.estimate("model:m", [10], 0)).toBeCloseTo(100);
    error.mockRestore();
  });
});
