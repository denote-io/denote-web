import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CompanionConfig,
  JobResult,
  JobSnapshot,
  JobStep,
  JobStepId,
  JobStepState,
  SummarizeRequest,
  TranscriptSegment,
  TranscriptSource,
} from "../../shared/types.ts";
import { languageName } from "../../shared/languages.ts";
import { isVideoId } from "../../shared/youtube.ts";
import type { Chat } from "./llm.ts";
import { buildNote, noteRelativePath, writeNote } from "./note.ts";
import { summarize } from "./summarize.ts";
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
  openChat: (signal: AbortSignal) => Promise<{ chat: Chat; model: string }>;
  now?: () => Date;
}

export class RequestError extends Error {}

const MAX_PROMPT_CHARS = 20_000;
const MAX_KEPT_JOBS = 20;

export function validateRequest(input: unknown): SummarizeRequest {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (typeof raw.videoId !== "string" || !isVideoId(raw.videoId)) {
    throw new RequestError("videoId must be a YouTube video id.");
  }
  if (typeof raw.prompt !== "string" || !raw.prompt.trim() || raw.prompt.length > MAX_PROMPT_CHARS) {
    throw new RequestError(`prompt must be a non-empty string of at most ${MAX_PROMPT_CHARS} characters.`);
  }
  const languageCode = (field: "language" | "summaryLanguage") => {
    const value = raw[field];
    const code = typeof value === "string" && value.trim() ? value.trim() : null;
    if (code && !/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(code)) {
      throw new RequestError(`${field} must be a language code such as en or it.`);
    }
    return code;
  };
  return {
    videoId: raw.videoId,
    prompt: raw.prompt,
    templateName: typeof raw.templateName === "string" ? raw.templateName.slice(0, 120) : "Custom",
    language: languageCode("language"),
    summaryLanguage: languageCode("summaryLanguage"),
    saveToVault: raw.saveToVault !== false,
  };
}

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
    const step = (id: JobStepId, state: JobStepState, detail = "") => {
      const target = snapshot.steps.find((candidate) => candidate.id === id);
      if (target) Object.assign(target, { state, detail });
    };
    let dir: string | null = null;

    try {
      dir = await mkdtemp(join(tmpdir(), "denote-web-"));
      const config = this.#deps.config();

      step("metadata", "running", "Reading video details");
      const ytdlp = await this.#deps.ytdlp();
      const info = await ytdlp.fetchInfo(request.videoId, signal);
      const { chat, model } = await this.#deps.openChat(signal);
      step("metadata", "done", info.video.title);

      let segments: TranscriptSegment[] = [];
      let transcriptSource: TranscriptSource = "whisper";
      let transcriptLanguage = request.language ?? info.video.language;
      const track = pickSubtitleTrack(info, request.language);
      if (track) {
        step("transcript", "running", `Downloading ${track.language} ${track.source}`);
        try {
          segments = await ytdlp.downloadSubtitles(request.videoId, track, dir, signal);
          transcriptSource = track.source;
          transcriptLanguage = track.language.replace(/-orig$/, "");
        } catch (error) {
          if (signal.aborted) throw error;
          console.error(`[job ${snapshot.id}] Subtitles failed, falling back to Whisper: ${(error as Error).message}`);
        }
      }
      if (segments.length === 0) {
        step("transcript", "running", "No subtitles: looking for Whisper");
        const transcribeAudio = await this.#deps.whisper();
        step("transcript", "running", "No subtitles: downloading audio");
        const wav = await ytdlp.downloadAudio(request.videoId, dir, signal);
        step("transcript", "running", "Transcribing with Whisper (this can take a while)");
        // Telling Whisper the spoken language is more reliable than letting it guess.
        segments = await transcribeAudio(wav, request.language ?? info.video.language, dir, signal);
        transcriptSource = "whisper";
        if (segments.length === 0) throw new Error("Whisper returned an empty transcript.");
      }
      step("transcript", "done", `${transcriptSource}, ${segments.length} lines`);

      const summaryLanguage = request.summaryLanguage ?? transcriptLanguage;
      step("summary", "running", `Summarizing with ${model}`);
      const summary = await summarize({
        prompt: request.prompt,
        variables: {
          title: info.video.title,
          channel: info.video.channel,
          url: info.video.url,
          language: summaryLanguage ? languageName(summaryLanguage) : "the language of the transcript",
        },
        segments,
        contextChars: config.llm.contextChars,
        chat,
        signal,
        onProgress: (detail) => step("summary", "running", `${detail} (${model})`),
      });
      step("summary", "done", model);

      const result: JobResult = {
        video: info.video,
        transcriptSource,
        transcriptLanguage,
        summaryLanguage,
        transcript: segments,
        summary,
        model,
        templateName: request.templateName,
        notePath: null,
      };
      if (request.saveToVault) {
        step("save", "running", "Writing the note");
        const created = this.#deps.now?.() ?? new Date();
        result.notePath = await writeNote(this.#deps.libraryPath(), noteRelativePath(result), buildNote(result, created));
        step("save", "done", result.notePath);
      } else {
        step("save", "skipped", "Not saved");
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
      if (dir) {
        await rm(dir, { recursive: true, force: true }).catch((error: Error) =>
          console.error(`[job ${snapshot.id}] Could not remove ${dir}: ${error.message}`),
        );
      }
    }
  }
}
