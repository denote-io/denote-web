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
  onProgress?: (detail: string) => void;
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
      input.onProgress?.(`Condensing part ${index + 1} of ${parts.length}`);
      notes.push(await chat(condensePrompt(index + 1, parts.length, variables.source, variables.title, part), signal));
    }
    transcript = `(Condensed notes of the full content)\n${notes.join("\n\n")}`;
    if (transcript.length <= contextChars) break;
  }

  input.onProgress?.("Writing the summary");
  return chat(renderTemplate(input.prompt, { ...variables, transcript }), signal);
}
