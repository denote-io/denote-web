import { type ChildProcess, spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { createServer } from "node:net";
import type { CompanionConfig, LlmProvider, LlmStatus } from "../../shared/types.ts";
import { findExecutable } from "./exec.ts";
import {
  ANTHROPIC_DEFAULT_MODEL,
  anthropicStatus,
  CLI_PROVIDERS,
  cliStatus,
  createAnthropicChat,
  createCliChat,
  isCliProvider,
} from "./llm-cloud.ts";

type Provider = Extract<LlmProvider, "ollama" | "openai">;
type LlmConfig = CompanionConfig["llm"];

const PROBE_TIMEOUT_MS = 1500;
const CHAT_TIMEOUT_MS = 30 * 60_000;

/** Well-known local endpoints: Ollama, llama.cpp server, LM Studio. */
const LOCAL_CANDIDATES: { provider: Provider; baseUrl: string }[] = [
  { provider: "ollama", baseUrl: "http://127.0.0.1:11434" },
  { provider: "openai", baseUrl: "http://127.0.0.1:8080" },
  { provider: "openai", baseUrl: "http://127.0.0.1:1234" },
];

export function isLoopback(baseUrl: string): boolean {
  try {
    return ["127.0.0.1", "localhost", "[::1]"].includes(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

/** Hosted OpenAI-compatible APIs (OpenAI, OpenRouter, Groq...) take the key from OPENAI_API_KEY. */
function authHeaders(baseUrl: string): Record<string, string> {
  const key = process.env.OPENAI_API_KEY;
  return key && !isLoopback(baseUrl) ? { Authorization: `Bearer ${key}` } : {};
}

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  const response = await fetch(url, {
    headers: authHeaders(url),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function names(list: unknown, key: string): string[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => (item && typeof item === "object" ? (item as Record<string, unknown>)[key] : null))
    .filter((name): name is string => typeof name === "string");
}

async function listModels(provider: Provider, baseUrl: string): Promise<string[]> {
  if (provider === "ollama") {
    const body = (await getJson(`${baseUrl}/api/tags`)) as { models?: unknown };
    return names(body.models, "name");
  }
  const body = (await getJson(`${baseUrl}/v1/models`)) as { data?: unknown };
  return names(body.data, "id");
}

let llamaServer: { child: ChildProcess; baseUrl: string; ggufPath: string } | null = null;

export function stopLlamaServer(): void {
  llamaServer?.child.kill();
  llamaServer = null;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (address && typeof address === "object" ? resolve(address.port) : reject(new Error("No free port."))));
    });
  });
}

/** Serves an existing .gguf file through llama.cpp so no second copy of the model is needed. */
async function startLlamaServer(ggufPath: string): Promise<string> {
  if (llamaServer?.ggufPath === ggufPath && llamaServer.child.exitCode === null) return llamaServer.baseUrl;
  stopLlamaServer();
  await access(ggufPath);
  const binary = await findExecutable(["llama-server"]);
  if (!binary) throw new Error("A .gguf model is configured but llama-server (llama.cpp) is not installed.");
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(binary, ["-m", ggufPath, "--host", "127.0.0.1", "--port", String(port), "-c", "8192"], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-2000);
  });
  llamaServer = { child, baseUrl, ggufPath };
  console.error(`[llm] Starting llama-server for ${ggufPath} on ${baseUrl}`);

  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      llamaServer = null;
      throw new Error(`llama-server exited while loading the model: ${stderr.trim().split("\n").slice(-3).join("\n")}`);
    }
    try {
      await getJson(`${baseUrl}/health`);
      return baseUrl;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  stopLlamaServer();
  throw new Error("llama-server did not become ready within 3 minutes.");
}

function unavailable(detail: string): LlmStatus {
  return { available: false, provider: null, location: "local", baseUrl: null, models: [], detail };
}

export interface DetectOptions {
  /** Starting llama-server loads a model into memory, so status checks leave it off. */
  startGguf?: boolean;
}

