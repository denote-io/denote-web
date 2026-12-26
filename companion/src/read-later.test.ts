import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { READ_LATER_LIMIT, type ReadLaterItem } from "../../shared/types.ts";
import { RequestError } from "./jobs.ts";
import { parseFrontmatter } from "./note.ts";
import { buildQueueNote, queueNotePath, validateQueue } from "./read-later.ts";

const DAY = 24 * 60 * 60 * 1000;
const CREATED = new Date("2026-03-04T05:06:07Z");

const item = (overrides: Partial<ReadLaterItem> = {}): ReadLaterItem => ({
  url: "https://www.mock.example/articles/bread",
  title: "Mock bread article",
  kind: "page",
  addedAt: CREATED.getTime() - DAY,
  read: false,
  ...overrides,
});

describe("validateQueue", () => {
  it("accepts a queue and tidies its titles", () => {
    const items = [item({ title: "  Mock \n bread   article " }), item({ url: "file:///Users/mock/rye.pdf", kind: "pdf", read: true })];
    expect(validateQueue({ items })).toEqual([item(), item({ url: "file:///Users/mock/rye.pdf", kind: "pdf", read: true })]);
  });

  it.each([
    ["no body", undefined, /items must list/],
    ["items that are not a list", { items: "nope" }, /items must list/],
    ["an empty queue", { items: [] }, /items must list/],
    ["more pages than the queue holds", { items: Array.from({ length: READ_LATER_LIMIT + 1 }, () => item()) }, /at most 500 pages/],
    ["an entry that is not an item", { items: [item(), "nope"] }, /items\[1\]\.url must be a URL/],
    ["a script address", { items: [item({ url: "javascript:alert(1)" })] }, /items\[0\]\.url must be an http, https or file URL/],
    ["an unknown kind", { items: [{ ...item(), kind: "podcast" }] }, /items\[0\]\.kind must be video, page or pdf/],
    ["a time that is not a number", { items: [{ ...item(), addedAt: "yesterday" }] }, /items\[0\]\.addedAt must be a time/],
    ["a time no calendar has", { items: [item({ addedAt: 1e20 })] }, /items\[0\]\.addedAt must be a time/],
    ["a read state that is not a boolean", { items: [{ ...item(), read: "no" }] }, /items\[0\]\.read must be true or false/],
  ])("rejects %s", (_case, input, message) => {
    expect(() => validateQueue(input)).toThrow(RequestError);
    expect(() => validateQueue(input)).toThrow(message);
  });
});

describe("buildQueueNote", () => {
  const note = buildQueueNote(
    [
      item({ url: "https://mock.example/read", title: "Mock read page", read: true }),
      item(),
      item({ url: "https://www.youtube.com/watch?v=abcDEF12345", title: "Mock video", kind: "video", addedAt: CREATED.getTime() }),
      item({ url: "file:///Users/mock/My%20Docs/rye.pdf", title: "", kind: "pdf", addedAt: CREATED.getTime() - 2 * DAY }),
    ],
    CREATED,
  );

  it("writes frontmatter that round-trips", () => {
    expect(parseFrontmatter(note).fields).toEqual({
      title: "Read later",
      source: "denote-web",
      kind: "read-later",
      unread: "3",
      read: "1",
      created: "2026-03-04T05:06:07.000Z",
      tags: "[read-later, denote-web]",
    });
  });

  it("lists unread pages as open tasks, newest first, then the read ones as done", () => {
    expect(parseFrontmatter(note).body).toBe(
      [
        "",
        "# Read later",
        "",
        "3 to read, 1 read #read-later",
        "",
        "## To read",
        "",
        "- [ ] [Mock video](<https://www.youtube.com/watch?v=abcDEF12345>) · Video · youtube.com · added 2026-03-04",
        "- [ ] [Mock bread article](<https://www.mock.example/articles/bread>) · Page · mock.example · added 2026-03-03",
        "- [ ] [file:///Users/mock/My%20Docs/rye.pdf](<file:///Users/mock/My%20Docs/rye.pdf>) · PDF · Local files · added 2026-03-02",
        "",
        "## Read",
        "",
        "- [x] [Mock read page](<https://mock.example/read>) · Page · mock.example · added 2026-03-03",
        "",
      ].join("\n"),
    );
  });

  it("leaves out a section that has nothing in it", () => {
    const unreadOnly = buildQueueNote([item()], CREATED);
    expect(unreadOnly).toContain("1 to read, 0 read");
    expect(unreadOnly).toContain("## To read");
    expect(unreadOnly).not.toContain("## Read");
    expect(buildQueueNote([item({ read: true })], CREATED)).not.toContain("## To read");
  });

  it("keeps a title with Markdown in it as plain link text", () => {
    const tricky = buildQueueNote([item({ title: "[Mock] <b>bold</b> a\\b ](https://evil.example.test)" })], CREATED);
    expect(tricky).toContain(
      "- [ ] [\\[Mock\\] \\<b>bold\\</b> a\\\\b \\](https://evil.example.test)](<https://www.mock.example/articles/bread>) · Page",
    );
  });
});

describe("queueNotePath", () => {
  it("names the note after the day it was saved", () => {
    expect(queueNotePath(CREATED)).toBe(join("read-later", "read-later-2026-03-04.md"));
  });
});
