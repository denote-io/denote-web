export const COMPANION_DEFAULT_PORT = 47600;
export const COMPANION_API_VERSION = 1;

export type TranscriptSource = "subtitles" | "auto-captions" | "whisper";

export interface TranscriptSegment {
  start: number;
  text: string;
}

export interface VideoMetadata {
  id: string;
  url: string;
  title: string;
  channel: string;
  channelUrl: string;
  durationSeconds: number;
  uploadDate: string | null;
  language: string | null;
}

export type DocumentKind = "page" | "pdf";
export type SourceKind = "video" | DocumentKind;
export const KIND_LABELS: Record<SourceKind, string> = { video: "Video", page: "Page", pdf: "PDF" };

/** A web page or PDF the extension read in the browser. */
export interface DocumentMetadata {
  kind: DocumentKind;
  url: string;
  title: string;
  /** Host name, used like a YouTube channel for folders and per-site templates. */
  site: string;
  siteUrl: string;
  author: string | null;
  published: string | null;
  language: string | null;
}

export type JobStepId = "metadata" | "transcript" | "summary" | "save";
export type JobStepState = "pending" | "running" | "done" | "skipped" | "failed";

export interface JobStep {
  id: JobStepId;
  state: JobStepState;
  detail: string;
}

export type JobState = "running" | "done" | "failed" | "cancelled";

interface JobResultBase {
  /** Language code the summary was requested in. */
  summaryLanguage: string | null;
  summary: string;
  model: string;
  templateName: string;
  notePath: string | null;
}

export interface VideoJobResult extends JobResultBase {
  kind: "video";
  video: VideoMetadata;
  transcriptSource: TranscriptSource;
  transcriptLanguage: string | null;
  transcript: TranscriptSegment[];
}

export interface DocumentJobResult extends JobResultBase {
  kind: DocumentKind;
  document: DocumentMetadata;
  text: string;
  wordCount: number;
}

export type JobResult = VideoJobResult | DocumentJobResult;

export interface JobSnapshot {
  id: string;
  state: JobState;
  steps: JobStep[];
  error: string | null;
  result: JobResult | null;
  /** Epoch milliseconds. */
  startedAt: number;
  finishedAt: number | null;
  /** Expected duration of the whole job, or null until this computer has timed similar work. */
  estimatedTotalMs: number | null;
}

interface SummarizeRequestBase {
  templateName: string;
  prompt: string;
  /** Summary language code, or null to follow the source. */
  summaryLanguage: string | null;
  /** False makes a one-shot summary: shown in the panel, no note written. */
  saveToVault: boolean;
  /** Keep the transcript, page text or PDF text in the saved note. */
  includeTranscript: boolean;
}

export interface VideoSummarizeRequest extends SummarizeRequestBase {
  kind: "video";
  videoId: string;
  /** Transcript language code, or null for the video's own language. */
  language: string | null;
}

export interface DocumentSummarizeRequest extends SummarizeRequestBase {
  kind: "document";
  document: DocumentMetadata;
  text: string;
}

export type SummarizeRequest = VideoSummarizeRequest | DocumentSummarizeRequest;

/**
 * "auto" only looks for local models. The others are chosen explicitly:
 * subscription CLIs (claude, codex, gemini) and API keys send text to a cloud service.
 */
export type LlmProvider = "auto" | "ollama" | "openai" | "anthropic" | "claude-cli" | "codex-cli" | "gemini-cli";
export type LlmLocation = "local" | "subscription" | "api";
export type WhisperBackend = "auto" | "whisper-cpp" | "openai-whisper" | "mlx-whisper" | "endpoint";

export interface CompanionConfig {
  vaultPath: string;
  llm: {
    provider: LlmProvider;
    baseUrl: string;
    model: string;
    ggufPath: string;
    /** 0 means automatic: small chunks for local models, large ones for cloud models. */
    contextChars: number;
  };
  whisper: {
    backend: WhisperBackend;
    model: string;
    endpointUrl: string;
  };
}

export interface ToolStatus {
  name: string;
  available: boolean;
  detail: string;
}

export interface LlmStatus {
  available: boolean;
  provider: Exclude<LlmProvider, "auto"> | null;
  location: LlmLocation;
  baseUrl: string | null;
  models: string[];
  detail: string;
}

export interface CompanionStatus {
  apiVersion: number;
  version: string;
  libraryPath: string;
  tools: ToolStatus[];
  llm: LlmStatus;
  whisper: ToolStatus;
}

export interface LibraryEntry {
  path: string;
  kind: SourceKind;
  videoId: string | null;
  title: string;
  /** Channel for videos, site for pages and PDFs. */
  channel: string;
  url: string;
  created: string;
  template: string;
  snippet: string;
}

export interface LibraryNote extends LibraryEntry {
  markdown: string;
}

/** Most pages the read-later queue holds. */
export const READ_LATER_LIMIT = 500;

/** A page kept to read later. It lives in the extension and reaches the companion only to be written as a note. */
export interface ReadLaterItem {
  url: string;
  title: string;
  kind: SourceKind;
  /** Epoch milliseconds. */
  addedAt: number;
  read: boolean;
}
