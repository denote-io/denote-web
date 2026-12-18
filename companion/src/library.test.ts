import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getNote, LibraryAccessError, searchLibrary } from "./library.ts";
import { buildNote, writeNote } from "./note.ts";
import { mockDocumentResult, mockResult } from "./fixtures.ts";

describe("library", () => {
  let root: string;
  let library: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "denote-web-test-"));
    library = join(root, "vault", "YouTube");
    await mkdir(library, { recursive: true });
    await writeNote(library, join("Mock Channel", "Gardening [abcDEF12345].md"), buildNote(mockResult(), new Date("2026-01-01T00:00:00Z"), true));
    const other = mockResult({ summary: "All about sourdough bread." });
    other.video = { ...other.video, id: "zzzDEF12345", title: "Baking basics", channel: "Other Mock" };
    other.transcript = [{ start: 0, text: "knead the dough" }];
    await writeNote(library, join("Other Mock", "Baking [zzzDEF12345].md"), buildNote(other, new Date("2026-02-01T00:00:00Z"), true));
    await writeFile(join(library, "Personal.md"), "# Not from the extension\ngardening diary\n");
    await writeFile(join(root, "secret.md"), "---\nsource: denote-web\nvideo_id: abcDEF12345\n---\nsecret\n");
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it("lists only notes it created, newest first", async () => {
    const entries = await searchLibrary(library);
    expect(entries.map((entry) => entry.title)).toEqual(["Baking basics", 'Mock: "quoted" title / part 1']);
    expect(entries[0]?.path).toBe("Other Mock/Baking [zzzDEF12345].md");
    expect(entries[0]?.snippet).toContain("sourdough");
  });

  it("searches transcripts and summaries with all terms", async () => {
    const hits = await searchLibrary(library, { query: "GARDENING later" });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.snippet).toContain("later line about gardening");
    expect(await searchLibrary(library, { query: "gardening sourdough" })).toEqual([]);
  });

  it("indexes pages and filters by kind and url", async () => {
    const page = mockDocumentResult();
    await writeNote(library, join("Web", "mock.example", "Bread.md"), buildNote(page, new Date("2026-03-01T00:00:00Z"), true));
    const [entry] = await searchLibrary(library, { kind: "page" });
    expect(entry).toMatchObject({ kind: "page", videoId: null, channel: "mock.example", url: page.document.url });
    expect(await searchLibrary(library, { url: page.document.url })).toHaveLength(1);
    expect((await searchLibrary(library, { kind: "video" })).every((item) => item.kind === "video")).toBe(true);
    expect((await searchLibrary(library, { query: "water" })).map((item) => item.kind)).toEqual(["page"]);
  });

  it("filters by video id", async () => {
    expect((await searchLibrary(library, { videoId: "zzzDEF12345" })).map((entry) => entry.channel)).toEqual(["Other Mock"]);
  });

  it("returns an empty library when the folder does not exist yet", async () => {
    expect(await searchLibrary(join(root, "missing"))).toEqual([]);
  });

  it("opens a note with its absolute path", async () => {
    const note = await getNote(library, "Other Mock/Baking [zzzDEF12345].md");
    expect(note.markdown).toContain("knead the dough");
    expect(note.absolutePath.endsWith(join("Other Mock", "Baking [zzzDEF12345].md"))).toBe(true);
  });

  it("refuses paths that leave the library", async () => {
    await expect(getNote(library, "../../secret.md")).rejects.toBeInstanceOf(LibraryAccessError);
    await expect(getNote(library, "Personal.md")).rejects.toThrow(/not found/i);
    await expect(getNote(library, "Mock Channel")).rejects.toThrow(/Only Markdown/);
    await symlink(join(root, "secret.md"), join(library, "link.md"));
    await expect(getNote(library, "link.md")).rejects.toThrow(/outside the library/);
  });
});
