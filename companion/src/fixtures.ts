import type { DocumentJobResult, VideoJobResult } from "../../shared/types.ts";

/** Mock data shared by tests. Nothing here refers to a real video, channel or site. */
export const mockResult = (overrides: Partial<VideoJobResult> = {}): VideoJobResult => ({
  kind: "video",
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

export const mockDocumentResult = (overrides: Partial<DocumentJobResult> = {}): DocumentJobResult => ({
  kind: "page",
  document: {
    kind: "page",
    url: "https://mock.example/articles/sourdough?ref=x",
    title: "Mock article: bread / basics",
    site: "mock.example",
    siteUrl: "https://mock.example",
    author: "Mock Author",
    published: "2026-02-03",
    language: "it",
  },
  text: "First paragraph about flour.\n\nSecond paragraph about water.",
  wordCount: 8,
  summaryLanguage: "en",
  summary: "## TL;DR\nMock page summary.",
  model: "mock-llama",
  templateName: "Key points",
  notePath: null,
  ...overrides,
});
