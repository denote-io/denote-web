import type { LibraryEntry } from "../../../shared/types.ts";
import type { CompanionClient } from "../../lib/companion.ts";
import { READ_ORIGINS } from "../../lib/document.ts";
import type { ExtensionSettings } from "../../lib/settings.ts";
import type { Connection } from "../App.tsx";

export interface SummarizeProps {
  settings: ExtensionSettings;
  updateSettings: (next: ExtensionSettings) => Promise<void>;
  client: CompanionClient;
  connection: Connection;
  onOpenNote: (path: string) => void;
}

/** Chrome hides the address of other sites' tabs until the user allows reading pages. It asks once. */
export function AllowReadingButton() {
  return (
    <button
      type="button"
      className="btn btn-primary"
      onClick={() =>
        void chrome.permissions.request({ origins: READ_ORIGINS }).catch((error: Error) =>
          console.error("[denote-web] Permission request failed:", error),
        )
      }
    >
      Allow reading pages
    </button>
  );
}

export function ExistingNotes({ entries, onOpen }: { entries: LibraryEntry[]; onOpen: (path: string) => void }) {
  if (entries.length === 0) return null;
  return (
    <p className="notice" data-tone="ok">
      Already in your library:{" "}
      {entries.map((entry) => (
        <button key={entry.path} type="button" className="btn btn-ghost" onClick={() => onOpen(entry.path)}>
          {entry.template || "note"}
        </button>
      ))}
    </p>
  );
}

export function NoteOptions({
  save,
  onSave,
  includeTranscript,
  onIncludeTranscript,
  textLabel,
  libraryPath,
}: {
  save: boolean;
  onSave: (value: boolean) => void;
  includeTranscript: boolean;
  onIncludeTranscript: (value: boolean) => void;
  /** What the note can carry besides the summary, such as "transcript". */
  textLabel: string;
  libraryPath: string | undefined;
}) {
  return (
    <>
      <label className="check">
        <input type="checkbox" checked={save} onChange={(event) => onSave(event.target.checked)} />
        Save note to library
      </label>
      <p className="hint check-hint">
        {save ? libraryPath : "One-shot summary: it is shown here only, no note is written."}
      </p>
      {save && (
        <label className="check">
          <input
            type="checkbox"
            checked={includeTranscript}
            onChange={(event) => onIncludeTranscript(event.target.checked)}
          />
          Include the {textLabel} in the note
        </label>
      )}
    </>
  );
}
