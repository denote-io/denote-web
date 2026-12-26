import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CompanionConfig,
  DocumentMetadata,
  DocumentSummarizeRequest,
  JobResult,
  JobSnapshot,
  JobStep,
  JobStepId,
  JobStepState,
  SummarizeRequest,
  TranscriptSegment,
  TranscriptSource,
  VideoSummarizeRequest,
} from "../../shared/types.ts";
import { languageName } from "../../shared/languages.ts";
import { SOURCE_LABELS } from "../../shared/templates.ts";
import { isVideoId } from "../../shared/youtube.ts";
import type { Chat } from "./llm.ts";
import { buildNote, noteRelativePath, writeNote } from "./note.ts";
import type { RateBook } from "./rates.ts";
import { summarize, summaryCalls } from "./summarize.ts";
import { pickSubtitleTrack, type YtDlp } from "./ytdlp.ts";

export type AudioTranscriber = (
  wavPath: string,
  language: string | null,
  dir: string,
  signal: AbortSignal,
) => Promise<TranscriptSegment[]>;

export interface PipelineDeps {
  config: () => CompanionConfig;
  libraryPath: () => string;
  ytdlp: () => Promise<YtDlp>;
  /** Rejects with a helpful message when no Whisper backend is installed. */
  whisper: () => Promise<AudioTranscriber>;
  /** `contextChars` is the chunk size that suits the model. */
  openChat: (signal: AbortSignal) => Promise<{ chat: Chat; model: string; contextChars: number }>;
  rates: RateBook;
  now?: () => Date;
}

export class RequestError extends Error {}

const MAX_PROMPT_CHARS = 20_000;
const MAX_DOCUMENT_CHARS = 2_000_000;
const MAX_KEPT_JOBS = 20;
/** Average speech, to guess a transcript's length before it exists. */
const SPOKEN_CHARS_PER_SECOND = 15;
/** Answering costs time even for a tiny prompt: until measured, as much as reading this many characters. */
const CALL_FIXED_CHARS = 24_000;
const modelRate = (model: string) => `model:${model}`;
const modelWork = (model: string, sizes: number[]): Work => ({ rate: modelRate(model), sizes, fixedSize: CALL_FIXED_CHARS });
const WHISPER_RATE = "whisper";
const whisperWork = (seconds: number): Work => ({ rate: WHISPER_RATE, sizes: [seconds], fixedSize: 0 });
const LANGUAGE_CODE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

type Raw = Record<string, unknown>;
export const record = (value: unknown): Raw => (value && typeof value === "object" ? (value as Raw) : {});

function languageCode(raw: Raw, field: string): string | null {
  const value = raw[field];
  const code = typeof value === "string" && value.trim() ? value.trim() : null;
  if (code && !LANGUAGE_CODE.test(code)) throw new RequestError(`${field} must be a language code such as en or it.`);
  return code;
}

export function shortText(raw: Raw, field: string, max: number): string {
  const value = raw[field];
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

export function httpUrl(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length > 4096) throw new RequestError(`${field} must be a URL.`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new RequestError(`${field} must be a URL.`);
  }
  if (!["http:", "https:", "file:"].includes(url.protocol)) throw new RequestError(`${field} must be an http, https or file URL.`);
  return url.href;
}

function validateDocument(input: unknown): DocumentMetadata {
  const raw = record(input);
  if (raw.kind !== "page" && raw.kind !== "pdf") throw new RequestError("document.kind must be page or pdf.");
  const url = httpUrl(raw.url, "document.url");
  const site = shortText(raw, "site", 200) || new URL(url).hostname || "Local files";
  return {
    kind: raw.kind,
    url,
    title: shortText(raw, "title", 300) || site,
    site,
    siteUrl: typeof raw.siteUrl === "string" && raw.siteUrl ? httpUrl(raw.siteUrl, "document.siteUrl") : "",
    author: shortText(raw, "author", 200) || null,
    published: shortText(raw, "published", 40) || null,
    language: languageCode(raw, "language"),
  };
}

export function validateRequest(input: unknown): SummarizeRequest {
  const raw = record(input);
  if (typeof raw.prompt !== "string" || !raw.prompt.trim() || raw.prompt.length > MAX_PROMPT_CHARS) {
    throw new RequestError(`prompt must be a non-empty string of at most ${MAX_PROMPT_CHARS} characters.`);
  }
  const base = {
    prompt: raw.prompt,
    templateName: typeof raw.templateName === "string" ? raw.templateName.slice(0, 120) : "Custom",
    summaryLanguage: languageCode(raw, "summaryLanguage"),
    saveToVault: raw.saveToVault !== false,
    includeTranscript: raw.includeTranscript !== false,
  };
  if (raw.kind === "document") {
    if (typeof raw.text !== "string" || !raw.text.trim()) throw new RequestError("text must be the document's text.");
    if (raw.text.length > MAX_DOCUMENT_CHARS) {
      throw new RequestError(`The document is too long (${raw.text.length} characters, at most ${MAX_DOCUMENT_CHARS}).`);
    }
    return { ...base, kind: "document", document: validateDocument(raw.document), text: raw.text };
  }
  if (raw.kind !== undefined && raw.kind !== "video") throw new RequestError("kind must be video or document.");
  if (typeof raw.videoId !== "string" || !isVideoId(raw.videoId)) {
    throw new RequestError("videoId must be a YouTube video id.");
  }
  return { ...base, kind: "video", videoId: raw.videoId, language: languageCode(raw, "language") };
}

