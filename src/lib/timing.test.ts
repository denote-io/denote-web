import { describe, expect, it } from "vitest";
import type { JobSnapshot } from "../../shared/types.ts";
import { jobTiming } from "./timing.ts";

const job = (overrides: Partial<JobSnapshot>): JobSnapshot => ({
  id: "mock",
  state: "running",
  steps: [],
  error: null,
  result: null,
  startedAt: 1_000_000,
  finishedAt: null,
  estimatedTotalMs: null,
  ...overrides,
});

describe("jobTiming", () => {
  it.each([
    [{}, "Elapsed 1:30 · total time not known yet"],
    [{ estimatedTotalMs: 540_000 }, "Elapsed 1:30 · about 9:00 in total"],
    [{ estimatedTotalMs: 60_000 }, "Elapsed 1:30 · longer than the estimated 1:00"],
    [{ state: "done", finishedAt: 1_065_000, estimatedTotalMs: 540_000 }, "Total time 1:05"],
    [{ state: "failed", finishedAt: 1_005_000 }, "Stopped after 0:05"],
    [{ state: "cancelled", finishedAt: 1_005_000 }, "Stopped after 0:05"],
  ] as [Partial<JobSnapshot>, string][])("%j reads %s", (overrides, text) => {
    expect(jobTiming(job(overrides), 1_090_000)).toBe(text);
  });
});
