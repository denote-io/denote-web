import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Runner } from "./exec.ts";
import { resolveWhisper, transcribe, whisperStatus } from "./whisper.ts";

const VTT = "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nmock whisper line\n";

describe.skipIf(process.platform === "win32")("whisper", () => {
  let root: string;
  let bin: string;
  let models: string;
  let env: NodeJS.ProcessEnv;

  const fakeBinary = async (name: string) => {
    await writeFile(join(bin, name), "#!/bin/sh\nexit 0\n");
    await chmod(join(bin, name), 0o755);
  };

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "denote-web-test-"));
    bin = join(root, "bin");
    models = join(root, "models");
    await mkdir(bin);
    await mkdir(models);
    env = { PATH: bin, WHISPER_MODEL_DIR: models };
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it("uses an explicit endpoint first in auto mode", async () => {
    const resolved = await resolveWhisper({ backend: "auto", model: "", endpointUrl: "http://127.0.0.1:9000" }, env);
    expect(resolved).toMatchObject({ backend: "endpoint", model: "whisper-1" });
  });

  it("reuses a ggml model already on disk for whisper.cpp", async () => {
    await fakeBinary("whisper-cli");
    await writeFile(join(models, "ggml-base.bin"), "");
    await writeFile(join(models, "ggml-small.bin"), "");
    const auto = await resolveWhisper({ backend: "auto", model: "", endpointUrl: "" }, env);
    expect(auto).toMatchObject({ backend: "whisper-cpp", binary: join(bin, "whisper-cli"), model: join(models, "ggml-base.bin") });
    const named = await resolveWhisper({ backend: "whisper-cpp", model: "small", endpointUrl: "" }, env);
    expect(named?.model).toBe(join(models, "ggml-small.bin"));
  });

  it("runs whisper.cpp and reads its VTT output", async () => {
    const calls: string[][] = [];
    const run: Runner = async (_command, args) => {
      calls.push(args);
      await writeFile(join(root, "whisper.vtt"), VTT);
      return { stdout: "", stderr: "" };
    };
    const segments = await transcribe(
      { backend: "whisper-cpp", binary: "whisper-cli", model: "/mock/ggml-base.bin", endpointUrl: "" },
      join(root, "audio.wav"),
      "pt-BR",
      root,
      run,
    );
    expect(segments).toEqual([{ start: 0, text: "mock whisper line" }]);
    expect(calls[0]).toEqual(expect.arrayContaining(["-m", "/mock/ggml-base.bin", "-l", "pt", "-ovtt"]));
  });

  it("runs openai-whisper with a default model", async () => {
    await fakeBinary("whisper");
    const resolved = await resolveWhisper({ backend: "auto", model: "", endpointUrl: "" }, env);
    expect(resolved?.backend).toBe("openai-whisper");
    const run: Runner = async (_command, args) => {
      expect(args).toEqual(expect.arrayContaining(["--model", "turbo", "--output_format", "vtt"]));
      expect(args).not.toContain("--language");
      await writeFile(join(root, "audio.vtt"), VTT);
      return { stdout: "", stderr: "" };
    };
    if (!resolved) throw new Error("expected a backend");
    expect(await transcribe(resolved, join(root, "audio.wav"), null, root, run)).toHaveLength(1);
  });

  it("uploads the audio to a transcription endpoint", async () => {
    let received = { type: "", body: "" };
    const server = createServer((incoming, response) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("end", () => {
        received = { type: incoming.headers["content-type"] ?? "", body: Buffer.concat(chunks).toString("utf8") };
        response.end(VTT);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      await writeFile(join(root, "audio.wav"), "mock audio");
      const endpointUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const run: Runner = async () => ({ stdout: "", stderr: "" });
      const whisper = { backend: "endpoint", binary: "", model: "whisper-1", endpointUrl } as const;
      expect(await transcribe(whisper, join(root, "audio.wav"), "it", root, run)).toEqual([{ start: 0, text: "mock whisper line" }]);
      expect(received.type).toMatch(/^multipart\/form-data; boundary=/);
      expect(received.body).toContain("mock audio");
      expect(received.body).toMatch(/name="language"\r\n\r\nit/);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("fails clearly when the backend wrote nothing", async () => {
    const run: Runner = async () => ({ stdout: "", stderr: "" });
    await expect(
      transcribe({ backend: "mlx-whisper", binary: "mlx_whisper", model: "", endpointUrl: "" }, "a.wav", null, root, run),
    ).rejects.toThrow(/without writing a transcript/);
  });

  it("reports what is missing", async () => {
    await fakeBinary("whisper-cli");
    const status = await whisperStatus({ backend: "auto", model: "", endpointUrl: "" }, env);
    expect(status.available).toBe(false);
    expect(status.detail).toMatch(/No Whisper backend found/);
  });
});
