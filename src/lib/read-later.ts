import { READ_LATER_LIMIT, type ReadLaterItem } from "../../shared/types.ts";
import { extractVideoId, watchUrl } from "../../shared/youtube.ts";

/** What a tab would add to the queue. */
export type Candidate = Pick<ReadLaterItem, "url" | "title" | "kind">;

export type AddOutcome = "added" | "requeued" | "exists" | "full" | "unsupported";

const STORAGE_KEY = "readLater";
const PROTOCOLS = new Set(["http:", "https:", "file:"]);
const MAX_URL_CHARS = 4096;
const MAX_TITLE_CHARS = 300;
/** "#/guide" and "#!/guide" name a page of a single-page site; any other fragment is a place inside one page. */
const ROUTE_FRAGMENT = /^#!?\//;

/** The same page under several addresses has one key: no in-page fragment, one address per YouTube video. */
export function queueKey(rawUrl: string): string | null {
  const videoId = extractVideoId(rawUrl);
  if (videoId) return watchUrl(videoId);
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (!PROTOCOLS.has(url.protocol)) return null;
  if (!ROUTE_FRAGMENT.test(url.hash)) url.hash = "";
  return url.href;
}

function sanitizeItem(value: unknown): ReadLaterItem | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.url !== "string" || raw.url.length > MAX_URL_CHARS || queueKey(raw.url) === null) return null;
  if (typeof raw.addedAt !== "number" || raw.addedAt <= 0 || Number.isNaN(new Date(raw.addedAt).getTime())) return null;
  return {
    url: new URL(raw.url).href,
    title: typeof raw.title === "string" ? raw.title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_CHARS) : "",
    kind: raw.kind === "video" || raw.kind === "pdf" ? raw.kind : "page",
    addedAt: raw.addedAt,
    read: raw.read === true,
  };
}

/** Every stored item has an address `queueKey` accepts. */
const keyOf = (item: ReadLaterItem) => queueKey(item.url) ?? item.url;

/** Stored data can be stale or hand-edited: unusable entries go, one entry per page stays, the limit holds. */
export function sanitizeQueue(value: unknown): ReadLaterItem[] {
  if (!Array.isArray(value)) return [];
  const latest = new Map<string, ReadLaterItem>();
  for (const entry of value) {
    const item = sanitizeItem(entry);
    if (!item) continue;
    const kept = latest.get(keyOf(item));
    if (!kept || item.addedAt > kept.addedAt) latest.set(keyOf(item), item);
  }
  return [...latest.values()].toSorted((a, b) => b.addedAt - a.addedAt).slice(0, READ_LATER_LIMIT);
}

export function findItem(queue: ReadLaterItem[], url: string): ReadLaterItem | undefined {
  const key = queueKey(url);
  return key === null ? undefined : queue.find((item) => keyOf(item) === key);
}

/** A page already waiting is left alone; one that was read goes back to the top as unread. */
export function addItem(queue: ReadLaterItem[], candidate: Candidate, now: number): { queue: ReadLaterItem[]; outcome: AddOutcome } {
  const item = sanitizeItem({ ...candidate, addedAt: now, read: false });
  if (!item) return { queue, outcome: "unsupported" };
  const existing = findItem(queue, item.url);
  if (existing && !existing.read) return { queue, outcome: "exists" };
  if (!existing && queue.length >= READ_LATER_LIMIT) return { queue, outcome: "full" };
  const added = { ...item, title: item.title || existing?.title || "" };
  return { queue: [added, ...queue.filter((other) => other !== existing)], outcome: existing ? "requeued" : "added" };
}

export function setRead(queue: ReadLaterItem[], url: string, read: boolean): ReadLaterItem[] {
  const target = findItem(queue, url);
  return target && target.read !== read ? queue.map((item) => (item === target ? { ...item, read } : item)) : queue;
}

export function removeItem(queue: ReadLaterItem[], url: string): ReadLaterItem[] {
  const target = findItem(queue, url);
  return target ? queue.filter((item) => item !== target) : queue;
}

export function clearRead(queue: ReadLaterItem[]): ReadLaterItem[] {
  return queue.filter((item) => !item.read);
}

/** Unread first, newest first in each group. */
export function orderQueue(queue: ReadLaterItem[]): ReadLaterItem[] {
  return queue.toSorted((a, b) => Number(a.read) - Number(b.read) || b.addedAt - a.addedAt);
}

export async function loadQueue(): Promise<ReadLaterItem[]> {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  return sanitizeQueue(stored[STORAGE_KEY]);
}

let lastChange: Promise<unknown> = Promise.resolve();

/** Each change reads the stored queue only after the one before it was written, so two quick clicks both count. */
function inTurn<T>(change: (queue: ReadLaterItem[]) => { queue: ReadLaterItem[]; result: T }): Promise<T> {
  const run = lastChange.then(async () => {
    const current = await loadQueue();
    const { queue, result } = change(current);
    if (queue !== current) await chrome.storage.local.set({ [STORAGE_KEY]: queue });
    return result;
  });
  lastChange = run.catch(() => undefined);
  return run;
}

export function addToQueue(candidate: Candidate): Promise<AddOutcome> {
  return inTurn((current) => {
    const { queue, outcome } = addItem(current, candidate, Date.now());
    return { queue, result: outcome };
  });
}

export function changeQueue(change: (queue: ReadLaterItem[]) => ReadLaterItem[]): Promise<void> {
  return inTurn((current) => ({ queue: change(current), result: undefined }));
}

export function onQueueChanged(listener: (queue: ReadLaterItem[]) => void): () => void {
  const handler = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    const change = changes[STORAGE_KEY];
    if (area === "local" && change) listener(sanitizeQueue(change.newValue));
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}
