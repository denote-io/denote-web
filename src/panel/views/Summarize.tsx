import { Check, Circle, CircleSlash, Copy, ExternalLink, LoaderCircle, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { languageName } from "../../../shared/languages.ts";
import { normalizeChannelKey, resolveTemplate } from "../../../shared/templates.ts";
import type { JobSnapshot, JobStep, LibraryEntry } from "../../../shared/types.ts";
import { formatTimestamp, watchUrl } from "../../../shared/youtube.ts";
import type { CompanionClient } from "../../lib/companion.ts";
import type { ExtensionSettings } from "../../lib/settings.ts";
import { denoteLink, type PageVideo } from "../../lib/video.ts";
import type { Connection } from "../App.tsx";
import { LanguageFields } from "../components/LanguageFields.tsx";
import { Markdown } from "../components/Markdown.tsx";

interface Props {
  settings: ExtensionSettings;
  updateSettings: (next: ExtensionSettings) => Promise<void>;
  client: CompanionClient;
  connection: Connection;
  video: PageVideo | null;
  onOpenNote: (path: string) => void;
  onOpenSettings: () => void;
}

const STEP_LABELS: Record<JobStep["id"], string> = {
  metadata: "Read video",
  transcript: "Get transcript",
  summary: "Summarize locally",
  save: "Save to library",
};

const jobKey = (videoId: string) => `job:${videoId}`;

function StepIcon({ state }: { state: JobStep["state"] }) {
  if (state === "running") return <LoaderCircle size={14} className="spin" aria-hidden="true" />;
  if (state === "done") return <Check size={14} aria-hidden="true" />;
  if (state === "failed") return <X size={14} aria-hidden="true" />;
  if (state === "skipped") return <CircleSlash size={14} aria-hidden="true" />;
  return <Circle size={14} aria-hidden="true" />;
}

export function Summarize({ settings, updateSettings, client, connection, video, onOpenNote, onOpenSettings }: Props) {
  const [overrideId, setOverrideId] = useState<string | null>(null);
  const [language, setLanguage] = useState(settings.language);
  const [summaryLanguage, setSummaryLanguage] = useState(settings.summaryLanguage);
  const [saveToVault, setSaveToVault] = useState(settings.saveToVault);
  const [job, setJob] = useState<JobSnapshot | null>(null);
  const [error, setError] = useState("");
  const [existing, setExisting] = useState<LibraryEntry[]>([]);
  const [copied, setCopied] = useState(false);

  const videoId = video?.id ?? null;
  const connected = connection.state === "ok";

  useEffect(() => {
    setJob(null);
    setError("");
    setOverrideId(null);
    setExisting([]);
    if (!videoId || !connected) return;
    let disposed = false;
    const resume = async () => {
      try {
        const stored = await chrome.storage.session.get(jobKey(videoId));
        const id = stored[jobKey(videoId)];
        if (typeof id === "string") {
          const snapshot = await client.getJob(id);
          if (!disposed) setJob(snapshot);
        }
      } catch {
        await chrome.storage.session.remove(jobKey(videoId));
      }
      try {
        const { entries } = await client.library({ videoId });
        if (!disposed) setExisting(entries);
      } catch (cause) {
        console.warn("[denote-web] Could not check the library:", cause);
      }
    };
    void resume();
    return () => {
      disposed = true;
    };
  }, [videoId, connected, client]);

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

  const start = useCallback(async () => {
    if (!video) return;
    setError("");
    const template = resolveTemplate(settings.templates, video.channelUrl || null, overrideId);
    try {
      const snapshot = await client.startJob({
        videoId: video.id,
        templateName: template.name,
        prompt: template.prompt,
        language: language || null,
        summaryLanguage: summaryLanguage === "video" ? null : summaryLanguage,
        saveToVault,
      });
      await chrome.storage.session.set({ [jobKey(video.id)]: snapshot.id });
      setJob(snapshot);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }, [video, settings.templates, overrideId, client, language, summaryLanguage, saveToVault]);

  if (!video) {
    return (
      <div className="empty">
        <p className="empty-title">Open a YouTube video</p>
        <p>This panel works on YouTube video pages. Your saved notes are always in the Library tab.</p>
      </div>
    );
  }

  const channelKey = video.channelUrl ? normalizeChannelKey(video.channelUrl) : null;
  const channelTemplateId = channelKey ? settings.templates.channelTemplates[channelKey] : undefined;
  const selected = resolveTemplate(settings.templates, video.channelUrl || null, overrideId);
  const origin = overrideId
    ? "Just this time"
    : channelTemplateId === selected.id
      ? "Channel default"
      : "Global default";

  const setChannelDefault = (templateId: string | null) => {
    if (!channelKey) return;
    const channelTemplates = { ...settings.templates.channelTemplates };
    if (templateId) channelTemplates[channelKey] = templateId;
    else delete channelTemplates[channelKey];
    void updateSettings({ ...settings, templates: { ...settings.templates, channelTemplates } });
    setOverrideId(null);
  };

  const result = job?.state === "done" ? job.result : null;
  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.summary);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (cause) {
      setError(`Could not copy: ${(cause as Error).message}`);
    }
  };

  return (
    <>
      <section className="section">
        <h1 className="video-title">{video.title || "YouTube video"}</h1>
        <p className="meta">
          {video.channel || "Loading channel"} · <code>{video.id}</code>
        </p>
      </section>

      {!connected && (
        <section className="section">
          <p className="notice" data-tone="error">
            {connection.message || "Checking the companion…"}
          </p>
          <button type="button" className="btn" onClick={onOpenSettings}>
            Open settings
          </button>
        </section>
      )}

      {connected && !job && (
        <section className="section">
          {existing.length > 0 && (
            <p className="notice" data-tone="ok">
              Already in your library:{" "}
              {existing.map((entry) => (
                <button key={entry.path} type="button" className="btn btn-ghost" onClick={() => onOpenNote(entry.path)}>
                  {entry.template || "note"}
                </button>
              ))}
            </p>
          )}
          <label className="field">
            <span>
              Template <span className="chip">{origin}</span>
            </span>
            <select
              className="select"
              value={selected.id}
              onChange={(event) => setOverrideId(event.target.value)}
            >
              {settings.templates.templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </select>
          </label>
          {channelKey && (
            <div className="row" style={{ marginBottom: 10 }}>
              {channelTemplateId !== selected.id && (
                <button type="button" className="btn btn-ghost" onClick={() => setChannelDefault(selected.id)}>
                  Always use for {video.channel || "this channel"}
                </button>
              )}
              {channelTemplateId && (
                <button type="button" className="btn btn-ghost" onClick={() => setChannelDefault(null)}>
                  Clear channel default
                </button>
              )}
            </div>
          )}
          <LanguageFields
            summaryLanguage={summaryLanguage}
            transcriptLanguage={language}
            onSummaryLanguage={setSummaryLanguage}
            onTranscriptLanguage={setLanguage}
          />
          <label className="check">
            <input type="checkbox" checked={saveToVault} onChange={(event) => setSaveToVault(event.target.checked)} />
            Save note to library
          </label>
          {saveToVault && (
            <p className="hint" style={{ margin: "-6px 0 10px", overflowWrap: "anywhere" }}>
              {connection.status?.libraryPath}
            </p>
          )}
          {error && (
            <p className="notice" data-tone="error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="btn btn-primary" onClick={() => void start()}>
            Summarize video
          </button>
        </section>
      )}

      {job && (
        <section className="section" aria-live="polite">
          <h2 className="section-title">Progress</h2>
          <ol className="steps">
            {job.steps.map((step) => (
              <li key={step.id} className="step" data-state={step.state}>
                <StepIcon state={step.state} />
                <span>
                  {STEP_LABELS[step.id]}
                  {step.detail && <span className="step-detail">{step.detail}</span>}
                </span>
              </li>
            ))}
          </ol>
          <div className="row" style={{ marginTop: 10 }}>
            {running ? (
              <button type="button" className="btn btn-danger" onClick={() => void client.cancelJob(job.id).catch(() => undefined)}>
                Cancel
              </button>
            ) : (
              <button type="button" className="btn" onClick={() => setJob(null)}>
                {result ? "New summary" : "Try again"}
              </button>
            )}
          </div>
        </section>
      )}

      {result && (
        <>
          <section className="section">
            <div className="row" style={{ marginBottom: 10 }}>
              <span className="chip">{result.templateName}</span>
              <span className="meta grow">
                {result.model} · {result.transcriptSource}
                {result.transcriptLanguage ? ` (${result.transcriptLanguage})` : ""}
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
          <section className="section">
            <details className="transcript">
              <summary>Transcript ({result.transcript.length} lines)</summary>
              <div className="transcript-body">
                {result.transcript.map((segment, index) => (
                  <p key={`${segment.start}-${index}`}>
                    <a href={watchUrl(result.video.id, segment.start)} target="_blank" rel="noreferrer noopener">
                      {formatTimestamp(segment.start)}
                    </a>{" "}
                    {segment.text}
                  </p>
                ))}
              </div>
            </details>
          </section>
        </>
      )}
    </>
  );
}
