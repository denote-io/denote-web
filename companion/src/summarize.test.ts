import { describe, expect, it } from "vitest";
import { chunkSegments, summarize, summaryCalls } from "./summarize.ts";

const variables = { source: "YouTube video", title: "Mock video", channel: "Mock Channel", url: "https://example.test", language: "en" };

describe("chunkSegments", () => {
  it("packs lines up to the limit and splits oversized lines", () => {
    const segments = ["aaaa", "bbbb", "cccccccccccc"].map((text, start) => ({ start, text }));
    expect(chunkSegments(segments, 10)).toEqual(["aaaa bbbb", "cccccccccc", "cc"]);
    expect(chunkSegments([], 10)).toEqual([]);
  });
});

describe("summaryCalls", () => {
  it("lists every part plus the final request", () => {
    expect(summaryCalls(1000, 24_000)).toEqual([1000]);
    expect(summaryCalls(30_000, 24_000)).toEqual([24_000, 6000, 9000]);
    expect(summaryCalls(48_000, 24_000)).toEqual([24_000, 24_000, 14_400]);
  });
});

describe("summarize", () => {
  it("sends a short transcript in one request", async () => {
    const prompts: string[] = [];
    const summary = await summarize({
      prompt: "Summarize {{title}} in {{language}}: {{transcript}}",
      variables,
      segments: [{ start: 0, text: "short transcript" }],
      contextChars: 1000,
      chat: async (prompt) => {
        prompts.push(prompt);
        return "done";
      },
    });
    expect(summary).toBe("done");
    expect(prompts).toEqual(["Summarize Mock video in en: short transcript"]);
  });

  it("condenses a long transcript in parts before the final request", async () => {
    const prompts: string[] = [];
    const progress: string[] = [];
    const remaining: number[] = [];
    const segments = Array.from({ length: 6 }, (_, start) => ({ start, text: `line${start} ${"x".repeat(40)}` }));
    await summarize({
      prompt: "FINAL in {{language}} {{transcript}}",
      variables,
      segments,
      contextChars: 100,
      chat: async (prompt) => {
        prompts.push(prompt);
        return prompt.startsWith("FINAL") ? "summary" : `notes ${prompts.length}`;
      },
      onProgress: (detail, calls) => {
        progress.push(detail);
        remaining.push(calls.length);
      },
    });
    const final = prompts.at(-1) ?? "";
    expect(prompts.length).toBeGreaterThan(2);
    expect(prompts[0]).toMatch(/^This is part 1 of \d+ of the YouTube video "Mock video"/);
    expect(final).toMatch(/^FINAL in en \(Condensed notes of the full content\)\nnotes 1/);
    expect(final).not.toContain("xxxx");
    expect(progress.at(-1)).toBe("Writing the summary");
    expect(remaining).toEqual(prompts.map((_, index) => prompts.length - index));
  });

  it("refuses an empty transcript", async () => {
    await expect(
      summarize({ prompt: "x", variables, segments: [], contextChars: 100, chat: async () => "never" }),
    ).rejects.toThrow(/empty/);
  });
});
