#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  COMPANION_API_VERSION,
  COMPANION_DEFAULT_PORT,
  type CompanionStatus,
  type ToolStatus,
} from "../../shared/types.ts";
import { homeDir, libraryPath, loadOrCreateToken, openConfigStore } from "./config.ts";
import { findExecutable, run } from "./exec.ts";
import { JobManager } from "./jobs.ts";
import { chooseModel, contextChars, createChat, detectLlm, modelLabel, stopLlamaServer } from "./llm.ts";
import { openRateBook } from "./rates.ts";
import { createCompanionServer } from "./server.ts";
import { resolveWhisper, transcribe, whisperStatus } from "./whisper.ts";
import { createYtDlp } from "./ytdlp.ts";

const USAGE = `denote-web companion

Usage:
  npm run companion [-- --port <port>]   Start the local service (default port ${COMPANION_DEFAULT_PORT})
  npm run doctor                         Check yt-dlp, ffmpeg, Whisper and the model
  npm run companion -- token             Print the pairing token
`;

function packageVersion(): string {
  const file = join(import.meta.dirname, "..", "..", "package.json");
  return (JSON.parse(readFileSync(file, "utf8")) as { version: string }).version;
}

async function toolStatus(name: string, versionArgs: string[], hint: string): Promise<ToolStatus> {
  const binary = await findExecutable([name]);
  if (!binary) return { name, available: false, detail: hint };
  try {
    const { stdout } = await run(binary, versionArgs, { timeoutMs: 15_000 });
    return { name, available: true, detail: `${stdout.split("\n")[0]?.trim() ?? ""} (${binary})` };
  } catch (error) {
    return { name, available: false, detail: (error as Error).message };
  }
}

function parsePort(args: string[]): number {
  const index = args.indexOf("--port");
  const raw = index === -1 ? process.env.DENOTE_WEB_PORT : args[index + 1];
  if (raw === undefined) return COMPANION_DEFAULT_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`Invalid port "${raw}". Use a number between 1024 and 65535.`);
  }
  return port;
}

async function main(args: string[]): Promise<number> {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const home = homeDir();
  const store = await openConfigStore(home);
  const token = await loadOrCreateToken(home);
  const library = () => libraryPath(store.get(), home);

  const status = async (): Promise<CompanionStatus> => {
    const [ytdlp, ffmpeg, llm, whisper] = await Promise.all([
      toolStatus("yt-dlp", ["--version"], "Install yt-dlp, for example: brew install yt-dlp"),
      toolStatus("ffmpeg", ["-version"], "Install ffmpeg (needed for Whisper), for example: brew install ffmpeg"),
      detectLlm(store.get().llm),
      whisperStatus(store.get().whisper),
    ]);
    return {
      apiVersion: COMPANION_API_VERSION,
      version: packageVersion(),
      libraryPath: library(),
      tools: [ytdlp, ffmpeg],
      llm,
      whisper,
    };
  };

  const command = args.find((arg) => !arg.startsWith("-") && !/^\d+$/.test(arg));
  if (command === "token") {
    console.log(token);
    return 0;
  }
  if (command === "doctor") {
    const report = await status();
    const rows: ToolStatus[] = [
      ...report.tools,
      report.whisper,
      { name: report.llm.location === "local" ? "local model" : "model", available: report.llm.available, detail: report.llm.detail },
    ];
    for (const row of rows) console.log(`${row.available ? "ok  " : "MISS"} ${row.name.padEnd(12)} ${row.detail}`);
    console.log(`     library      ${report.libraryPath}`);
    return report.tools[0]?.available && report.llm.available ? 0 : 1;
  }
  if (command) {
    console.error(`Unknown command "${command}".\n\n${USAGE}`);
    return 2;
  }

  const port = parsePort(args);
  const jobs = new JobManager({
    config: store.get,
    libraryPath: library,
    rates: await openRateBook(join(home, "rates.json")),
    async ytdlp() {
      const binary = await findExecutable(["yt-dlp"]);
      if (!binary) throw new Error("yt-dlp is not installed. Install it, for example: brew install yt-dlp");
      return createYtDlp(binary, run);
    },
    async whisper() {
      const resolved = await resolveWhisper(store.get().whisper);
      if (!resolved) throw new Error(`This video has no subtitles. ${(await whisperStatus(store.get().whisper)).detail}`);
      return (wav, language, dir, signal) => transcribe(resolved, wav, language, dir, run, signal);
    },
    async openChat() {
      const config = store.get().llm;
      const llm = await detectLlm(config, { startGguf: true });
      if (!llm.available) throw new Error(llm.detail);
      const model = chooseModel(llm, config.model);
      return {
        chat: createChat(llm, model),
        model: modelLabel(llm, model),
        contextChars: contextChars(llm, config.contextChars),
      };
    },
  });

  const server = createCompanionServer({
    token,
    jobs,
    getConfig: store.get,
    updateConfig: store.update,
    libraryPath: library,
    status,
  });

  const shutdown = () => {
    jobs.cancelAll();
    stopLlamaServer();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  return new Promise((resolve) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      console.error(
        error.code === "EADDRINUSE"
          ? `Port ${port} is already in use. Is the companion already running? Try --port <other>.`
          : `Could not start the companion: ${error.message}`,
      );
      resolve(1);
    });
    server.listen(port, "127.0.0.1", () => {
      console.log(`denote-web companion ${packageVersion()} listening on http://127.0.0.1:${port}`);
      console.log(`Library: ${library()}`);
      console.log(`Pairing token (paste it in the extension settings): ${token}`);
    });
  });
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code !== 0) process.exitCode = code;
  },
  (error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  },
);
