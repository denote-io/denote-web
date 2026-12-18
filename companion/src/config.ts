import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import type { CompanionConfig, LlmProvider, WhisperBackend } from "../../shared/types.ts";

export const DEFAULT_CONFIG: CompanionConfig = {
  vaultPath: "",
  libraryFolder: "Denote Web",
  llm: { provider: "auto", baseUrl: "", model: "", ggufPath: "", contextChars: 0 },
  whisper: { backend: "auto", model: "", endpointUrl: "" },
};

const LLM_PROVIDERS: LlmProvider[] = ["auto", "ollama", "openai", "anthropic", "claude-cli", "codex-cli", "gemini-cli"];
const WHISPER_BACKENDS: WhisperBackend[] = ["auto", "whisper-cpp", "openai-whisper", "mlx-whisper", "endpoint"];

export class ConfigError extends Error {}

export function homeDir(env = process.env): string {
  if (env.DENOTE_WEB_HOME) return resolve(env.DENOTE_WEB_HOME);
  const base = env.XDG_CONFIG_HOME ? resolve(env.XDG_CONFIG_HOME) : join(homedir(), ".config");
  return join(base, "denote-web");
}

function text(value: unknown, fallback: string, field: string): string {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || value.length > 4096) throw new ConfigError(`${field} must be a string.`);
  return value.trim();
}

function oneOf<T extends string>(value: unknown, allowed: T[], fallback: T, field: string): T {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new ConfigError(`${field} must be one of: ${allowed.join(", ")}.`);
  }
  return value as T;
}

function localUrl(value: string, field: string): string {
  if (!value) return "";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(`${field} is not a valid URL.`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConfigError(`${field} must be an http or https URL.`);
  }
  return value.replace(/\/+$/, "");
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Validates untrusted input and fills gaps from `base`. */
export function normalizeConfig(input: unknown, base: CompanionConfig = DEFAULT_CONFIG): CompanionConfig {
  const raw = record(input);
  const llm = record(raw.llm);
  const whisper = record(raw.whisper);

  const vaultPath = text(raw.vaultPath, base.vaultPath, "vaultPath");
  if (vaultPath && !isAbsolute(vaultPath)) throw new ConfigError("vaultPath must be an absolute path.");

  const libraryFolder = text(raw.libraryFolder, base.libraryFolder, "libraryFolder");
  if (isAbsolute(libraryFolder) || libraryFolder.split(/[\\/]/).includes("..")) {
    throw new ConfigError("libraryFolder must be a folder inside the vault.");
  }

  const contextChars = llm.contextChars === undefined ? base.llm.contextChars : Number(llm.contextChars);
  if (!Number.isInteger(contextChars) || (contextChars !== 0 && (contextChars < 2000 || contextChars > 2_000_000))) {
    throw new ConfigError("llm.contextChars must be 0 (automatic) or an integer between 2000 and 2000000.");
  }

  return {
    vaultPath,
    libraryFolder,
    llm: {
      provider: oneOf(llm.provider, LLM_PROVIDERS, base.llm.provider, "llm.provider"),
      baseUrl: localUrl(text(llm.baseUrl, base.llm.baseUrl, "llm.baseUrl"), "llm.baseUrl"),
      model: text(llm.model, base.llm.model, "llm.model"),
      ggufPath: text(llm.ggufPath, base.llm.ggufPath, "llm.ggufPath"),
      contextChars,
    },
    whisper: {
      backend: oneOf(whisper.backend, WHISPER_BACKENDS, base.whisper.backend, "whisper.backend"),
      model: text(whisper.model, base.whisper.model, "whisper.model"),
      endpointUrl: localUrl(
        text(whisper.endpointUrl, base.whisper.endpointUrl, "whisper.endpointUrl"),
        "whisper.endpointUrl",
      ),
    },
  };
}

export function libraryPath(config: CompanionConfig, home: string): string {
  return config.vaultPath ? join(config.vaultPath, config.libraryFolder) : join(home, "library");
}

export async function writePrivate(file: string, content: string): Promise<void> {
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, content, { mode: 0o600 });
  await rename(temp, file);
  await chmod(file, 0o600);
}

export interface ConfigStore {
  readonly home: string;
  get(): CompanionConfig;
  update(input: unknown): Promise<CompanionConfig>;
}

export async function openConfigStore(home: string): Promise<ConfigStore> {
  await mkdir(home, { recursive: true, mode: 0o700 });
  const file = join(home, "config.json");
  let current = DEFAULT_CONFIG;
  try {
    current = normalizeConfig(JSON.parse(await readFile(file, "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error(`[config] Ignoring unreadable ${file}: ${(error as Error).message}`);
    }
  }
  return {
    home,
    get: () => current,
    async update(input) {
      const next = normalizeConfig(input, current);
      await writePrivate(file, `${JSON.stringify(next, null, 2)}\n`);
      current = next;
      return next;
    },
  };
}

export async function loadOrCreateToken(home: string): Promise<string> {
  await mkdir(home, { recursive: true, mode: 0o700 });
  const file = join(home, "token");
  try {
    const existing = (await readFile(file, "utf8")).trim();
    if (existing.length >= 32) return existing;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const token = randomBytes(32).toString("base64url");
  await writePrivate(file, `${token}\n`);
  return token;
}
