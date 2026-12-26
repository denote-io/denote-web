import { join } from "node:path";
import { KIND_LABELS, READ_LATER_LIMIT, type ReadLaterItem } from "../../shared/types.ts";
import { httpUrl, record, RequestError, shortText } from "./jobs.ts";
import { NOTE_SOURCE } from "./note.ts";

const QUEUE_FOLDER = "read-later";

export function validateQueue(input: unknown): ReadLaterItem[] {
  const { items } = record(input);
  if (!Array.isArray(items) || items.length === 0) throw new RequestError("items must list the pages to save.");
  if (items.length > READ_LATER_LIMIT) throw new RequestError(`items must hold at most ${READ_LATER_LIMIT} pages.`);
  return items.map((entry, index): ReadLaterItem => {
    const raw = record(entry);
    const field = (name: string) => `items[${index}].${name}`;
    const url = httpUrl(raw.url, field("url"));
    if (raw.kind !== "video" && raw.kind !== "page" && raw.kind !== "pdf") {
      throw new RequestError(`${field("kind")} must be video, page or pdf.`);
    }
    if (typeof raw.addedAt !== "number" || raw.addedAt <= 0 || Number.isNaN(new Date(raw.addedAt).getTime())) {
      throw new RequestError(`${field("addedAt")} must be a time in epoch milliseconds.`);
    }
    if (typeof raw.read !== "boolean") throw new RequestError(`${field("read")} must be true or false.`);
    return { url, title: shortText(raw, "title", 300), kind: raw.kind, addedAt: raw.addedAt, read: raw.read };
  });
}

/** A page title is untrusted text: brackets and tags in it must not end the link or become markup. */
const linkText = (text: string) => text.replace(/[\\[\]<]/g, "\\$&");

function task(item: ReadLaterItem): string {
  const url = new URL(item.url);
  const site = url.protocol === "file:" ? "Local files" : url.hostname.replace(/^www\./, "");
  const added = new Date(item.addedAt).toISOString().slice(0, 10);
  return `- [${item.read ? "x" : " "}] [${linkText(item.title || item.url)}](<${item.url}>) · ${KIND_LABELS[item.kind]} · ${site} · added ${added}`;
}

const section = (heading: string, items: ReadLaterItem[]) =>
  items.length > 0 ? [`## ${heading}`, "", ...items.map(task), ""] : [];

/** The queue as a checklist: pages still to read are open tasks, read ones are done. Newest first. */
export function buildQueueNote(items: ReadLaterItem[], created: Date): string {
  const newestFirst = items.toSorted((a, b) => b.addedAt - a.addedAt);
  const unread = newestFirst.filter((item) => !item.read);
  const read = newestFirst.filter((item) => item.read);
  return [
    "---",
    'title: "Read later"',
    `source: ${NOTE_SOURCE}`,
    "kind: read-later",
    `unread: ${unread.length}`,
    `read: ${read.length}`,
    `created: ${created.toISOString()}`,
    "tags: [read-later, denote-web]",
    "---",
    "",
    "# Read later",
    "",
    `${unread.length} to read, ${read.length} read #read-later`,
    "",
    ...section("To read", unread),
    ...section("Read", read),
  ].join("\n");
}

/** One name per day. `writeNote` numbers a second save, so a note you edited is never replaced. */
export function queueNotePath(created: Date): string {
  return join(QUEUE_FOLDER, `read-later-${created.toISOString().slice(0, 10)}.md`);
}
