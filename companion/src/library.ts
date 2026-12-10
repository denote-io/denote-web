import { readdir, readFile, realpath } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import type { LibraryEntry, LibraryNote } from "../../shared/types.ts";
import { NOTE_SOURCE, parseFrontmatter } from "./note.ts";

const MAX_NOTE_BYTES = 8 * 1024 * 1024;
const SNIPPET_RADIUS = 90;

interface IndexedNote extends LibraryNote {
  haystack: string;
  body: string;
}

async function readNote(libraryPath: string, file: string): Promise<IndexedNote | null> {
  let markdown: string;
  try {
    markdown = await readFile(file, "utf8");
  } catch (error) {
    console.error(`[library] Skipping unreadable note ${file}: ${(error as Error).message}`);
    return null;
  }
  if (markdown.length > MAX_NOTE_BYTES) return null;
  const { fields, body } = parseFrontmatter(markdown);
  if (fields.source !== NOTE_SOURCE || !fields.video_id) return null;
  const title = fields.title ?? fields.video_id;
  const channel = fields.channel ?? "";
  return {
    path: relative(libraryPath, file).split(sep).join("/"),
    videoId: fields.video_id,
    title,
    channel,
    url: fields.url ?? "",
    created: fields.created ?? "",
    template: fields.template ?? "",
    snippet: "",
    markdown,
    body,
    haystack: `${title}\n${channel}\n${body}`.toLowerCase(),
  };
}

async function scan(libraryPath: string): Promise<IndexedNote[]> {
  let entries;
  try {
    entries = await readdir(libraryPath, { recursive: true, withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => join(entry.parentPath, entry.name));
  const notes = await Promise.all(files.map((file) => readNote(libraryPath, file)));
  return notes.filter((note) => note !== null);
}

function summaryStart(body: string): string {
  const start = body.indexOf("## Summary");
  return body
    .slice(start === -1 ? 0 : start + "## Summary".length)
    .replace(/[#*_>`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, SNIPPET_RADIUS * 2);
}

function snippetAround(body: string, term: string): string {
  const index = body.toLowerCase().indexOf(term);
  if (index === -1) return summaryStart(body);
  const from = Math.max(0, index - SNIPPET_RADIUS);
  const to = Math.min(body.length, index + term.length + SNIPPET_RADIUS);
  const text = body.slice(from, to).replace(/\s+/g, " ").trim();
  return `${from > 0 ? "…" : ""}${text}${to < body.length ? "…" : ""}`;
}

function toEntry(note: IndexedNote, snippet: string): LibraryEntry {
  const { path, videoId, title, channel, url, created, template } = note;
  return { path, videoId, title, channel, url, created, template, snippet };
}

export interface LibraryQuery {
  query?: string;
  videoId?: string;
  limit?: number;
}

export async function searchLibrary(libraryPath: string, query: LibraryQuery = {}): Promise<LibraryEntry[]> {
  const terms = (query.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const notes = (await scan(libraryPath))
    .filter((note) => !query.videoId || note.videoId === query.videoId)
    .filter((note) => terms.every((term) => note.haystack.includes(term)));

  const inTitle = (note: IndexedNote) => terms.length > 0 && terms.every((term) => note.title.toLowerCase().includes(term));
  notes.sort((a, b) => Number(inTitle(b)) - Number(inTitle(a)) || b.created.localeCompare(a.created));

  return notes
    .slice(0, query.limit ?? 100)
    .map((note) => toEntry(note, terms[0] ? snippetAround(note.body, terms[0]) : summaryStart(note.body)));
}

export class LibraryAccessError extends Error {}

export async function resolveNotePath(libraryPath: string, relativePath: string): Promise<string> {
  if (!relativePath.endsWith(".md")) throw new LibraryAccessError("Only Markdown notes can be opened.");
  let root: string;
  let target: string;
  try {
    root = await realpath(libraryPath);
    target = await realpath(resolve(root, relativePath));
  } catch {
    throw new LibraryAccessError("Note not found.");
  }
  if (!target.startsWith(root + sep)) throw new LibraryAccessError("Note is outside the library.");
  return target;
}

export async function getNote(libraryPath: string, relativePath: string): Promise<LibraryNote & { absolutePath: string }> {
  const absolutePath = await resolveNotePath(libraryPath, relativePath);
  const root = await realpath(libraryPath);
  const note = await readNote(root, absolutePath);
  if (!note) throw new LibraryAccessError("Note not found.");
  return { ...toEntry(note, summaryStart(note.body)), markdown: note.markdown, absolutePath };
}
