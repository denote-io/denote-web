import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { writePrivate } from "./config.ts";

/** Remembers how long one unit of work takes on this computer, so later jobs can estimate their total time. */
export interface RateBook {
  /** Milliseconds per unit, or null when this kind of work was never measured. */
  get(key: string): number | null;
  record(key: string, units: number, ms: number): void;
}

/** Recent runs weigh more: speed changes with the model settings and the load. */
const NEWEST_WEIGHT = 0.5;

export function createRateBook(initial: Record<string, number> = {}, onChange?: (rates: Record<string, number>) => void): RateBook {
  const rates = new Map(Object.entries(initial));
  return {
    get: (key) => rates.get(key) ?? null,
    record(key, units, ms) {
      if (!(units > 0) || !(ms >= 0)) return;
      const previous = rates.get(key);
      const rate = ms / units;
      rates.set(key, previous === undefined ? rate : previous * (1 - NEWEST_WEIGHT) + rate * NEWEST_WEIGHT);
      onChange?.(Object.fromEntries(rates));
    },
  };
}

export async function openRateBook(file: string): Promise<RateBook> {
  let initial: Record<string, number> = {};
  try {
    const stored: unknown = JSON.parse(await readFile(file, "utf8"));
    initial = Object.fromEntries(
      Object.entries(stored && typeof stored === "object" ? stored : {}).filter(
        (entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]) && entry[1] >= 0,
      ),
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error(`[rates] Ignoring unreadable ${file}: ${(error as Error).message}`);
    }
  }
  let writing = Promise.resolve();
  return createRateBook(initial, (rates) => {
    writing = writing
      .then(async () => {
        await mkdir(dirname(file), { recursive: true, mode: 0o700 });
        await writePrivate(file, `${JSON.stringify(rates, null, 2)}\n`);
      })
      .catch((error: Error) => console.error(`[rates] Could not write ${file}: ${error.message}`));
  });
}
