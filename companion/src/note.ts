import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { JobResult } from "../../shared/types.ts";
import { formatTimestamp, watchUrl } from "../../shared/youtube.ts";
import { toParagraphs } from "./vtt.ts";

export const NOTE_SOURCE = "denote-web";

const yamlString = (value: string) => JSON.stringify(value);

export function safeName(value: string, fallback: string): string {
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|[. ]+$/g, "")
    .slice(0, 100)
    .trim();
  return cleaned || fallback;
}

export function noteRelativePath(result: Pick<JobResult, "video">): string {
  const { video } = result;
  return join(safeName(video.channel, "Unknown channel"), `${safeName(video.title, "Video")} [${video.id}].md`);
}

export function buildNote(result: JobResult, created: Date): string {
  const { video } = result;
  const duration = formatTimestamp(video.durationSeconds);
  const frontmatter = [
    "---",
    `title: ${yamlString(video.title)}`,
    `source: ${NOTE_SOURCE}`,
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
    // The summary sits under "## Summary", so its own headings move one level down.
    result.summary.trim().replace(/^(#{1,5}) /gm, "#$1 "),
    "",
    "## Transcript",
    "",
    transcript.join("\n\n"),
    "",
  ].join("\n");
}

/** Never overwrites: an existing note may hold the user's own edits. */
export async function writeNote(libraryPath: string, relativePath: string, markdown: string): Promise<string> {
  const base = join(libraryPath, relativePath);
  await mkdir(dirname(base), { recursive: true });
  for (let attempt = 1; attempt <= 200; attempt++) {
    const target = attempt === 1 ? base : base.replace(/\.md$/, ` (${attempt}).md`);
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
