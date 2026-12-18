import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mockDocumentResult, mockResult } from "./fixtures.ts";
import { buildNote, noteRelativePath, parseFrontmatter, slug, writeNote } from "./note.ts";

describe("slug", () => {
  it.each([
    ['a/b\\c:d*e?"f<g>h|i#j[k]', "a-b-c-d-e-f-g-h-i-j-k"],
    ["L'anno prossimo: Perché È così?", "lanno-prossimo-perche-e-cosi"],
    ["../..", ""],
    ["  Trailing dots... ", "trailing-dots"],
    ["日本語 タイトル", "日本語-タイトル"],
    ["x".repeat(300), "x".repeat(100)],
  ])("turns %j into %j", (value, expected) => {
    expect(slug(value)).toBe(expected);
  });

  it("limits bytes, not characters, without splitting one", () => {
    expect(slug("語".repeat(200))).toBe("語".repeat(33));
  });
});

describe("buildNote", () => {
  const note = buildNote(mockResult(), new Date("2026-03-04T05:06:07Z"), true);

  it("writes frontmatter that round-trips", () => {
    expect(parseFrontmatter(note).fields).toMatchObject({
      title: 'Mock: "quoted" title / part 1',
      source: "denote-web",
      video_id: "abcDEF12345",
      channel: "Mock Channel",
      published: "2026-01-02",
      duration: "2:05",
      language: "en",
      summary_language: "en",
      transcript_source: "subtitles",
      template: "Key points",
      model: "mock-llama",
      created: "2026-03-04T05:06:07.000Z",
      tags: "[youtube, denote-web]",
    });
  });

  it("has a summary and a timestamped transcript", () => {
    const { body } = parseFrontmatter(note);
    expect(body).toContain("## Summary\n\n### TL;DR\nA mock summary.");
    expect(body).toContain("[0:00](https://www.youtube.com/watch?v=abcDEF12345) first line second line");
    expect(body).toContain("[1:10](https://www.youtube.com/watch?v=abcDEF12345&t=70s) later line about gardening");
  });

  it("places the note under the channel folder", () => {
    const at = (channelUrl: string, channel = "Mock Channel") => {
      const result = mockResult();
      return noteRelativePath({ ...result, video: { ...result.video, channel, channelUrl } });
    };
    const file = "mock-quoted-title-part-1-abcDEF12345.md";
    // Only the video id keeps its capitals: it is case-sensitive.
    expect(at("https://www.youtube.com/@MockHandle")).toBe(join("youtube", "mockhandle-mock-channel", file));
    expect(at("https://www.youtube.com/@Caff%C3%A8%20Mock/")).toBe(join("youtube", "caffe-mock-mock-channel", file));
    expect(at("https://www.youtube.com/@mockbaker", "MockBaker")).toBe(join("youtube", "mockbaker", file));
    expect(at("https://www.youtube.com/channel/UCmock123")).toBe(join("youtube", "mock-channel", file));
    expect(at("")).toBe(join("youtube", "mock-channel", file));
    expect(at("", "")).toBe(join("youtube", "unknown-channel", file));
  });
});

describe("buildNote for documents", () => {
  it("writes a page note with its text", () => {
    const note = buildNote(mockDocumentResult(), new Date("2026-03-04T05:06:07Z"), true);
    const { fields, body } = parseFrontmatter(note);
    expect(fields).toMatchObject({
      title: "Mock article: bread / basics",
      kind: "page",
      url: "https://mock.example/articles/sourdough?ref=x",
      site: "mock.example",
      author: "Mock Author",
      words: "8",
      language: "it",
      tags: "[web, denote-web]",
    });
    expect(body).toContain("[Open page](<https://mock.example/articles/sourdough?ref=x>) · mock.example · Mock Author · 8 words #web");
    expect(body).toContain("## Summary\n\n### TL;DR\nMock page summary.");
    expect(body).toContain("## Page text\n\nFirst paragraph about flour.\n\nSecond paragraph about water.");
  });

  it("files pages and PDFs by site", () => {
    const at = (url: string, title: string, site = "mock.example") =>
      noteRelativePath(mockDocumentResult({ document: { ...mockDocumentResult().document, url, title, site } }));
    expect(noteRelativePath(mockDocumentResult())).toBe(
      join("pages", "mock.example", "articles-sourdough-mock-article-bread-basics.md"),
    );
    expect(at("https://Blog.mock.example/", "Home Page")).toBe(join("pages", "blog.mock.example", "home-page.md"));
    expect(at("https://mock.example/A%20b/c", "mock.example")).toBe(join("pages", "mock.example", "a-b-c-summary.md"));
    expect(at("http://127.0.0.1:8080/x", "")).toBe(join("pages", "127.0.0.1-8080", "x-summary.md"));
    expect(at("file:///Users/mock/My%20Docs/Rye.pdf", "Rye Paper")).toBe(join("pages", "local-files", "rye-pdf-rye-paper.md"));
    const pdf = mockDocumentResult({ kind: "pdf", document: { ...mockDocumentResult().document, kind: "pdf", title: "" } });
    expect(noteRelativePath(pdf)).toBe(join("pages", "mock.example", "articles-sourdough-summary.md"));
    expect(buildNote(pdf, new Date(0), true)).toContain("tags: [pdf, denote-web]");
  });
});

describe("buildNote without the source text", () => {
  it.each([
    ["video", mockResult(), "later line about gardening"],
    ["page", mockDocumentResult(), "Second paragraph about water."],
  ])("leaves the text of a %s out and keeps the summary", (_kind, result, sourceText) => {
    const note = buildNote(result, new Date(0), false);
    expect(note).toContain("## Summary\n\n### TL;DR\n");
    expect(note).not.toMatch(/^## (Transcript|Page text|Text)$/m);
    expect(note).not.toContain(sourceText);
    expect(note).toMatch(/summary\.\n$/);
  });
});

describe("writeNote", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "denote-web-test-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("creates folders and never overwrites an existing note", async () => {
    const first = await writeNote(dir, join("Channel", "note-id.md"), "one");
    const second = await writeNote(dir, join("Channel", "note-id.md"), "two");
    expect(first).toBe(join(dir, "Channel", "note-id.md"));
    expect(second).toBe(join(dir, "Channel", "note-id-2.md"));
    expect(await readFile(first, "utf8")).toBe("one");
    expect(await readFile(second, "utf8")).toBe("two");
  });
});
