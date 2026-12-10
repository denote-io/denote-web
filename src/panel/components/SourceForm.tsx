import type { LibraryEntry } from "../../../shared/types.ts";
import type { CompanionClient } from "../../lib/companion.ts";
import type { ExtensionSettings } from "../../lib/settings.ts";
import type { Connection } from "../App.tsx";

export interface SummarizeProps {
  settings: ExtensionSettings;
  updateSettings: (next: ExtensionSettings) => Promise<void>;
  client: CompanionClient;
  connection: Connection;
  onOpenNote: (path: string) => void;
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

export function SaveToggle({
  checked,
  onChange,
  libraryPath,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  libraryPath: string | undefined;
}) {
  return (
    <>
      <label className="check">
        <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
        Save note to library
      </label>
      {checked && (
        <p className="hint" style={{ margin: "-6px 0 10px", overflowWrap: "anywhere" }}>
          {libraryPath}
        </p>
      )}
    </>
  );
}

