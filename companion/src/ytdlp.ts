import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { TranscriptSegment, TranscriptSource, VideoMetadata } from "../../shared/types.ts";
import { isVideoId, watchUrl } from "../../shared/youtube.ts";
import type { Runner } from "./exec.ts";
import { parseVtt } from "./vtt.ts";

export interface VideoInfo {
  video: VideoMetadata;
  manualTracks: string[];
  autoTracks: string[];
}

export interface SubtitleTrack {
  language: string;
  source: Extract<TranscriptSource, "subtitles" | "auto-captions">;
}

const COMMON_ARGS = ["--no-playlist", "--no-warnings", "--ignore-config"];

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function trackNames(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  return Object.keys(value).filter((name) => name !== "live_chat");
}

export function parseVideoInfo(json: string): VideoInfo {
  const raw = JSON.parse(json) as Record<string, unknown>;
  const id = str(raw.id);
  if (!isVideoId(id)) throw new Error("yt-dlp returned metadata without a valid video id.");
  const date = /^(\d{4})(\d{2})(\d{2})$/.exec(str(raw.upload_date));
  return {
    video: {
      id,
      url: watchUrl(id),
      title: str(raw.title) || id,
      channel: str(raw.channel) || str(raw.uploader) || "Unknown channel",
      channelUrl: str(raw.uploader_url) || str(raw.channel_url),
      durationSeconds: typeof raw.duration === "number" ? raw.duration : 0,
      uploadDate: date ? `${date[1]}-${date[2]}-${date[3]}` : null,
      language: str(raw.language) || null,
    },
    manualTracks: trackNames(raw.subtitles),
    autoTracks: trackNames(raw.automatic_captions),
  };
}

function matchLanguage(tracks: string[], language: string): string | undefined {
  const wanted = language.toLowerCase();
  const base = wanted.split("-")[0] ?? wanted;
  return (
    tracks.find((track) => track.toLowerCase() === `${base}-orig`) ??
    tracks.find((track) => track.toLowerCase() === wanted) ??
    tracks.find((track) => track.toLowerCase() === base) ??
    tracks.find((track) => track.toLowerCase().startsWith(`${base}-`))
  );
}

/**
 * Human subtitles win over auto captions. Without a requested language the
 * video's own language is used, so auto-translated tracks are never picked by accident.
 */
export function pickSubtitleTrack(info: VideoInfo, requested: string | null): SubtitleTrack | null {
  const original = info.autoTracks.find((track) => track.endsWith("-orig"))?.replace(/-orig$/, "");
  const preferences = requested ? [requested] : [info.video.language, original, "en"].filter((l) => l != null);

  for (const language of preferences) {
    const manual = matchLanguage(info.manualTracks, language);
    if (manual) return { language: manual, source: "subtitles" };
  }
  if (!requested && info.manualTracks[0]) return { language: info.manualTracks[0], source: "subtitles" };
  for (const language of preferences) {
    const auto = matchLanguage(info.autoTracks, language);
    if (auto) return { language: auto, source: "auto-captions" };
  }
  return null;
}

export interface YtDlp {
  fetchInfo(videoId: string, signal?: AbortSignal): Promise<VideoInfo>;
  downloadSubtitles(videoId: string, track: SubtitleTrack, dir: string, signal?: AbortSignal): Promise<TranscriptSegment[]>;
  downloadAudio(videoId: string, dir: string, signal?: AbortSignal): Promise<string>;
}

export function createYtDlp(binary: string, run: Runner): YtDlp {
  const target = (videoId: string) => {
    if (!isVideoId(videoId)) throw new Error("Invalid YouTube video id.");
    return watchUrl(videoId);
  };
  return {
    async fetchInfo(videoId, signal) {
      const { stdout } = await run(binary, [...COMMON_ARGS, "--dump-single-json", "--skip-download", target(videoId)], {
        timeoutMs: 90_000,
        signal,
      });
      return parseVideoInfo(stdout);
    },

    async downloadSubtitles(videoId, track, dir, signal) {
      await run(
        binary,
        [
          ...COMMON_ARGS,
          "--skip-download",
          track.source === "subtitles" ? "--write-subs" : "--write-auto-subs",
          "--sub-langs",
          track.language,
          "--sub-format",
          "vtt",
          "--output",
          join(dir, "subs.%(ext)s"),
          target(videoId),
        ],
        { timeoutMs: 120_000, signal },
      );
      const file = (await readdir(dir)).find((name) => name.startsWith("subs.") && name.endsWith(".vtt"));
      if (!file) throw new Error(`yt-dlp did not produce a ${track.language} subtitle file.`);
      return parseVtt(await readFile(join(dir, file), "utf8"));
    },

    async downloadAudio(videoId, dir, signal) {
      await run(
        binary,
        [
          ...COMMON_ARGS,
          "--format",
          "bestaudio/best",
          "--extract-audio",
          "--audio-format",
          "wav",
          "--postprocessor-args",
          "ffmpeg:-ar 16000 -ac 1",
          "--output",
          join(dir, "audio.%(ext)s"),
          target(videoId),
        ],
        { timeoutMs: 30 * 60_000, signal },
      );
      return join(dir, "audio.wav");
    },
  };
}
