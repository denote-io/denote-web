import type { JobSnapshot } from "../../shared/types.ts";
import { formatTimestamp } from "../../shared/youtube.ts";

const clock = (ms: number) => formatTimestamp(ms / 1000);

/** One line on how long the job has taken and is expected to take, from its start. */
export function jobTiming(job: JobSnapshot, now: number): string {
  const elapsed = (job.finishedAt ?? now) - job.startedAt;
  if (job.state === "done") return `Total time ${clock(elapsed)}`;
  if (job.state !== "running") return `Stopped after ${clock(elapsed)}`;
  const total = job.estimatedTotalMs;
  if (total === null) return `Elapsed ${clock(elapsed)} · total time not known yet`;
  return elapsed > total
    ? `Elapsed ${clock(elapsed)} · longer than the estimated ${clock(total)}`
    : `Elapsed ${clock(elapsed)} · about ${clock(total)} in total`;
}
