import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { DocumentJobResult, JobResult, VideoJobResult } from "../../shared/types.ts";
import { formatTimestamp, watchUrl } from "../../shared/youtube.ts";
import { toParagraphs } from "./vtt.ts";

export const NOTE_SOURCE = "denote-web";

const yamlString = (value: string) => JSON.stringify(value);

const MAX_SLUG_BYTES = 100;

/** Lowercase words joined by dashes, for file and folder names. Empty when nothing usable is left. */
export function slug(value: string): string {
  const dashed = value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-/, "");
  let short = "";
  for (const char of dashed) {
    if (Buffer.byteLength(short + char) > MAX_SLUG_BYTES) break;
    short += char;
  }
  return short.replace(/-$/, "");
}

/** Folders inside the library. PDFs are filed with pages, by the site they come from. */
export const KIND_FOLDERS = { video: "youtube", page: "pages", pdf: "pages" } as const;

const decoded = (path: string) => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/** Handle and name: @mockbaker, "Mock Bakery" gives "mockbaker-mock-bakery". Just one when they are the same. */
function channelFolder(channel: string, channelUrl: string): string {
  const handle = /\/@([^/?#]+)/.exec(channelUrl)?.[1] ?? "";
  const parts = new Set([slug(decoded(handle)), slug(channel)].filter(Boolean));
  return [...parts].join("-") || "unknown-channel";
}

export function noteRelativePath(result: JobResult): string {
  if (result.kind === "video") {
    const { video } = result;
    const name = [slug(video.title), video.id].filter(Boolean).join("-");
    return join(KIND_FOLDERS.video, channelFolder(video.channel, video.channelUrl), `${name}.md`);
  }
  const { document } = result;
  const url = new URL(document.url);
  // Only the file name of a local file: its folders say nothing about the content.
  const path = url.protocol === "file:" ? url.pathname.split("/").at(-1) ?? "" : url.pathname;
  const title = document.title === document.site ? "" : slug(document.title);
  const name = [slug(decoded(path)), title || "summary"].filter(Boolean).join("-");
  return join(KIND_FOLDERS[result.kind], url.host.toLowerCase().replace(/[^a-z0-9.-]+/g, "-") || "local-files", `${name}.md`);
}

// The summary sits under "## Summary", so its own headings move one level down.
const demoteHeadings = (summary: string) => summary.trim().replace(/^(#{1,5}) /gm, "#$1 ");

function buildVideoNote(result: VideoJobResult, created: Date, includeTranscript: boolean): string {
  const { video } = result;
  const duration = formatTimestamp(video.durationSeconds);
  const frontmatter = [
    "---",
    `title: ${yamlString(video.title)}`,
    `source: ${NOTE_SOURCE}`,
    "kind: video",
    `url: ${video.url}`,
    `video_id: ${video.id}`,
    `channel: ${yamlString(video.channel)}`,
    ...(video.channelUrl ? [`channel_url: ${video.channelUrl}`] : []),
    ...(video.uploadDate ? [`published: ${video.uploadDate}`] : []),
    `duration: ${yamlString(duration)}`,
    ...(result.transcriptLanguage ? [`language: ${result.transcriptLanguage}`] : []),
    ...(result.summaryLanguage ? [`summary_language: ${result.summaryLanguage}`] : []),
    `transcript_source: ${result.transcriptSource}`,
    `template: ${yamlString(result.templateName)}`,
    `model: ${yamlString(result.model)}`,
    `created: ${created.toISOString()}`,
    "tags: [youtube, denote-web]",
    "---",
  ];
  const transcript = toParagraphs(result.transcript).map(
    (paragraph) => `[${formatTimestamp(paragraph.start)}](${watchUrl(video.id, paragraph.start)}) ${paragraph.text}`,
  );
  return [
    ...frontmatter,
    "",
    `# ${video.title.replace(/\s+/g, " ")}`,
    "",
    `[Watch on YouTube](${video.url}) · ${video.channel} · ${duration} #youtube`,
    "",
    "## Summary",
    "",
    demoteHeadings(result.summary),
    "",
    ...(includeTranscript ? ["## Transcript", "", transcript.join("\n\n"), ""] : []),
  ].join("\n");
}

function buildDocumentNote(result: DocumentJobResult, created: Date, includeTranscript: boolean): string {
  const { document } = result;
  const tag = result.kind === "pdf" ? "pdf" : "web";
  const frontmatter = [
    "---",
    `title: ${yamlString(document.title)}`,
    `source: ${NOTE_SOURCE}`,
    `kind: ${result.kind}`,
    `url: ${yamlString(document.url)}`,
    `site: ${yamlString(document.site)}`,
    ...(document.author ? [`author: ${yamlString(document.author)}`] : []),
    ...(document.published ? [`published: ${yamlString(document.published)}`] : []),
    `words: ${result.wordCount}`,
    ...(document.language ? [`language: ${document.language}`] : []),
    ...(result.summaryLanguage ? [`summary_language: ${result.summaryLanguage}`] : []),
    `template: ${yamlString(result.templateName)}`,
    `model: ${yamlString(result.model)}`,
    `created: ${created.toISOString()}`,
    `tags: [${tag}, denote-web]`,
    "---",
  ];
  const byline = [document.site, document.author, `${result.wordCount} words`].filter(Boolean).join(" · ");
  return [
    ...frontmatter,
    "",
    `# ${document.title.replace(/\s+/g, " ")}`,
    "",
    `[${result.kind === "pdf" ? "Open PDF" : "Open page"}](<${document.url}>) · ${byline} #${tag}`,
    "",
    "## Summary",
    "",
    demoteHeadings(result.summary),
    "",
    ...(includeTranscript ? [result.kind === "pdf" ? "## Text" : "## Page text", "", result.text.trim(), ""] : []),
  ].join("\n");
}

export function buildNote(result: JobResult, created: Date, includeTranscript: boolean): string {
  return result.kind === "video"
    ? buildVideoNote(result, created, includeTranscript)
    : buildDocumentNote(result, created, includeTranscript);
}

/** Never overwrites: an existing note may hold the user's own edits. */
export async function writeNote(libraryPath: string, relativePath: string, markdown: string): Promise<string> {
  const base = join(libraryPath, relativePath);
  await mkdir(dirname(base), { recursive: true });
  for (let attempt = 1; attempt <= 200; attempt++) {
    const target = attempt === 1 ? base : base.replace(/\.md$/, `-${attempt}.md`);
    try {
      await writeFile(target, markdown, { flag: "wx" });
      return target;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new Error(`Too many notes already exist for ${relativePath}.`);
}

export function parseFrontmatter(markdown: string): { fields: Record<string, string>; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(markdown);
  if (!match) return { fields: {}, body: markdown };
  const fields: Record<string, string> = {};
  for (const line of (match[1] ?? "").split("\n")) {
    const separator = line.indexOf(":");
    if (separator <= 0) continue;
    const raw = line.slice(separator + 1).trim();
    let value = raw;
    if (raw.startsWith('"')) {
      try {
        value = String(JSON.parse(raw));
      } catch {
        value = raw.slice(1, -1);
      }
    }
    fields[line.slice(0, separator).trim()] = value;
  }
  return { fields, body: markdown.slice(match[0].length) };
}
