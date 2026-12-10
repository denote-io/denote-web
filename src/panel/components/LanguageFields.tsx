import { LANGUAGES, type SummaryLanguage, type TranscriptLanguage } from "../../../shared/languages.ts";

interface Props {
  summaryLanguage: SummaryLanguage;
  transcriptLanguage: TranscriptLanguage;
  onSummaryLanguage: (value: SummaryLanguage) => void;
  onTranscriptLanguage: (value: TranscriptLanguage) => void;
}

export function LanguageFields({ summaryLanguage, transcriptLanguage, onSummaryLanguage, onTranscriptLanguage }: Props) {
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
          <option value="video">Same as the video</option>
        </select>
      </label>
      <label className="field grow">
        <span>Transcript language</span>
        <select
          className="select"
          value={transcriptLanguage}
          onChange={(event) => onTranscriptLanguage(event.target.value as TranscriptLanguage)}
        >
          <option value="">Same as the video</option>
          {LANGUAGES.map((language) => (
            <option key={language.code} value={language.code}>
              {language.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
