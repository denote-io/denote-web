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

export type JobStepId = "metadata" | "transcript" | "summary" | "save";
export type JobStepState = "pending" | "running" | "done" | "skipped" | "failed";

export interface JobStep {
  id: JobStepId;
  state: JobStepState;
  detail: string;
}

export type JobState = "running" | "done" | "failed" | "cancelled";

export interface JobResult {
  video: VideoMetadata;
  transcriptSource: TranscriptSource;
  transcriptLanguage: string | null;
  /** Language code the summary was requested in. */
  summaryLanguage: string | null;
  transcript: TranscriptSegment[];
  summary: string;
  model: string;
  templateName: string;
  notePath: string | null;
}

export interface JobSnapshot {
  id: string;
  state: JobState;
  steps: JobStep[];
  error: string | null;
  result: JobResult | null;
}

export interface SummarizeRequest {
  videoId: string;
  templateName: string;
  prompt: string;
  /** Transcript language code, or null for the video's own language. */
  language: string | null;
  /** Summary language code, or null to follow the transcript. */
  summaryLanguage: string | null;
  saveToVault: boolean;
}

export type LlmProvider = "auto" | "ollama" | "openai";
export type WhisperBackend = "auto" | "whisper-cpp" | "openai-whisper" | "mlx-whisper" | "endpoint";

export interface CompanionConfig {
  vaultPath: string;
  libraryFolder: string;
  llm: {
    provider: LlmProvider;
    baseUrl: string;
    model: string;
    ggufPath: string;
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
  videoId: string;
  title: string;
  channel: string;
  url: string;
  created: string;
  template: string;
  snippet: string;
}

export interface LibraryNote extends LibraryEntry {
  markdown: string;
}
