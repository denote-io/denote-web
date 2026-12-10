import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

export interface RunOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  cwd?: string;
  /** Written to the program's stdin, which is otherwise closed. */
  input?: string;
  env?: NodeJS.ProcessEnv;
}

export interface RunResult {
  stdout: string;
  stderr: string;
}

export type Runner = (command: string, args: string[], options?: RunOptions) => Promise<RunResult>;

export class CommandError extends Error {
  readonly command: string;
  readonly exitCode: number | null;
  readonly stderr: string;

  constructor(command: string, exitCode: number | null, stderr: string, reason?: string) {
    const tail = stderr.trim().split("\n").slice(-4).join("\n");
    super(`${command} ${reason ?? `exited with code ${exitCode}`}${tail ? `: ${tail}` : ""}`);
    this.name = "CommandError";
    this.command = command;
    this.exitCode = exitCode;
    this.stderr = stderr;
  }
}

const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/** Runs a program without a shell, so arguments are never interpreted. */
export const run: Runner = (command, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      signal: options.signal,
      stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    if (options.input !== undefined) {
      // A program that exits without reading stdin raises EPIPE; its exit code tells the real story.
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(options.input);
    }
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let size = 0;
    let timedOut = false;
    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill("SIGKILL");
        }, options.timeoutMs)
      : null;

    const collect = (target: Buffer[]) => (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_OUTPUT_BYTES) {
        child.kill("SIGKILL");
        return;
      }
      target.push(chunk);
    };
    child.stdout?.on("data", collect(stdout));
    child.stderr?.on("data", collect(stderr));
    child.on("error", (error) => {
      if (timer) clearTimeout(timer);
      reject(
        error.name === "AbortError"
          ? error
          : new CommandError(command, null, "", `could not start (${error.message})`),
      );
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      const err = Buffer.concat(stderr).toString("utf8");
      if (timedOut) {
        reject(new CommandError(command, code, err, `timed out after ${options.timeoutMs} ms`));
      } else if (size > MAX_OUTPUT_BYTES) {
        reject(new CommandError(command, code, err, "produced too much output"));
      } else if (code !== 0) {
        reject(new CommandError(command, code, err));
      } else {
        resolve({ stdout: Buffer.concat(stdout).toString("utf8"), stderr: err });
      }
    });
  });

const EXTRA_BIN_DIRS = ["/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local", "bin")];

export async function findExecutable(names: string[], env = process.env): Promise<string | null> {
  const dirs = [...(env.PATH ?? "").split(delimiter).filter(Boolean), ...EXTRA_BIN_DIRS];
  const extensions = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
  for (const name of names) {
    for (const dir of dirs) {
      for (const extension of extensions) {
        const candidate = join(dir, name + extension);
        try {
          await access(candidate, constants.X_OK);
          return candidate;
        } catch {
          // not here, keep looking
        }
      }
    }
  }
  return null;
}
