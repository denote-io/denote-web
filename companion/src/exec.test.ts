import { describe, expect, it } from "vitest";
import { CommandError, findExecutable, run } from "./exec.ts";

describe("run", () => {
  it("captures stdout without a shell", async () => {
    const { stdout } = await run(process.execPath, ["-e", "console.log(process.argv[1])", "$(echo injected); ls"]);
    expect(stdout.trim()).toBe("$(echo injected); ls");
  });

  it("reports the exit code and the end of stderr", async () => {
    const failure = run(process.execPath, ["-e", "console.error('mock failure'); process.exit(3)"]);
    await expect(failure).rejects.toBeInstanceOf(CommandError);
    await expect(failure).rejects.toThrow(/exited with code 3: mock failure/);
  });

  it("reports a missing program", async () => {
    await expect(run("/mock/does-not-exist", [])).rejects.toThrow(/could not start/);
  });

  it("kills a program that exceeds its timeout", async () => {
    await expect(run(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { timeoutMs: 100 })).rejects.toThrow(
      /timed out after 100 ms/,
    );
  });

  it("stops when aborted", async () => {
    const controller = new AbortController();
    const pending = run(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("findExecutable", () => {
  it("finds programs on PATH and returns null otherwise", async () => {
    expect(await findExecutable(["denote-web-mock-missing-binary"], { PATH: "/mock/empty" })).toBeNull();
  });
});
