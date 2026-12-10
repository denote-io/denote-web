import { ArrowLeft, ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import type { LibraryEntry, LibraryNote, SourceKind } from "../../../shared/types.ts";
import type { CompanionClient } from "../../lib/companion.ts";
import { denoteLink } from "../../lib/video.ts";
import type { Connection } from "../App.tsx";
import { Markdown } from "../components/Markdown.tsx";

interface Props {
  client: CompanionClient;
  connection: Connection;
  openPath: string | null;
  onOpenPath: (path: string | null) => void;
}

type OpenNote = LibraryNote & { absolutePath: string };

const KIND_LABELS: Record<SourceKind, string> = { video: "Video", page: "Page", pdf: "PDF" };

function stripFrontmatter(markdown: string): string {
  return markdown.replace(/^---\n[\s\S]*?\n---\n?/, "");
}

export function Library({ client, connection, openPath, onOpenPath }: Props) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<SourceKind | "">("");
  const [entries, setEntries] = useState<LibraryEntry[] | null>(null);
  const [note, setNote] = useState<OpenNote | null>(null);
  const [error, setError] = useState("");
  const connected = connection.state === "ok";

  useEffect(() => {
    if (!connected) return;
    let disposed = false;
    const timer = setTimeout(() => {
      client.library({ q: query.trim(), kind: kind || undefined }).then(
        (result) => {
          if (disposed) return;
          setEntries(result.entries);
          setError("");
        },
        (cause: Error) => {
          if (!disposed) setError(cause.message);
        },
      );
    }, 200);
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [client, connected, query, kind]);

  useEffect(() => {
    if (!openPath || !connected) {
      setNote(null);
      return;
    }
    let disposed = false;
    client.note(openPath).then(
      (result) => {
        if (!disposed) setNote(result);
      },
      (cause: Error) => {
        if (!disposed) setError(cause.message);
      },
    );
    return () => {
      disposed = true;
    };
  }, [client, connected, openPath]);

  if (!connected) {
    return (
      <p className="notice" data-tone="error">
        {connection.message || "Checking the companion…"}
      </p>
    );
  }

  if (openPath && note) {
    return (
      <>
        <div className="row" style={{ marginBottom: 12 }}>
          <button type="button" className="btn btn-ghost" onClick={() => onOpenPath(null)}>
            <ArrowLeft size={13} aria-hidden="true" />
            Library
          </button>
          <span className="spacer" />
          {note.url && (
            <a className="btn" href={note.url} target="_blank" rel="noreferrer noopener">
              Watch
            </a>
          )}
          <a className="btn" href={denoteLink(note.absolutePath)}>
            <ExternalLink size={13} aria-hidden="true" />
            Open in Denote
          </a>
        </div>
        <p className="meta">{note.path}</p>
        <Markdown source={stripFrontmatter(note.markdown)} />
      </>
    );
  }

  return (
    <>
      <div className="row">
        <input
          className="input grow"
          type="search"
          value={query}
          placeholder="Search summaries, transcripts and page text"
          aria-label="Search library"
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          className="select"
          style={{ width: "auto" }}
          value={kind}
          aria-label="Kind"
          onChange={(event) => setKind(event.target.value as SourceKind | "")}
        >
          <option value="">All</option>
          <option value="video">Videos</option>
          <option value="page">Pages</option>
          <option value="pdf">PDFs</option>
        </select>
      </div>
      {error && (
        <p className="notice" data-tone="error" role="alert" style={{ marginTop: 10 }}>
          {error}
        </p>
      )}
      {entries && entries.length === 0 && (
        <div className="empty">
          <p className="empty-title">{query ? "No matches" : "Your library is empty"}</p>
          <p>{query ? "Try fewer or different words." : "Summarize a video, page or PDF and it shows up here."}</p>
        </div>
      )}
      <ul className="list" style={{ marginTop: 8 }}>
        {entries?.map((entry) => (
          <li key={entry.path}>
            <button type="button" className="list-item" onClick={() => onOpenPath(entry.path)}>
              <span className="list-item-title">{entry.title}</span>
              <span className="meta">
                {KIND_LABELS[entry.kind]} · {entry.channel}
                {entry.created ? ` · ${entry.created.slice(0, 10)}` : ""}
                {entry.template ? ` · ${entry.template}` : ""}
              </span>
              <span className="list-item-snippet">{entry.snippet}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
