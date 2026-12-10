import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import type { LlmProvider, LlmStatus } from "../../shared/types.ts";
import { findExecutable, run as defaultRun, type Runner } from "./exec.ts";

export type CliProvider = Extract<LlmProvider, "claude-cli" | "codex-cli" | "gemini-cli">;

interface CliSpec {
  binary: string;
  label: string;
  plan: string;
  /** Arguments for one prompt read from stdin; `outFile` is a fresh path for the final answer. */
  args: (model: string | null, outFile: string) => string[];
  /** Read the answer from `outFile` instead of stdout. */
  usesOutFile?: boolean;
  /** Variables removed so the CLI bills the subscription it is signed in with, not an API key. */
  dropEnv?: string[];
}

/**
 * Official CLIs run headless, with tools turned off or read-only, in an empty folder.
 * The transcript is untrusted text, so the model must not be able to act on it.
 */
export const CLI_PROVIDERS: Record<CliProvider, CliSpec> = {
  "claude-cli": {
    binary: "claude",
    label: "Claude Code",
    plan: "Claude Pro or Max",
    args: (model) => [
      "-p",
      "--output-format",
      "text",
      "--tools",
      "",
      "--safe-mode",
      "--no-session-persistence",
      ...(model ? ["--model", model] : []),
    ],
    dropEnv: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"],
  },
  "codex-cli": {
    binary: "codex",
    label: "Codex",
    plan: "ChatGPT Plus or Pro",
    args: (model, outFile) => [
      "exec",
      "--skip-git-repo-check",
      "--sandbox",
      "read-only",
      "--ephemeral",
      "--output-last-message",
      outFile,
      ...(model ? ["--model", model] : []),
      "-",
    ],
    usesOutFile: true,
  },
  "gemini-cli": {
    binary: "gemini",
    label: "Gemini CLI",
    plan: "Google account",
    args: (model) => [
      "--approval-mode",
      "plan",
      "--output-format",
      "text",
      ...(model ? ["--model", model] : []),
      "--prompt",
      "Follow the instructions in the input above.",
    ],
  },
};

export function isCliProvider(provider: LlmProvider): provider is CliProvider {
  return Object.hasOwn(CLI_PROVIDERS, provider);
}

export const ANTHROPIC_DEFAULT_MODEL = "claude-opus-5-5";
const ANTHROPIC_MAX_TOKENS = 16_000;
/** Server-side refusal fallback is offered on these models only. */
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"]);

export async function cliStatus(provider: CliProvider, find = findExecutable): Promise<LlmStatus> {
  const spec = CLI_PROVIDERS[provider];
  const binary = await find([spec.binary]);
  return {
    available: binary !== null,
    provider,
    location: "subscription",
    baseUrl: null,
    models: [],
    detail: binary
      ? `${spec.label} (${binary}) with your ${spec.plan} subscription. Text is sent to the provider.`
      : `${spec.label} is not installed. Install it and sign in with \`${spec.binary}\` once.`,
  };
}

export interface CliDeps {
  run?: Runner;
  find?: typeof findExecutable;
  timeoutMs?: number;
}

export function createCliChat(provider: CliProvider, model: string | null, deps: CliDeps = {}) {
  const spec = CLI_PROVIDERS[provider];
  const { run = defaultRun, find = findExecutable, timeoutMs = 30 * 60_000 } = deps;
  return async (prompt: string, signal?: AbortSignal): Promise<string> => {
    const binary = await find([spec.binary]);
    if (!binary) throw new Error(`${spec.label} is not installed or not on PATH.`);
    const dir = await mkdtemp(join(tmpdir(), "denote-web-llm-"));
    try {
      const outFile = join(dir, "answer.md");
      const env = { ...process.env };
      for (const name of spec.dropEnv ?? []) delete env[name];
      const { stdout } = await run(binary, spec.args(model, outFile), { cwd: dir, env, input: prompt, signal, timeoutMs });
      return spec.usesOutFile ? await readFile(outFile, "utf8") : stdout;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch((error: Error) =>
        console.error(`[llm] Could not remove ${dir}: ${error.message}`),
      );
    }
  };
}

function anthropicMessage(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return "Anthropic rejected the credentials. Run `ant auth login` or set ANTHROPIC_API_KEY before starting the companion.";
  }
  if (error instanceof Anthropic.RateLimitError) return "Anthropic rate limit reached. Try again in a minute.";
  if (error instanceof Anthropic.APIError) return `Anthropic API error ${error.status ?? ""}: ${error.message}`.trim();
  return (error as Error).message || String(error);
}

export type AnthropicFactory = () => Anthropic;
const defaultFactory: AnthropicFactory = () => new Anthropic();

export async function anthropicStatus(factory: AnthropicFactory = defaultFactory): Promise<LlmStatus> {
  const base = { provider: "anthropic" as const, location: "api" as const, baseUrl: null };
  try {
    const client = factory();
    const page = await client.models.list({ limit: 100 }, { timeout: 5000, maxRetries: 0 });
    const models = page.data.map((model) => model.id);
    return { ...base, available: true, models, detail: "Anthropic API (billed per token). Text is sent to Anthropic." };
  } catch (error) {
    return { ...base, available: false, models: [], detail: anthropicMessage(error) };
  }
}

export function createAnthropicChat(model: string, factory: AnthropicFactory = defaultFactory) {
  return async (prompt: string, signal?: AbortSignal): Promise<string> => {
    let response: Anthropic.Beta.BetaMessage;
    try {
      const fallback = FALLBACK_MODELS.has(model);
      response = await factory().beta.messages.create(
        {
          model,
          max_tokens: ANTHROPIC_MAX_TOKENS,
          messages: [{ role: "user", content: prompt }],
          ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
        },
        { signal },
      );
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error(anthropicMessage(error));
    }
    if (response.stop_reason === "refusal") {
      const reason = response.stop_details?.explanation;
      throw new Error(`${model} declined to summarize this content${reason ? `: ${reason}` : "."}`);
    }
    const text = response.content
      .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === "text")
      .map((block) => block.text)
      .join("");
    return response.stop_reason === "max_tokens" ? `${text}\n\n_(The answer was cut off at the output limit.)_` : text;
  };
}
