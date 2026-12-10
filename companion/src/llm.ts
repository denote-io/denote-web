import { type ChildProcess, spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { createServer } from "node:net";
import type { CompanionConfig, LlmStatus } from "../../shared/types.ts";
import { findExecutable } from "./exec.ts";

type Provider = NonNullable<LlmStatus["provider"]>;
type LlmConfig = CompanionConfig["llm"];

const PROBE_TIMEOUT_MS = 1500;
const CHAT_TIMEOUT_MS = 30 * 60_000;

/** Well-known local endpoints: Ollama, llama.cpp server, LM Studio. */
const LOCAL_CANDIDATES: { provider: Provider; baseUrl: string }[] = [
  { provider: "ollama", baseUrl: "http://127.0.0.1:11434" },
  { provider: "openai", baseUrl: "http://127.0.0.1:8080" },
  { provider: "openai", baseUrl: "http://127.0.0.1:1234" },
];

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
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
  return { available: false, provider: null, baseUrl: null, models: [], detail };
}

export interface DetectOptions {
  /** Starting llama-server loads a model into memory, so status checks leave it off. */
  startGguf?: boolean;
}

export async function detectLlm(config: LlmConfig, options: DetectOptions = {}): Promise<LlmStatus> {
  const candidates = config.baseUrl
    ? (config.provider === "auto" ? (["ollama", "openai"] as const) : [config.provider]).map((provider) => ({
        provider,
        baseUrl: config.baseUrl,
      }))
    : LOCAL_CANDIDATES.filter((candidate) => config.provider === "auto" || candidate.provider === config.provider);

  for (const { provider, baseUrl } of candidates) {
    try {
      const models = await listModels(provider, baseUrl);
      if (models.length === 0 && provider === "ollama") continue;
      return { available: true, provider, baseUrl, models, detail: `${provider} at ${baseUrl}` };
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
        baseUrl: null,
        models: ready ? [config.ggufPath] : [],
        detail: ready
          ? `llama-server will load ${config.ggufPath} on first use`
          : "A .gguf model is configured but llama-server (llama.cpp) is not installed.",
      };
    }
    const baseUrl = await startLlamaServer(config.ggufPath);
    return { available: true, provider: "openai", baseUrl, models: [config.ggufPath], detail: `llama-server at ${baseUrl}` };
  }

  return unavailable(
    config.baseUrl
      ? `No local model answered at ${config.baseUrl}.`
      : "No local model found. Start Ollama, a llama.cpp server or LM Studio, or set a .gguf path in settings.",
  );
}

export function chooseModel(status: LlmStatus, configured: string): string {
  if (configured) return configured;
  const preferred = status.models.find((model) => /llama/i.test(model)) ?? status.models[0];
  if (!preferred) throw new Error("The local endpoint has no model loaded. Set a model name in settings.");
  return preferred;
}

export function cleanCompletion(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

export type Chat = (prompt: string, signal?: AbortSignal) => Promise<string>;

export function createChat(status: LlmStatus, model: string): Chat {
  if (!status.available || !status.provider || !status.baseUrl) throw new Error(status.detail);
  const { provider, baseUrl } = status;
  return async (prompt, signal) => {
    const messages = [{ role: "user", content: prompt }];
    const timeout = AbortSignal.timeout(CHAT_TIMEOUT_MS);
    const response = await fetch(provider === "ollama" ? `${baseUrl}/api/chat` : `${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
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
    const content = provider === "ollama" ? body.message?.content : body.choices?.[0]?.message?.content;
    const cleaned = cleanCompletion(content ?? "");
    if (!cleaned) throw new Error(`Model ${model} returned an empty answer.`);
    return cleaned;
  };
}
