import { LANGUAGES, type SummaryLanguage, type TranscriptLanguage } from "../../../shared/languages.ts";

interface Props {
  summaryLanguage: SummaryLanguage;
  onSummaryLanguage: (value: SummaryLanguage) => void;
  /** Videos only: pages and PDFs have no transcript to pick. */
  transcript?: { value: TranscriptLanguage; onChange: (value: TranscriptLanguage) => void };
  /** What "same language" follows: the video or the document. */
  sourceNoun?: string;
}

export function LanguageFields({ summaryLanguage, onSummaryLanguage, transcript, sourceNoun = "video" }: Props) {
  return (
    <div className="row" style={{ alignItems: "flex-start" }}>
      <label className="field grow">
        <span>Summary language</span>
        <select
          className="select"
          value={summaryLanguage}
          onChange={(event) => onSummaryLanguage(event.target.value as SummaryLanguage)}
        >
          {LANGUAGES.map((language) => (
            <option key={language.code} value={language.code}>
              {language.name}
            </option>
          ))}
          <option value="video">Same as the {sourceNoun}</option>
        </select>
      </label>
      {transcript && (
        <label className="field grow">
          <span>Transcript language</span>
          <select
            className="select"
            value={transcript.value}
            onChange={(event) => transcript.onChange(event.target.value as TranscriptLanguage)}
          >
            <option value="">Same as the video</option>
            {LANGUAGES.map((language) => (
              <option key={language.code} value={language.code}>
                {language.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
