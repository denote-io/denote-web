import { openAsBlob } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import type { CompanionConfig, ToolStatus, TranscriptSegment, WhisperBackend } from "../../shared/types.ts";
import { findExecutable, type Runner } from "./exec.ts";
import { postLong } from "./http.ts";
import { parseVtt } from "./vtt.ts";

type ConcreteBackend = Exclude<WhisperBackend, "auto">;

export interface ResolvedWhisper {
  backend: ConcreteBackend;
  binary: string;
  model: string;
  endpointUrl: string;
}

const TIMEOUT_MS = 3 * 60 * 60_000;
const BINARIES: Record<Exclude<ConcreteBackend, "endpoint">, string[]> = {
  "whisper-cpp": ["whisper-cli", "whisper-cpp"],
  "mlx-whisper": ["mlx_whisper"],
  "openai-whisper": ["whisper"],
};

function modelDirs(env: NodeJS.ProcessEnv): string[] {
  return [
    env.WHISPER_MODEL_DIR,
    join(homedir(), ".cache", "whisper.cpp"),
    join(homedir(), ".cache", "whisper"),
    join(homedir(), "models"),
    "/opt/homebrew/share/whisper-cpp",
    "/usr/local/share/whisper-cpp",
  ].filter((dir): dir is string => Boolean(dir));
}

/** whisper.cpp needs a ggml model file: reuse one already on disk instead of downloading. */
async function findGgmlModel(configured: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  if (configured && isAbsolute(configured)) return configured;
  const wanted = configured ? `ggml-${configured}.bin` : null;
  for (const dir of modelDirs(env)) {
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      continue;
    }
    const models = names.filter((name) => /^ggml-.*\.bin$/.test(name) && !name.includes("for-tests")).sort();
    const match = wanted ? models.find((name) => name === wanted) : models[0];
    if (match) return join(dir, match);
  }
  return null;
}

export async function resolveWhisper(
  config: CompanionConfig["whisper"],
  env = process.env,
): Promise<ResolvedWhisper | null> {
  const order: ConcreteBackend[] =
    config.backend === "auto"
      ? [...(config.endpointUrl ? (["endpoint"] as const) : []), "whisper-cpp", "mlx-whisper", "openai-whisper"]
      : [config.backend];

  for (const backend of order) {
    if (backend === "endpoint") {
      if (config.endpointUrl) {
        return { backend, binary: "", model: config.model || "whisper-1", endpointUrl: config.endpointUrl };
      }
      continue;
    }
    const binary = await findExecutable(BINARIES[backend], env);
    if (!binary) continue;
    if (backend === "whisper-cpp") {
      const model = await findGgmlModel(config.model, env);
      if (!model) continue;
      return { backend, binary, model, endpointUrl: "" };
    }
    return { backend, binary, model: config.model, endpointUrl: "" };
  }
  return null;
}

export async function whisperStatus(config: CompanionConfig["whisper"], env = process.env): Promise<ToolStatus> {
  const resolved = await resolveWhisper(config, env);
  if (!resolved) {
    return {
      name: "whisper",
      available: false,
      detail:
        "No Whisper backend found. Install whisper.cpp (with a ggml model), mlx-whisper or openai-whisper, or set a transcription endpoint. Videos with subtitles still work.",
    };
  }
  const where = resolved.backend === "endpoint" ? resolved.endpointUrl : resolved.binary;
  return {
    name: "whisper",
    available: true,
    detail: `${resolved.backend} (${where}${resolved.model ? `, model ${basename(resolved.model)}` : ""})`,
  };
}

async function readVtt(dir: string, stem: string): Promise<TranscriptSegment[]> {
  const file = (await readdir(dir)).find((name) => name.startsWith(stem) && name.endsWith(".vtt"));
  if (!file) throw new Error("Whisper finished without writing a transcript.");
  return parseVtt(await readFile(join(dir, file), "utf8"));
}

async function transcribeViaEndpoint(
  whisper: ResolvedWhisper,
  wavPath: string,
  language: string | null,
  signal?: AbortSignal,
): Promise<TranscriptSegment[]> {
  const form = new FormData();
  form.set("file", await openAsBlob(wavPath, { type: "audio/wav" }), "audio.wav");
  form.set("model", whisper.model);
  form.set("response_format", "vtt");
  if (language) form.set("language", language);
  // Response encodes the form as multipart, boundary included.
  const encoded = new Response(form);
  const { status, text } = await postLong(`${whisper.endpointUrl}/v1/audio/transcriptions`, {
    headers: { "Content-Type": encoded.headers.get("content-type") ?? "multipart/form-data" },
    body: await encoded.bytes(),
    timeoutMs: TIMEOUT_MS,
    signal,
  });
  if (status < 200 || status > 299) throw new Error(`Transcription endpoint answered ${status}: ${text.slice(0, 300)}`);
  return parseVtt(text);
}

export async function transcribe(
  whisper: ResolvedWhisper,
  wavPath: string,
  language: string | null,
  dir: string,
  run: Runner,
  signal?: AbortSignal,
): Promise<TranscriptSegment[]> {
  const options = { timeoutMs: TIMEOUT_MS, signal };
  const lang = language?.split("-")[0] ?? null;
  switch (whisper.backend) {
    case "endpoint":
      return transcribeViaEndpoint(whisper, wavPath, lang, signal);
    case "whisper-cpp":
      await run(
        whisper.binary,
        ["-m", whisper.model, "-f", wavPath, "-l", lang ?? "auto", "-ovtt", "-of", join(dir, "whisper"), "-np"],
        options,
      );
      return readVtt(dir, "whisper");
    case "mlx-whisper":
      await run(
        whisper.binary,
        [
          wavPath,
          ...(whisper.model ? ["--model", whisper.model] : []),
          ...(lang ? ["--language", lang] : []),
          "--output-format",
          "vtt",
          "--output-dir",
          dir,
        ],
        options,
      );
      return readVtt(dir, "audio");
    case "openai-whisper":
      await run(
        whisper.binary,
        [
          wavPath,
          "--model",
          whisper.model || "turbo",
          ...(lang ? ["--language", lang] : []),
          "--output_format",
          "vtt",
          "--output_dir",
          dir,
        ],
        options,
      );
      return readVtt(dir, "audio");
  }
}
