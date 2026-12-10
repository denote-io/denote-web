import type { TranscriptSegment } from "../../shared/types.ts";

const CUE_TIMING = /^((?:\d+:)?\d{2}:\d{2}[.,]\d{3})\s+-->\s+(?:\d+:)?\d{2}:\d{2}[.,]\d{3}/;

function toSeconds(stamp: string): number {
  const parts = stamp.replace(",", ".").split(":").map(Number);
  return parts.reduce((total, part) => total * 60 + part, 0);
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function cleanLine(line: string): string {
  return decodeEntities(line.replace(/<[^>]*>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

const NOISE = /^[[(][^\])]*[\])]$/;

/**
 * Parses WebVTT into segments. YouTube auto captions repeat the previous line
 * in every cue (rolling captions), so a line identical to the last emitted one is dropped.
 */
export function parseVtt(source: string): TranscriptSegment[] {
  const segments: TranscriptSegment[] = [];
  let last = "";
  for (const block of source.replace(/\r/g, "").split(/\n{2,}/)) {
    const lines = block.split("\n");
    const timingIndex = lines.findIndex((line) => CUE_TIMING.test(line));
    if (timingIndex === -1) continue;
    const start = toSeconds(CUE_TIMING.exec(lines[timingIndex] ?? "")?.[1] ?? "0");
    for (const raw of lines.slice(timingIndex + 1)) {
      const text = cleanLine(raw);
      if (!text || text === last || NOISE.test(text)) continue;
      last = text;
      segments.push({ start, text });
    }
  }
  return segments;
}

/** Groups short caption lines into readable paragraphs of roughly `windowSeconds`. */
export function toParagraphs(segments: TranscriptSegment[], windowSeconds = 45): TranscriptSegment[] {
  const paragraphs: TranscriptSegment[] = [];
  for (const segment of segments) {
    const current = paragraphs.at(-1);
    if (current && segment.start - current.start < windowSeconds) {
      current.text = `${current.text} ${segment.text}`;
    } else {
      paragraphs.push({ ...segment });
    }
  }
  return paragraphs;
}
