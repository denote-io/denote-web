import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SummarizeRequest } from "../../shared/types.ts";
import { DEFAULT_CONFIG } from "./config.ts";
import { JobManager, type PipelineDeps, validateRequest } from "./jobs.ts";
import type { VideoInfo, YtDlp } from "./ytdlp.ts";

const request: SummarizeRequest = {
  videoId: "abcDEF12345",
  templateName: "Key points",
  prompt: "Summarize {{title}}: {{transcript}}",
  language: null,
  saveToVault: true,
};

const videoInfo = (tracks: Partial<Pick<VideoInfo, "manualTracks" | "autoTracks">> = {}): VideoInfo => ({
  video: {
    id: "abcDEF12345",
    url: "https://www.youtube.com/watch?v=abcDEF12345",
    title: "Mock video",
    channel: "Mock Channel",
    channelUrl: "https://www.youtube.com/@mockchannel",
    durationSeconds: 90,
    uploadDate: "2026-01-02",
    language: "en",
  },
  manualTracks: tracks.manualTracks ?? ["en"],
  autoTracks: tracks.autoTracks ?? [],
});

describe("validateRequest", () => {
  it("accepts a valid request and applies defaults", () => {
    expect(validateRequest({ videoId: "abcDEF12345", prompt: "p" })).toEqual({
      videoId: "abcDEF12345",
      prompt: "p",
      templateName: "Custom",
      language: null,
      saveToVault: true,
    });
  });

  it.each([
    [{ videoId: "abcDEF12345; rm -rf /", prompt: "p" }, /videoId/],
    [{ videoId: "abcDEF12345", prompt: "  " }, /prompt/],
    [{ videoId: "abcDEF12345", prompt: "p".repeat(20_001) }, /prompt/],
    [{ videoId: "abcDEF12345", prompt: "p", language: "en --exec" }, /language/],
    [null, /videoId/],
  ])("rejects %j", (input, message) => {
    expect(() => validateRequest(input)).toThrow(message);
  });
});

describe("JobManager", () => {
  let library: string;
  let tempDirs: string[];

  const makeDeps = (overrides: Partial<Omit<PipelineDeps, "ytdlp">> & { ytdlp?: Partial<YtDlp> } = {}): PipelineDeps => {
    const ytdlp: YtDlp = {
      fetchInfo: async () => videoInfo(),
      downloadSubtitles: async (_id, _track, dir) => {
        tempDirs.push(dir);
        return [{ start: 0, text: "subtitle line" }];
      },
      downloadAudio: async (_id, dir) => join(dir, "audio.wav"),
      ...overrides.ytdlp,
    };
    return {
      config: () => DEFAULT_CONFIG,
      libraryPath: () => library,
      whisper: async () => async () => [{ start: 0, text: "whisper line" }],
      openChat: async () => ({ chat: async (prompt) => `SUMMARY OF: ${prompt}`, model: "mock-llama" }),
      now: () => new Date("2026-03-04T05:06:07Z"),
      ...overrides,
      ytdlp: async () => ytdlp,
    };
  };

  beforeEach(async () => {
    library = await mkdtemp(join(tmpdir(), "denote-web-test-"));
    tempDirs = [];
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => rm(library, { recursive: true, force: true }));

  it("summarizes subtitles, saves a note and cleans its temp folder", async () => {
    const manager = new JobManager(makeDeps());
    const { snapshot, done } = manager.start(request);
    expect(snapshot.state).toBe("running");
    await done;

    const finished = manager.get(snapshot.id);
    expect(finished?.state).toBe("done");
    expect(finished?.steps.map((step) => step.state)).toEqual(["done", "done", "done", "done"]);
    expect(finished?.result).toMatchObject({
      transcriptSource: "subtitles",
      model: "mock-llama",
      summary: "SUMMARY OF: Summarize Mock video: subtitle line",
    });
    const notePath = finished?.result?.notePath ?? "";
    expect(notePath).toBe(join(library, "Mock Channel", "Mock video [abcDEF12345].md"));
    expect(await readFile(notePath, "utf8")).toContain("transcript_source: subtitles");
    await expect(readdir(tempDirs[0] ?? "")).rejects.toThrow();
  });

  it("falls back to Whisper when there are no subtitles", async () => {
    const downloadAudio = vi.fn(async (_id: string, dir: string) => join(dir, "audio.wav"));
    const manager = new JobManager(
      makeDeps({ ytdlp: { fetchInfo: async () => videoInfo({ manualTracks: [], autoTracks: [] }), downloadAudio } }),
    );
    const { snapshot, done } = manager.start(request);
    await done;
    expect(downloadAudio).toHaveBeenCalledOnce();
    expect(manager.get(snapshot.id)?.result).toMatchObject({ transcriptSource: "whisper" });
  });

  it("falls back to Whisper when the subtitle download fails", async () => {
    const manager = new JobManager(
      makeDeps({
        ytdlp: {
          downloadSubtitles: async () => {
            throw new Error("HTTP Error 429");
          },
        },
      }),
    );
    const { snapshot, done } = manager.start(request);
    await done;
    expect(manager.get(snapshot.id)?.result?.transcriptSource).toBe("whisper");
  });

  it("explains a missing Whisper backend without downloading audio", async () => {
    const downloadAudio = vi.fn(async () => "never");
    const manager = new JobManager(
      makeDeps({
        ytdlp: { fetchInfo: async () => videoInfo({ manualTracks: [] }), downloadAudio },
        whisper: async () => {
          throw new Error("This video has no subtitles. No Whisper backend found.");
        },
      }),
    );
    const { snapshot, done } = manager.start(request);
    await done;
    const failed = manager.get(snapshot.id);
    expect(failed?.state).toBe("failed");
    expect(failed?.error).toMatch(/No Whisper backend/);
    expect(failed?.steps.find((step) => step.id === "transcript")?.state).toBe("failed");
    expect(downloadAudio).not.toHaveBeenCalled();
  });

  it("fails before any download when no local model is available", async () => {
    const downloadSubtitles = vi.fn(async () => []);
    const manager = new JobManager(
      makeDeps({
        ytdlp: { downloadSubtitles },
        openChat: async () => {
          throw new Error("No local model found.");
        },
      }),
    );
    const { snapshot, done } = manager.start(request);
    await done;
    expect(manager.get(snapshot.id)).toMatchObject({ state: "failed", error: "No local model found." });
    expect(downloadSubtitles).not.toHaveBeenCalled();
  });

  it("skips saving when asked", async () => {
    const manager = new JobManager(makeDeps());
    const { snapshot, done } = manager.start({ ...request, saveToVault: false });
    await done;
    expect(manager.get(snapshot.id)?.result?.notePath).toBeNull();
    expect(manager.get(snapshot.id)?.steps.at(-1)?.state).toBe("skipped");
    expect(await readdir(library)).toEqual([]);
  });

  it("can be cancelled while the model is working", async () => {
    const manager = new JobManager(
      makeDeps({
        openChat: async (signal) => ({
          model: "mock-llama",
          chat: () =>
            new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))),
        }),
      }),
    );
    const { snapshot, done } = manager.start(request);
    await vi.waitFor(() => expect(manager.get(snapshot.id)?.steps[2]?.state).toBe("running"));
    expect(manager.cancel(snapshot.id)).toBe(true);
    await done;
    expect(manager.get(snapshot.id)).toMatchObject({ state: "cancelled", result: null });
    expect(manager.cancel("missing")).toBe(false);
  });
});
