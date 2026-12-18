import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { writePrivate } from "./config.ts";

/** One finished piece of work: its size (characters, seconds of audio) and how long it took in milliseconds. */
export type Sample = [size: number, ms: number];
type Samples = Record<string, Sample[]>;

/** Remembers how long work took on this computer, so later jobs can estimate their total time. */
export interface RateBook {
  /**
   * Expected milliseconds for pieces of work of these sizes, or null when this kind was never measured.
   * `fixedSize` is the cost every piece has whatever its size, as a size. It matters only until runs show the real one.
   */
  estimate(key: string, sizes: number[], fixedSize: number): number | null;
  record(key: string, size: number, ms: number): void;
}

/** Old runs are dropped: speed changes with the model settings and the load. */
const KEPT_SAMPLES = 12;

const mean = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;

/** Least-squares line through the samples and one assumed point, the cost of a piece of size 0. */
function fit(samples: Sample[], fixedSize: number): (size: number) => number {
  const meanSize = mean(samples.map(([size]) => size));
  const meanMs = mean(samples.map(([, ms]) => ms));
  const points: Sample[] = [[0, (meanMs * fixedSize) / (meanSize + fixedSize)], ...samples];
  const x = mean(points.map(([size]) => size));
  const y = mean(points.map(([, ms]) => ms));
  const slope =
    points.reduce((total, [size, ms]) => total + (size - x) * (ms - y), 0) /
    points.reduce((total, [size]) => total + (size - x) ** 2, 0);
  // Reasoning models can take longer on a short text than on a long one: then size says nothing.
  if (slope <= 0) return () => meanMs;
  return (size) => Math.max(0, y + slope * (size - x));
}

export function createRateBook(initial: Samples = {}, onChange?: (samples: Samples) => void): RateBook {
  const book = new Map(Object.entries(initial));
  return {
    estimate(key, sizes, fixedSize) {
      const samples = book.get(key);
      if (!samples?.length) return null;
      const expected = fit(samples, fixedSize);
      return sizes.reduce((total, size) => total + expected(size), 0);
    },
    record(key, size, ms) {
      if (!(size > 0) || !(ms >= 0)) return;
      book.set(key, [...(book.get(key) ?? []), [size, ms] satisfies Sample].slice(-KEPT_SAMPLES));
      onChange?.(Object.fromEntries(book));
    },
  };
}

const isSample = (value: unknown): value is Sample =>
  Array.isArray(value) && value.length === 2 && Number.isFinite(value[0]) && value[0] > 0 && Number.isFinite(value[1]) && value[1] >= 0;

export async function openRateBook(file: string): Promise<RateBook> {
  const initial: Samples = {};
  try {
    const stored: unknown = JSON.parse(await readFile(file, "utf8"));
    for (const [key, samples] of Object.entries(stored && typeof stored === "object" ? stored : {})) {
      if (Array.isArray(samples)) initial[key] = samples.filter(isSample);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error(`[rates] Ignoring unreadable ${file}: ${(error as Error).message}`);
    }
  }
  let writing = Promise.resolve();
  return createRateBook(initial, (samples) => {
    writing = writing
      .then(async () => {
        await mkdir(dirname(file), { recursive: true, mode: 0o700 });
        await writePrivate(file, `${JSON.stringify(samples)}\n`);
      })
      .catch((error: Error) => console.error(`[rates] Could not write ${file}: ${error.message}`));
  });
}
