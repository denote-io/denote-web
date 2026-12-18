import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mockDocumentResult, mockResult } from "./fixtures.ts";
import { buildNote, noteRelativePath, parseFrontmatter, safeName, writeNote } from "./note.ts";

describe("safeName", () => {
  it("removes path and Markdown-hostile characters", () => {
    expect(safeName('a/b\\c:d*e?"f<g>h|i#j[k]', "x")).toBe("a b c d e f g h i j k");
    expect(safeName("../..", "fallback")).toBe("fallback");
    expect(safeName("  trailing dots... ", "x")).toBe("trailing dots");
    expect(safeName("x".repeat(300), "x")).toHaveLength(100);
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
    expect(noteRelativePath(mockResult())).toBe(
      join("YouTube", "Mock Channel", "Mock quoted title part 1 [abcDEF12345].md"),
    );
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
    expect(noteRelativePath(mockDocumentResult())).toBe(join("Web", "mock.example", "Mock article bread basics.md"));
    const pdf = mockDocumentResult({ kind: "pdf", document: { ...mockDocumentResult().document, kind: "pdf", title: "" } });
    expect(noteRelativePath(pdf)).toBe(join("PDF", "mock.example", "Document.md"));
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
    const first = await writeNote(dir, join("Channel", "Note [id].md"), "one");
    const second = await writeNote(dir, join("Channel", "Note [id].md"), "two");
    expect(first).toBe(join(dir, "Channel", "Note [id].md"));
    expect(second).toBe(join(dir, "Channel", "Note [id] (2).md"));
    expect(await readFile(first, "utf8")).toBe("one");
    expect(await readFile(second, "utf8")).toBe("two");
  });
});
