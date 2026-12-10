import type { JobResult } from "../../shared/types.ts";

/** Mock data shared by tests. Nothing here refers to a real video or channel. */
export const mockResult = (overrides: Partial<JobResult> = {}): JobResult => ({
  video: {
    id: "abcDEF12345",
    url: "https://www.youtube.com/watch?v=abcDEF12345",
    title: 'Mock: "quoted" title / part 1',
    channel: "Mock Channel",
    channelUrl: "https://www.youtube.com/@mockchannel",
    durationSeconds: 125,
    uploadDate: "2026-01-02",
    language: "en",
  },
  transcriptSource: "subtitles",
  transcriptLanguage: "en",
  summaryLanguage: "en",
  transcript: [
    { start: 0, text: "first line" },
    { start: 10, text: "second line" },
    { start: 70, text: "later line about gardening" },
  ],
  summary: "## TL;DR\nA mock summary.",
  model: "mock-llama",
  templateName: "Key points",
  notePath: null,
  ...overrides,
});