/** Blank lines separate paragraphs; each becomes one chunkable segment. */
export function documentSegments(text: string): TranscriptSegment[] {
  return text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .map((paragraph, index) => ({ start: index, text: paragraph }));
}

export const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

type StepUpdate = (id: JobStepId, state: JobStepState, detail?: string) => void;
/** Work still to do, as the sizes of its pieces. See `RateBook.estimate`. */
interface Work {
  rate: string;
  sizes: number[];
  fixedSize: number;
}
type Estimate = (...work: Work[]) => void;

interface Job {
  snapshot: JobSnapshot;
  controller: AbortController;
}

const STEP_ORDER: JobStepId[] = ["metadata", "transcript", "summary", "save"];

export class JobManager {
  readonly #deps: PipelineDeps;
  readonly #jobs = new Map<string, Job>();

  constructor(deps: PipelineDeps) {
    this.#deps = deps;
  }

  get(id: string): JobSnapshot | null {
    return this.#jobs.get(id)?.snapshot ?? null;
  }

  cancel(id: string): boolean {
    const job = this.#jobs.get(id);
    if (!job) return false;
    job.controller.abort();
    return true;
  }

  cancelAll(): void {
    for (const job of this.#jobs.values()) job.controller.abort();
  }

  start(request: SummarizeRequest): { snapshot: JobSnapshot; done: Promise<void> } {
    const snapshot: JobSnapshot = {
      id: randomUUID(),
      state: "running",
      steps: STEP_ORDER.map((id): JobStep => ({ id, state: "pending", detail: "" })),
      error: null,
      result: null,
      startedAt: Date.now(),
      finishedAt: null,
      estimatedTotalMs: null,
    };
    const job: Job = { snapshot, controller: new AbortController() };
    this.#jobs.set(snapshot.id, job);
    for (const id of [...this.#jobs.keys()].slice(0, -MAX_KEPT_JOBS)) {
      if (this.#jobs.get(id)?.snapshot.state !== "running") this.#jobs.delete(id);
    }
    return { snapshot, done: this.#run(job, request) };
  }

  async #run(job: Job, request: SummarizeRequest): Promise<void> {
    const { snapshot, controller } = job;
    const { signal } = controller;
    const step: StepUpdate = (id, state, detail = "") => {
      const target = snapshot.steps.find((candidate) => candidate.id === id);
      if (target) Object.assign(target, { state, detail });
    };
    const estimate: Estimate = (...work) => {
      let total = Date.now() - snapshot.startedAt;
      for (const { rate, sizes, fixedSize } of work) {
        const expected = this.#deps.rates.estimate(rate, sizes, fixedSize);
        if (expected === null) return;
        total += expected;
      }
      snapshot.estimatedTotalMs = Math.round(total);
    };
    let dir: string | null = null;

    try {
      dir = await mkdtemp(join(tmpdir(), "denote-web-"));
      const result =
        request.kind === "video"
          ? await this.#runVideo(request, dir, signal, step, estimate, snapshot.id)
          : await this.#runDocument(request, signal, step, estimate);
      if (request.saveToVault) {
        step("save", "running", "Writing the note");
        const created = this.#deps.now?.() ?? new Date();
        const note = buildNote(result, created, request.includeTranscript);
        result.notePath = await writeNote(this.#deps.libraryPath(), noteRelativePath(result), note);
        step("save", "done", result.notePath);
      } else {
        step("save", "skipped", "One-shot summary, not saved");
      }
      snapshot.result = result;
      snapshot.state = "done";
    } catch (error) {
      const running = snapshot.steps.find((candidate) => candidate.state === "running");
      if (signal.aborted) {
        snapshot.state = "cancelled";
        snapshot.error = "Cancelled.";
      } else {
        snapshot.state = "failed";
        snapshot.error = (error as Error).message || String(error);
        console.error(`[job ${snapshot.id}] Failed: ${snapshot.error}`);
      }
      if (running) Object.assign(running, { state: "failed", detail: snapshot.error });
    } finally {
      snapshot.finishedAt = Date.now();
      if (dir) {
        await rm(dir, { recursive: true, force: true }).catch((error: Error) =>
          console.error(`[job ${snapshot.id}] Could not remove ${dir}: ${error.message}`),
        );
      }
    }
  }

  async #summarize(
    prompt: string,
    variables: { source: string; title: string; channel: string; url: string; language: string },
    segments: TranscriptSegment[],
    opened: { chat: Chat; model: string; contextChars: number },
    signal: AbortSignal,
    step: StepUpdate,
    estimate: Estimate,
  ): Promise<string> {
    const { model, contextChars } = opened;
    const chat: Chat = async (text, chatSignal) => {
      const started = Date.now();
      const answer = await opened.chat(text, chatSignal);
      this.#deps.rates.record(modelRate(model), text.length, Date.now() - started);
      return answer;
    };
    step("summary", "running", `Summarizing with ${model}`);
    const summary = await summarize({
      prompt,
      variables,
      segments,
      contextChars,
      chat,
      signal,
      onProgress: (detail, remainingCalls) => {
        step("summary", "running", `${detail} (${model})`);
        estimate(modelWork(model, remainingCalls));
      },
    });
    step("summary", "done", model);
    return summary;
  }

  async #runDocument(
    request: DocumentSummarizeRequest,
    signal: AbortSignal,
    step: StepUpdate,
    estimate: Estimate,
  ): Promise<JobResult> {
    const { document } = request;
    step("metadata", "running", "Connecting to the model");
    const opened = await this.#deps.openChat(signal);
    step("metadata", "done", document.title);

    const segments = documentSegments(request.text);
    if (segments.length === 0) throw new Error("The document has no text to summarize.");
    const wordCount = countWords(request.text);
    step("transcript", "done", `${wordCount} words, ${segments.length} paragraphs`);

    const summaryLanguage = request.summaryLanguage ?? document.language;
    const summary = await this.#summarize(
      request.prompt,
      {
        source: SOURCE_LABELS[document.kind],
        title: document.title,
        channel: document.author ?? document.site,
        url: document.url,
        language: summaryLanguage ? languageName(summaryLanguage) : "the language of the content",
      },
      segments,
      opened,
      signal,
      step,
      estimate,
    );
    return {
      kind: document.kind,
      document,
      text: segments.map((segment) => segment.text).join("\n\n"),
      wordCount,
      summaryLanguage,
      summary,
      model: opened.model,
      templateName: request.templateName,
      notePath: null,
    };
  }

  async #runVideo(
    request: VideoSummarizeRequest,
    dir: string,
    signal: AbortSignal,
    step: StepUpdate,
    estimate: Estimate,
    jobId: string,
  ): Promise<JobResult> {
    step("metadata", "running", "Reading video details");
    const ytdlp = await this.#deps.ytdlp();
    const info = await ytdlp.fetchInfo(request.videoId, signal);
    const opened = await this.#deps.openChat(signal);
    step("metadata", "done", info.video.title);
    const seconds = info.video.durationSeconds;
    const expectedSummary = modelWork(opened.model, summaryCalls(seconds * SPOKEN_CHARS_PER_SECOND, opened.contextChars));

    let segments: TranscriptSegment[] = [];
    let transcriptSource: TranscriptSource = "whisper";
    let transcriptLanguage = request.language ?? info.video.language;
    const track = pickSubtitleTrack(info, request.language);
    if (track) {
      step("transcript", "running", `Downloading ${track.language} ${track.source}`);
      estimate(expectedSummary);
      try {
        segments = await ytdlp.downloadSubtitles(request.videoId, track, dir, signal);
        transcriptSource = track.source;
        transcriptLanguage = track.language.replace(/-orig$/, "");
      } catch (error) {
        if (signal.aborted) throw error;
        console.error(`[job ${jobId}] Subtitles failed, falling back to Whisper: ${(error as Error).message}`);
      }
    }
    if (segments.length === 0) {
      step("transcript", "running", "No subtitles: looking for Whisper");
      const transcribeAudio = await this.#deps.whisper();
      step("transcript", "running", "No subtitles: downloading audio");
      const wav = await ytdlp.downloadAudio(request.videoId, dir, signal);
      step("transcript", "running", "Transcribing with Whisper (this can take a while)");
      // Telling Whisper the spoken language is more reliable than letting it guess.
      estimate(whisperWork(seconds), expectedSummary);
      const started = Date.now();
      segments = await transcribeAudio(wav, request.language ?? info.video.language, dir, signal);
      this.#deps.rates.record(WHISPER_RATE, seconds, Date.now() - started);
      transcriptSource = "whisper";
      if (segments.length === 0) throw new Error("Whisper returned an empty transcript.");
    }
    step("transcript", "done", `${transcriptSource}, ${segments.length} lines`);

    const summaryLanguage = request.summaryLanguage ?? transcriptLanguage;
    const summary = await this.#summarize(
      request.prompt,
      {
        source: SOURCE_LABELS.video,
        title: info.video.title,
        channel: info.video.channel,
        url: info.video.url,
        language: summaryLanguage ? languageName(summaryLanguage) : "the language of the transcript",
      },
      segments,
      opened,
      signal,
      step,
      estimate,
    );
    return {
      kind: "video",
      video: info.video,
      transcriptSource,
      transcriptLanguage,
      summaryLanguage,
      transcript: segments,
      summary,
      model: opened.model,
      templateName: request.templateName,
      notePath: null,
    };
  }
}
