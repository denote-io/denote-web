import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Runner } from "./exec.ts";
import { createYtDlp, parseVideoInfo, pickSubtitleTrack, type VideoInfo } from "./ytdlp.ts";

const info = (overrides: Partial<VideoInfo> & { language?: string | null } = {}): VideoInfo => ({
  video: {
    id: "abcDEF12345",
    url: "https://www.youtube.com/watch?v=abcDEF12345",
    title: "Mock video",
    channel: "Mock Channel",
    channelUrl: "https://www.youtube.com/@mockchannel",
    durationSeconds: 60,
    uploadDate: null,
    language: overrides.language === undefined ? "en" : overrides.language,
  },
  manualTracks: overrides.manualTracks ?? [],
  autoTracks: overrides.autoTracks ?? [],
});

describe("parseVideoInfo", () => {
  it("maps yt-dlp json", () => {
    const parsed = parseVideoInfo(
      JSON.stringify({
        id: "abcDEF12345",
        title: "Mock video",
        channel: "Mock Channel",
        uploader_url: "https://www.youtube.com/@mockchannel",
        duration: 754,
        upload_date: "20260102",
        language: "en",
        subtitles: { en: [], live_chat: [] },
        automatic_captions: { "en-orig": [], en: [], it: [] },
      }),
    );
    expect(parsed.video).toMatchObject({ uploadDate: "2026-01-02", durationSeconds: 754, channel: "Mock Channel" });
    expect(parsed.manualTracks).toEqual(["en"]);
    expect(parsed.autoTracks).toEqual(["en-orig", "en", "it"]);
  });

  it("rejects metadata without a valid id", () => {
    expect(() => parseVideoInfo(JSON.stringify({ id: "../etc" }))).toThrow(/valid video id/);
  });
});

describe("pickSubtitleTrack", () => {
  it("prefers human subtitles in the video language", () => {
    expect(pickSubtitleTrack(info({ manualTracks: ["it", "en-US"], autoTracks: ["en"] }), null)).toEqual({
      language: "en-US",
      source: "subtitles",
    });
  });

  it("uses any human track before auto captions when no language was asked", () => {
    expect(pickSubtitleTrack(info({ manualTracks: ["it"], autoTracks: ["en"] }), null)?.language).toBe("it");
  });

  it("uses original auto captions rather than a translation", () => {
    expect(pickSubtitleTrack(info({ language: null, autoTracks: ["en", "it", "it-orig"] }), null)).toEqual({
      language: "it-orig",
      source: "auto-captions",
    });
  });

  it("honours a requested language and does not substitute another", () => {
    const video = info({ manualTracks: ["en"], autoTracks: ["en", "it"] });
    expect(pickSubtitleTrack(video, "it")).toEqual({ language: "it", source: "auto-captions" });
    expect(pickSubtitleTrack(video, "ja")).toBeNull();
  });

  it("returns null without any track", () => {
    expect(pickSubtitleTrack(info(), null)).toBeNull();
  });
});

describe("createYtDlp", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "denote-web-test-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("never passes anything but a canonical watch url", async () => {
    const calls: string[][] = [];
    const run: Runner = async (_command, args) => {
      calls.push(args);
      return { stdout: JSON.stringify({ id: "abcDEF12345", title: "Mock" }), stderr: "" };
    };
    const ytdlp = createYtDlp("yt-dlp", run);
    await ytdlp.fetchInfo("abcDEF12345");
    expect(calls[0]?.at(-1)).toBe("https://www.youtube.com/watch?v=abcDEF12345");
    expect(calls[0]).toContain("--no-playlist");
    await expect(ytdlp.fetchInfo("--exec=rm -rf")).rejects.toThrow(/Invalid YouTube video id/);
    expect(calls).toHaveLength(1);
  });

  it("downloads and parses the chosen subtitle track", async () => {
    const run: Runner = async (_command, args) => {
      expect(args).toContain("--write-auto-subs");
      expect(args[args.indexOf("--sub-langs") + 1]).toBe("en-orig");
      await writeFile(join(dir, "subs.en-orig.vtt"), "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nmock line\n");
      return { stdout: "", stderr: "" };
    };
    const segments = await createYtDlp("yt-dlp", run).downloadSubtitles(
      "abcDEF12345",
      { language: "en-orig", source: "auto-captions" },
      dir,
    );
    expect(segments).toEqual([{ start: 1, text: "mock line" }]);
  });

  it("fails clearly when yt-dlp writes no subtitle file", async () => {
    const run: Runner = async () => ({ stdout: "", stderr: "" });
    await expect(
      createYtDlp("yt-dlp", run).downloadSubtitles("abcDEF12345", { language: "en", source: "subtitles" }, dir),
    ).rejects.toThrow(/did not produce a en subtitle file/);
  });
});
