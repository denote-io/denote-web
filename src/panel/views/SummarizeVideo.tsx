import { useEffect, useState } from "react";
import { resolveTemplate } from "../../../shared/templates.ts";
import type { JobStep, LibraryEntry } from "../../../shared/types.ts";
import { formatTimestamp, watchUrl } from "../../../shared/youtube.ts";
import type { PageVideo } from "../../lib/video.ts";
import { JobProgress, SummaryResult, useJob } from "../components/Job.tsx";
import { LanguageFields } from "../components/LanguageFields.tsx";
import { TemplatePicker } from "../components/TemplatePicker.tsx";
import { ExistingNotes, NoteOptions, type SummarizeProps } from "../components/SourceForm.tsx";

const STEP_LABELS: Record<JobStep["id"], string> = {
  metadata: "Read video",
  transcript: "Get transcript",
  summary: "Summarize",
  save: "Save to library",
};

export function SummarizeVideo({ video, ...props }: SummarizeProps & { video: PageVideo }) {
  const { settings, client, connection } = props;
  const [overrideId, setOverrideId] = useState<string | null>(null);
  const [language, setLanguage] = useState(settings.language);
  const [summaryLanguage, setSummaryLanguage] = useState(settings.summaryLanguage);
  const [saveToVault, setSaveToVault] = useState(settings.saveToVault);
  const [includeTranscript, setIncludeTranscript] = useState(settings.includeTranscript);
  const [existing, setExisting] = useState<LibraryEntry[]>([]);
  const connected = connection.state === "ok";
  const { job, setJob, error, setError, start } = useJob(video.id, client, connected);

  useEffect(() => {
    setOverrideId(null);
    setExisting([]);
    if (!connected) return;
    let disposed = false;
    client.library({ videoId: video.id }).then(
      ({ entries }) => !disposed && setExisting(entries),
      (cause: Error) => console.warn("[denote-web] Could not check the library:", cause),
    );
    return () => {
      disposed = true;
    };
  }, [video.id, connected, client]);

  const summarize = () => {
    const template = resolveTemplate(settings.templates, video.channelUrl || null, overrideId);
    void start({
      kind: "video",
      videoId: video.id,
      templateName: template.name,
      prompt: template.prompt,
      language: language || null,
      summaryLanguage: summaryLanguage === "video" ? null : summaryLanguage,
      saveToVault,
      includeTranscript,
    });
  };

  const result = job?.state === "done" && job.result?.kind === "video" ? job.result : null;

  return (
    <>
      <section className="section">
        <h1 className="video-title">{video.title || "YouTube video"}</h1>
        <p className="meta">
          {video.channel || "Loading channel"} · <code>{video.id}</code>
        </p>
      </section>

      {connected && !job && (
        <section className="section">
          <ExistingNotes entries={existing} onOpen={props.onOpenNote} />
          <TemplatePicker
            settings={settings}
            updateSettings={props.updateSettings}
            sourceUrl={video.channelUrl || null}
            sourceName={video.channel}
            noun="channel"
            overrideId={overrideId}
            onOverride={setOverrideId}
          />
          <LanguageFields
            summaryLanguage={summaryLanguage}
            onSummaryLanguage={setSummaryLanguage}
            transcript={{ value: language, onChange: setLanguage }}
          />
          <NoteOptions
            save={saveToVault}
            onSave={setSaveToVault}
            includeTranscript={includeTranscript}
            onIncludeTranscript={setIncludeTranscript}
            textLabel="transcript"
            libraryPath={connection.status?.libraryPath}
          />
          {error && (
            <p className="notice" data-tone="error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="btn btn-primary" onClick={summarize}>
            Summarize video
          </button>
        </section>
      )}

      {job && (
        <JobProgress
          job={job}
          labels={STEP_LABELS}
          onCancel={() => void client.cancelJob(job.id).catch(() => undefined)}
          onReset={() => setJob(null)}
        />
      )}

      {result && (
        <>
          <SummaryResult
            result={result}
            onError={setError}
            meta={`${result.transcriptSource}${result.transcriptLanguage ? ` (${result.transcriptLanguage})` : ""}`}
          />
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