export async function detectLlm(config: LlmConfig, options: DetectOptions = {}): Promise<LlmStatus> {
  if (isCliProvider(config.provider)) return cliStatus(config.provider);
  if (config.provider === "anthropic") return anthropicStatus();
  const provider = config.provider;
  const candidates = config.baseUrl
    ? (provider === "auto" ? (["ollama", "openai"] as const) : [provider]).map((candidate) => ({
        provider: candidate,
        baseUrl: config.baseUrl,
      }))
    : LOCAL_CANDIDATES.filter((candidate) => provider === "auto" || candidate.provider === provider);

  for (const candidate of candidates) {
    try {
      const models = await listModels(candidate.provider, candidate.baseUrl);
      if (models.length === 0 && candidate.provider === "ollama") continue;
      const local = isLoopback(candidate.baseUrl);
      return {
        available: true,
        provider: candidate.provider,
        location: local ? "local" : "api",
        baseUrl: candidate.baseUrl,
        models,
        detail: `${candidate.provider} at ${candidate.baseUrl}${local ? "" : ". Text is sent to this service."}`,
      };
    } catch {
      // endpoint not reachable, try the next one
    }
  }

  if (config.ggufPath) {
    if (!options.startGguf) {
      const ready = (await findExecutable(["llama-server"])) !== null;
      return {
        available: ready,
        provider: ready ? "openai" : null,
        location: "local",
        baseUrl: null,
        models: ready ? [config.ggufPath] : [],
        detail: ready
          ? `llama-server will load ${config.ggufPath} on first use`
          : "A .gguf model is configured but llama-server (llama.cpp) is not installed.",
      };
    }
    const baseUrl = await startLlamaServer(config.ggufPath);
    return {
      available: true,
      provider: "openai",
      location: "local",
      baseUrl,
      models: [config.ggufPath],
      detail: `llama-server at ${baseUrl}`,
    };
  }

  return unavailable(
    config.baseUrl
      ? `No local model answered at ${config.baseUrl}.`
      : "No local model found. Start Ollama, a llama.cpp server or LM Studio, or set a .gguf path in settings.",
  );
}

/** Empty for subscription CLIs: they use the model picked in the CLI itself. */
export function chooseModel(status: LlmStatus, configured: string): string {
  if (configured) return configured;
  if (status.provider && isCliProvider(status.provider)) return "";
  if (status.provider === "anthropic") return ANTHROPIC_DEFAULT_MODEL;
  const preferred = status.models.find((model) => /llama/i.test(model)) ?? status.models[0];
  if (!preferred) throw new Error("The local endpoint has no model loaded. Set a model name in settings.");
  return preferred;
}

export function modelLabel(status: LlmStatus, model: string): string {
  if (model) return model;
  return status.provider && isCliProvider(status.provider) ? `${CLI_PROVIDERS[status.provider].label} default` : "default";
}

const LOCAL_CONTEXT_CHARS = 24_000;
const CLOUD_CONTEXT_CHARS = 400_000;

/** Local models get small chunks; cloud models read most documents in one go. */
export function contextChars(status: LlmStatus, configured: number): number {
  if (configured > 0) return configured;
  return status.location === "local" ? LOCAL_CONTEXT_CHARS : CLOUD_CONTEXT_CHARS;
}

export function cleanCompletion(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

export type Chat = (prompt: string, signal?: AbortSignal) => Promise<string>;

function withCleanup(chat: Chat, label: string): Chat {
  return async (prompt, signal) => {
    const cleaned = cleanCompletion(await chat(prompt, signal));
    if (!cleaned) throw new Error(`Model ${label} returned an empty answer.`);
    return cleaned;
  };
}

export function createChat(status: LlmStatus, model: string): Chat {
  if (!status.available || !status.provider) throw new Error(status.detail);
  const label = modelLabel(status, model);
  if (isCliProvider(status.provider)) return withCleanup(createCliChat(status.provider, model || null), label);
  if (status.provider === "anthropic") return withCleanup(createAnthropicChat(model), label);
  if (!status.baseUrl) throw new Error(status.detail);
  const { provider, baseUrl } = status;
  return withCleanup(async (prompt, signal) => {
    const messages = [{ role: "user", content: prompt }];
    const timeout = AbortSignal.timeout(CHAT_TIMEOUT_MS);
    const response = await fetch(provider === "ollama" ? `${baseUrl}/api/chat` : `${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(baseUrl) },
      body: JSON.stringify(
        provider === "ollama"
          ? { model, messages, stream: false, options: { num_ctx: 8192, temperature: 0.3 } }
          : { model, messages, stream: false, temperature: 0.3 },
      ),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) {
      throw new Error(`Model ${model} answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
    }
    const body = (await response.json()) as {
      message?: { content?: string };
      choices?: { message?: { content?: string } }[];
    };
    return (provider === "ollama" ? body.message?.content : body.choices?.[0]?.message?.content) ?? "";
  }, label);
}
