import { renderTemplate, type TemplateVariables } from "../../shared/templates.ts";
import type { TranscriptSegment } from "../../shared/types.ts";
import type { Chat } from "./llm.ts";

export function chunkSegments(segments: TranscriptSegment[], maxChars: number): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const { text } of segments) {
    for (let offset = 0; offset < text.length; offset += maxChars) {
      const piece = text.slice(offset, offset + maxChars);
      if (current && current.length + piece.length + 1 > maxChars) {
        chunks.push(current);
        current = "";
      }
      current = current ? `${current} ${piece}` : piece;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/** Answering costs time even for a tiny prompt; this is that cost, in characters of input. */
const CALL_BASE_UNITS = 4000;
/** Condensed notes are usually around a third of the original. */
const CONDENSED_RATIO = 0.3;

/** Size of one model call, the unit job time estimates are made in. */
export const callUnits = (chars: number) => chars + CALL_BASE_UNITS;

const finalUnits = (chars: number, contextChars: number) => callUnits(Math.min(contextChars, chars * CONDENSED_RATIO));

/** Expected size of all model calls for content of this length. */
export function summaryUnits(chars: number, contextChars: number): number {
  const parts = Math.ceil(chars / contextChars);
  return parts <= 1 ? callUnits(chars) : chars + parts * callUnits(0) + finalUnits(chars, contextChars);
}

const condensePrompt = (part: number, total: number, source: string, title: string, text: string) =>
  [
    `This is part ${part} of ${total} of the ${source} "${title}".`,
    "Condense it into detailed notes. Keep every fact, name, number, argument and example. Do not add anything.",
    "",
    text,
  ].join("\n");

export interface SummarizeInput {
  prompt: string;
  variables: Omit<TemplateVariables, "transcript">;
  segments: TranscriptSegment[];
  contextChars: number;
  chat: Chat;
  signal?: AbortSignal;
  /** `remainingUnits` is the expected size of the model calls still to make, this one included. */
  onProgress?: (detail: string, remainingUnits: number) => void;
}

/** Long content is condensed part by part first so it fits the model's context. */
export async function summarize(input: SummarizeInput): Promise<string> {
  const { segments, contextChars, chat, signal, variables } = input;
  const chunks = chunkSegments(segments, contextChars);
  if (chunks.length === 0) throw new Error("The content is empty, nothing to summarize.");

  let transcript = chunks[0] ?? "";
  for (let round = 0; chunks.length > 1 && round < 4; round++) {
    const notes: string[] = [];
    const parts = round === 0 ? chunks : chunkSegments([{ start: 0, text: transcript }], contextChars);
    if (parts.length === 1) break;
    for (const [index, part] of parts.entries()) {
      const left = parts.slice(index);
      const leftChars = left.reduce((total, { length }) => total + length, 0);
      const allChars = parts.reduce((total, { length }) => total + length, 0);
      input.onProgress?.(
        `Condensing part ${index + 1} of ${parts.length}`,
        leftChars + left.length * callUnits(0) + finalUnits(allChars, contextChars),
      );
      notes.push(await chat(condensePrompt(index + 1, parts.length, variables.source, variables.title, part), signal));
    }
    transcript = `(Condensed notes of the full content)\n${notes.join("\n\n")}`;
    if (transcript.length <= contextChars) break;
  }

  input.onProgress?.("Writing the summary", callUnits(transcript.length));
  return chat(renderTemplate(input.prompt, { ...variables, transcript }), signal);
}
