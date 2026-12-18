import { FileText, Globe } from "lucide-react";
import { useEffect, useState } from "react";
import { SOURCE_LABELS, resolveTemplate } from "../../../shared/templates.ts";
import type { JobStep, LibraryEntry } from "../../../shared/types.ts";
import { readTab, siteOf } from "../../lib/document.ts";
import { JobProgress, SummaryResult, useJob } from "../components/Job.tsx";
import { LanguageFields } from "../components/LanguageFields.tsx";
import { TemplatePicker } from "../components/TemplatePicker.tsx";
import { ExistingNotes, NoteOptions, type SummarizeProps } from "../components/SourceForm.tsx";

const STEP_LABELS: Record<JobStep["id"], string> = {
  metadata: "Connect to the model",
  transcript: "Read the text",
  summary: "Summarize",
  save: "Save to library",
};

interface Props extends SummarizeProps {
  tabId: number;
  url: string;
  title: string;
  pdf: boolean;
}

export function SummarizeDocument({ tabId, url, title, pdf, ...props }: Props) {
  const { settings, client, connection } = props;
  const [overrideId, setOverrideId] = useState<string | null>(null);
  const [summaryLanguage, setSummaryLanguage] = useState(settings.summaryLanguage);
  const [saveToVault, setSaveToVault] = useState(settings.saveToVault);
  const [includeTranscript, setIncludeTranscript] = useState(settings.includeTranscript);
  const [existing, setExisting] = useState<LibraryEntry[]>([]);
  const [reading, setReading] = useState(false);
  const connected = connection.state === "ok";
  const { job, setJob, error, setError, start } = useJob(url, client, connected);
  const { site, siteUrl } = siteOf(url);
  const noun = pdf ? "PDF" : "page";

  useEffect(() => {
    setOverrideId(null);
    setExisting([]);
    if (!connected) return;
    let disposed = false;
    client.library({ url }).then(
      ({ entries }) => !disposed && setExisting(entries),
      (cause: Error) => console.warn("[denote-web] Could not check the library:", cause),
    );
    return () => {
      disposed = true;
    };
  }, [url, connected, client]);

  const summarize = async () => {
    setError("");
    setReading(true);
    try {
      const { document, text } = await readTab(tabId, url, title);
      const template = resolveTemplate(settings.templates, document.siteUrl || null, overrideId);
      await start({
        kind: "document",
        document,
        text,
        templateName: template.name,
        prompt: template.prompt,
        summaryLanguage: summaryLanguage === "video" ? null : summaryLanguage,
        saveToVault,
        includeTranscript,
      });
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setReading(false);
    }
  };

  const result = job?.state === "done" && job.result && job.result.kind !== "video" ? job.result : null;
  const Icon = pdf ? FileText : Globe;

  return (
    <>
      <section className="section">
        <p className="meta source-kind">
          <Icon size={13} aria-hidden="true" />
          {pdf ? "PDF" : "Web page"} · {site}
        </p>
        <h1 className="video-title">{title || url}</h1>
      </section>

      {connected && !job && (
        <section className="section">
          <ExistingNotes entries={existing} onOpen={props.onOpenNote} />
          <TemplatePicker
            settings={settings}
            updateSettings={props.updateSettings}
            sourceUrl={siteUrl || null}
            sourceName={site}
            noun="site"
            overrideId={overrideId}
            onOverride={setOverrideId}
          />
          <LanguageFields summaryLanguage={summaryLanguage} onSummaryLanguage={setSummaryLanguage} sourceNoun={noun} />
          <NoteOptions
            save={saveToVault}
            onSave={setSaveToVault}
            includeTranscript={includeTranscript}
            onIncludeTranscript={setIncludeTranscript}
            textLabel={`${noun} text`}
            libraryPath={connection.status?.libraryPath}
          />
          {error && (
            <p className="notice" data-tone="error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="btn btn-primary" disabled={reading} onClick={() => void summarize()}>
            {reading ? `Reading the ${noun}…` : `Summarize ${noun}`}
          </button>
          <p className="hint" style={{ marginTop: 8 }}>
            The {noun} is read in this browser{pdf ? "" : " in reader mode"}, then summarized by the companion.
          </p>
        </section>
      )}

      {job && (
        <JobProgress job={job} labels={STEP_LABELS} onCancel={() => void client.cancelJob(job.id).catch(() => undefined)} onReset={() => setJob(null)} />
      )}

      {result && (
        <>
          <SummaryResult result={result} onError={setError} meta={`${SOURCE_LABELS[result.kind]}, ${result.wordCount} words`} />
          <section className="section">
            <details className="transcript">
              <summary>Text ({result.wordCount} words)</summary>
              <div className="transcript-body">
                {result.text.split("\n\n").map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>
            </details>
          </section>
        </>
      )}
    </>
  );
}
