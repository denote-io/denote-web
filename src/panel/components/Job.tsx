import { Check, Circle, CircleSlash, Copy, ExternalLink, LoaderCircle, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { languageName } from "../../../shared/languages.ts";
import type { JobResult, JobSnapshot, JobStep, SummarizeRequest } from "../../../shared/types.ts";
import type { CompanionClient } from "../../lib/companion.ts";
import { jobTiming } from "../../lib/timing.ts";
import { denoteLink } from "../../lib/video.ts";
import { Markdown } from "./Markdown.tsx";

/** Tracks the job for one source (video id or URL) across panel reloads. */
export function useJob(sourceKey: string | null, client: CompanionClient, connected: boolean) {
  const [job, setJob] = useState<JobSnapshot | null>(null);
  const [error, setError] = useState("");
  const storageKey = sourceKey ? `job:${sourceKey}` : null;

  useEffect(() => {
    setJob(null);
    setError("");
    if (!storageKey || !connected) return;
    let disposed = false;
    void (async () => {
      try {
        const stored = await chrome.storage.session.get(storageKey);
        const id = stored[storageKey];
        if (typeof id === "string") {
          const snapshot = await client.getJob(id);
          if (!disposed) setJob(snapshot);
        }
      } catch {
        await chrome.storage.session.remove(storageKey);
      }
    })();
    return () => {
      disposed = true;
    };
  }, [storageKey, connected, client]);

  const running = job?.state === "running";
  const jobId = job?.id;
  useEffect(() => {
    if (!running || !jobId) return;
    const timer = setInterval(() => {
      client.getJob(jobId).then(setJob, (cause: Error) => {
        setError(cause.message);
        setJob(null);
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [running, jobId, client]);

  const start = useCallback(
    async (request: SummarizeRequest) => {
      setError("");
      try {
        const snapshot = await client.startJob(request);
        if (storageKey) await chrome.storage.session.set({ [storageKey]: snapshot.id });
        setJob(snapshot);
      } catch (cause) {
        setError((cause as Error).message);
      }
    },
    [client, storageKey],
  );

  return { job, setJob, error, setError, start };
}

function StepIcon({ state }: { state: JobStep["state"] }) {
  if (state === "running") return <LoaderCircle size={14} className="spin" aria-hidden="true" />;
  if (state === "done") return <Check size={14} aria-hidden="true" />;
  if (state === "failed") return <X size={14} aria-hidden="true" />;
  if (state === "skipped") return <CircleSlash size={14} aria-hidden="true" />;
  return <Circle size={14} aria-hidden="true" />;
}

export function JobProgress({
  job,
  labels,
  onCancel,
  onReset,
}: {
  job: JobSnapshot;
  labels: Record<JobStep["id"], string>;
  onCancel: () => void;
  onReset: () => void;
}) {
  return (
    <section className="section" aria-live="polite">
      <h2 className="section-title">Progress</h2>
      <ol className="steps">
        {job.steps.map((step) => (
          <li key={step.id} className="step" data-state={step.state}>
            <StepIcon state={step.state} />
            <span>
              {labels[step.id]}
              {step.detail && <span className="step-detail">{step.detail}</span>}
            </span>
          </li>
        ))}
      </ol>
      {/* The panel polls every second, which keeps this ticking. The timer role is not announced on each tick. */}
      <p className="meta" role="timer">
        {jobTiming(job, Date.now())}
      </p>
      <div className="row" style={{ marginTop: 10 }}>
        {job.state === "running" ? (
          <button type="button" className="btn btn-danger" onClick={onCancel}>
            Cancel
          </button>
        ) : (
          <button type="button" className="btn" onClick={onReset}>
            {job.state === "done" ? "New summary" : "Try again"}
          </button>
        )}
      </div>
    </section>
  );
}

export function SummaryResult({ result, meta, onError }: { result: JobResult; meta: string; onError: (message: string) => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(result.summary);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (cause) {
      onError(`Could not copy: ${(cause as Error).message}`);
    }
  };
  return (
    <section className="section">
      <div className="row" style={{ marginBottom: 10 }}>
        <span className="chip">{result.templateName}</span>
        <span className="meta grow">
          {result.model} · {meta}
          {result.summaryLanguage ? ` · summary in ${languageName(result.summaryLanguage)}` : ""}
        </span>
        <button type="button" className="btn" onClick={() => void copy()}>
          <Copy size={13} aria-hidden="true" />
          {copied ? "Copied" : "Copy"}
        </button>
        {result.notePath && (
          <a className="btn" href={denoteLink(result.notePath)}>
            <ExternalLink size={13} aria-hidden="true" />
            Open in Denote
          </a>
        )}
      </div>
      <Markdown source={result.summary} />
    </section>
  );
}
