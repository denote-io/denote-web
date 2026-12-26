import { ExternalLink, FileText, Globe, Sparkles, SquarePlay, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { KIND_LABELS, READ_LATER_LIMIT, type ReadLaterItem, type SourceKind } from "../../../shared/types.ts";
import { watchUrl } from "../../../shared/youtube.ts";
import type { CompanionClient } from "../../lib/companion.ts";
import { siteOf } from "../../lib/document.ts";
import {
  type AddOutcome,
  addToQueue,
  type Candidate,
  changeQueue,
  clearRead,
  findItem,
  loadQueue,
  onQueueChanged,
  orderQueue,
  queueKey,
  removeItem,
  setRead,
} from "../../lib/read-later.ts";
import { denoteLink } from "../../lib/video.ts";
import { AllowReadingButton } from "../components/SourceForm.tsx";
import type { ActiveSource } from "../useActiveSource.ts";

interface Props {
  source: ActiveSource;
  client: CompanionClient;
  /** Shows the summary form, which follows the active tab. */
  onSummarize: () => void;
}

interface Message {
  tone: "ok" | "error";
  text: string;
  notePath?: string;
}

const KIND_ICONS: Record<SourceKind, typeof Globe> = { video: SquarePlay, page: Globe, pdf: FileText };
const CANNOT_ADD = "This tab cannot be added. Open a video, web page or PDF.";

const ADD_MESSAGES: Record<AddOutcome, Message> = {
  added: { tone: "ok", text: "Added to read later." },
  requeued: { tone: "ok", text: "Back in your queue as unread." },
  exists: { tone: "ok", text: "Already in your queue." },
  full: {
    tone: "error",
    text: `The queue is full (${READ_LATER_LIMIT} pages). Clear the read ones or remove some, then add this tab again.`,
  },
  unsupported: { tone: "error", text: CANNOT_ADD },
};

/** What the active tab would add, or why it cannot be added. Follows the same rules as the summary forms. */
function offerFor(source: ActiveSource): { candidate: Candidate; refusal?: undefined } | { candidate: null; refusal: string } {
  switch (source.kind) {
    case "video":
      return { candidate: { url: watchUrl(source.video.id), title: source.video.title, kind: "video" } };
    case "document":
      return { candidate: { url: source.url, title: source.title, kind: source.pdf ? "pdf" : "page" } };
    case "youtube":
      return { candidate: null, refusal: "On YouTube only videos can be added. Open a video." };
    case "hidden":
      return {
        candidate: null,
        refusal:
          "Chrome hides this tab's address from Denote. Allow reading pages to add it. Browser pages (chrome://, the Web Store) stay hidden and cannot be added.",
      };
    case "none":
      return { candidate: null, refusal: CANNOT_ADD };
  }
}

function KindLine({ kind, url }: { kind: SourceKind; url: string }) {
  const Icon = KIND_ICONS[kind];
  return (
    <p className="meta source-kind">
      <Icon size={13} aria-hidden="true" /> {KIND_LABELS[kind]} · {siteOf(url).site}
    </p>
  );
}

const day = (time: number) => new Date(time).toISOString().slice(0, 10);
const reason = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

function QueueRow({
  item,
  onToggle,
  onOpen,
  onSummarize,
  onRemove,
}: {
  item: ReadLaterItem;
  onToggle: () => void;
  onOpen: () => void;
  onSummarize: () => void;
  onRemove: () => void;
}) {
  const checkbox = useRef<HTMLInputElement>(null);
  const toggled = useRef(false);
  const name = item.title || item.url;

  // Marking a row moves it between the unread and the read group, and an element that moves loses keyboard focus.
  useEffect(() => {
    if (!toggled.current) return;
    toggled.current = false;
    checkbox.current?.focus();
  }, [item.read]);

  return (
    <li className="queue-item" data-read={item.read}>
      <label className="queue-check">
        <input
          ref={checkbox}
          type="checkbox"
          checked={item.read}
          aria-label={`Mark ${name} as read`}
          onChange={() => {
            toggled.current = true;
            onToggle();
          }}
        />
      </label>
      <div className="queue-text">
        <a
          className="queue-link"
          href={item.url}
          target="_blank"
          rel="noreferrer noopener"
          onClick={(event) => {
            event.preventDefault();
            onOpen();
          }}
        >
          {name}
        </a>
        <span className="meta">
          {KIND_LABELS[item.kind]} · {siteOf(item.url).site} · added {day(item.addedAt)}
        </span>
      </div>
      <button type="button" className="btn btn-ghost" aria-label={`Summarize ${name}`} title="Summarize" onClick={onSummarize}>
        <Sparkles size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="btn btn-ghost"
        aria-label={`Remove ${name} from read later`}
        title="Remove"
        onClick={onRemove}
      >
        <Trash2 size={14} aria-hidden="true" />
      </button>
    </li>
  );
}

export function ReadLater({ source, client, onSummarize }: Props) {
  const [queue, setQueue] = useState<ReadLaterItem[] | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [saving, setSaving] = useState(false);
  const notice = useRef<HTMLParagraphElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const removedAt = useRef<number | null>(null);

  const fail = (what: string, cause: unknown) => {
    console.error(`[denote-web] ${what}:`, cause);
    setMessage({ tone: "error", text: `${what}: ${reason(cause)}` });
  };

  useEffect(() => {
    let disposed = false;
    loadQueue().then(
      (loaded) => {
        if (!disposed) setQueue(loaded);
      },
      (cause: Error) => {
        if (disposed) return;
        setQueue([]);
        fail("Could not load the queue", cause);
      },
    );
    const stop = onQueueChanged(setQueue);
    return () => {
      disposed = true;
      stop();
    };
  }, []);

  // A message can appear above a long list the user has scrolled down.
  useEffect(() => {
    notice.current?.scrollIntoView({ block: "nearest" });
  }, [message]);

  // Removing a row takes the focused button with it: focus goes to the row now in its place, or to the heading.
  useEffect(() => {
    const index = removedAt.current;
    if (index === null) return;
    removedAt.current = null;
    const links = list.current?.querySelectorAll<HTMLElement>(".queue-link");
    (links?.[Math.min(index, links.length - 1)] ?? heading.current)?.focus();
  }, [queue]);

  // The list shows a change at once and storage confirms it; a change that fails is replaced by what is stored.
  const apply = async (change: (current: ReadLaterItem[]) => ReadLaterItem[]): Promise<boolean> => {
    setMessage(null);
    setQueue((current) => current && change(current));
    try {
      await changeQueue(change);
      return true;
    } catch (cause) {
      fail("Could not update the queue", cause);
      await loadQueue().then(setQueue, (error: unknown) =>
        console.error("[denote-web] Could not reload the queue:", error),
      );
      return false;
    }
  };

  const add = async (candidate: Candidate) => {
    try {
      setMessage(ADD_MESSAGES[await addToQueue(candidate)]);
    } catch (cause) {
      fail("Could not update the queue", cause);
    }
  };

  const remove = async (item: ReadLaterItem, index: number) => {
    removedAt.current = index;
    if (!(await apply((current) => removeItem(current, item.url)))) removedAt.current = null;
  };

  const open = async (item: ReadLaterItem): Promise<boolean> => {
    try {
      await chrome.tabs.create({ url: item.url });
    } catch (cause) {
      console.error("[denote-web] Could not open a queued page:", cause);
      setMessage({
        tone: "error",
        text: item.url.startsWith("file:")
          ? 'Could not open the local file. Turn on "Allow access to file URLs" for Denote Web in chrome://extensions.'
          : `Could not open the page: ${reason(cause)}`,
      });
      return false;
    }
    return apply((current) => setRead(current, item.url, true));
  };

  const { candidate, refusal } = offerFor(source);

  const summarize = async (item: ReadLaterItem) => {
    const showing = candidate !== null && queueKey(candidate.url) === queueKey(item.url);
    if (showing ? await apply((current) => setRead(current, item.url, true)) : await open(item)) onSummarize();
  };

  const save = async (items: ReadLaterItem[]) => {
    setMessage(null);
    setSaving(true);
    try {
      const { notePath } = await client.saveQueue(items);
      setMessage({ tone: "ok", text: "Queue saved to", notePath });
    } catch (cause) {
      console.error("[denote-web] Could not save the queue:", cause);
      setMessage({ tone: "error", text: reason(cause) });
    } finally {
      setSaving(false);
    }
  };

  const ordered = orderQueue(queue ?? []);
  const unread = ordered.filter((item) => !item.read).length;
  const waiting = candidate !== null && findItem(ordered, candidate.url)?.read === false;

  return (
    <>
      <section className="section">
        <h2 className="section-title">This tab</h2>
        {candidate ? (
          <>
            <KindLine kind={candidate.kind} url={candidate.url} />
            <p className="video-title">{candidate.title || candidate.url}</p>
            <button
              type="button"
              className={waiting ? "btn" : "btn btn-primary"}
              style={{ marginTop: 10 }}
              disabled={!queue}
              onClick={() =>
                void (waiting
                  ? apply((current) => removeItem(current, candidate.url)).then(
                      (removed) => removed && setMessage({ tone: "ok", text: "Removed from read later." }),
                    )
                  : add(candidate))
              }
            >
              {waiting ? "Remove from read later" : "Add to read later"}
            </button>
          </>
        ) : (
          <>
            <p className="notice">{refusal}</p>
            {source.kind === "hidden" && <AllowReadingButton />}
          </>
        )}
        {message && (
          <p
            ref={notice}
            className="notice"
            data-tone={message.tone}
            role={message.tone === "error" ? "alert" : "status"}
            style={{ margin: "10px 0 0", overflowWrap: "anywhere" }}
          >
            {message.text}
            {message.notePath && (
              <>
                {" "}
                <code>{message.notePath}</code>
              </>
            )}
          </p>
        )}
        {message?.notePath && (
          <a className="btn" style={{ marginTop: 8 }} href={denoteLink(message.notePath)}>
            <ExternalLink size={13} aria-hidden="true" />
            Open in Denote
          </a>
        )}
      </section>

      <section className="section">
        <h2 ref={heading} className="section-title" tabIndex={-1}>
          Queue · {unread} to read
        </h2>
        <div className="row queue-actions">
          <button type="button" className="btn" disabled={ordered.length === 0 || saving} onClick={() => void save(ordered)}>
            {saving ? "Saving…" : "Save queue to vault"}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={unread === ordered.length}
            onClick={() => void apply(clearRead).then(() => heading.current?.focus())}
          >
            Clear read
          </button>
        </div>
        {queue && ordered.length === 0 && (
          <div className="empty">
            <p className="empty-title">Nothing to read later</p>
            <p>Add the video, page or PDF open in this tab and it waits here until you have time for it.</p>
          </div>
        )}
        <ul ref={list} className="list">
          {ordered.map((item, index) => (
            <QueueRow
              key={item.url}
              item={item}
              onToggle={() => void apply((current) => setRead(current, item.url, !item.read))}
              onOpen={() => void open(item)}
              onSummarize={() => void summarize(item)}
              onRemove={() => void remove(item, index)}
            />
          ))}
        </ul>
      </section>
    </>
  );
}
