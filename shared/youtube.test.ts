import { describe, expect, it } from "vitest";
import { extractVideoId, formatTimestamp, isYouTubeUrl, watchUrl } from "./youtube.ts";

describe("extractVideoId", () => {
  it.each([
    ["https://www.youtube.com/watch?v=abcDEF12345", "abcDEF12345"],
    ["https://www.youtube.com/watch?list=PL1&v=abc_EF-2345&t=10s", "abc_EF-2345"],
    ["https://m.youtube.com/watch?v=abcDEF12345", "abcDEF12345"],
    ["https://www.youtube.com/shorts/abcDEF12345", "abcDEF12345"],
    ["https://www.youtube.com/live/abcDEF12345/", "abcDEF12345"],
    ["https://youtu.be/abcDEF12345?t=42", "abcDEF12345"],
  ])("reads the id from %s", (url, id) => {
    expect(extractVideoId(url)).toBe(id);
  });

  it.each([
    "https://www.youtube.com/",
    "https://www.youtube.com/feed/subscriptions",
    "https://www.youtube.com/watch?v=short",
    "https://www.youtube.com/watch?v=abcDEF12345;rm",
    "http://www.youtube.com/watch?v=abcDEF12345",
    "https://youtube.com.example.test/watch?v=abcDEF12345",
    "https://example.test/watch?v=abcDEF12345",
    "not a url",
    "",
    undefined,
  ])("rejects %s", (url) => {
    expect(extractVideoId(url)).toBeNull();
  });
});

describe("isYouTubeUrl", () => {
  it.each(["https://www.youtube.com/", "https://www.youtube.com/@mockchannel", "http://m.youtube.com/results?search_query=x", "https://youtu.be/abcDEF12345"])(
    "accepts %s",
    (url) => expect(isYouTubeUrl(url)).toBe(true),
  );
  it.each(["https://youtube.com.example.test/", "https://example.test/youtube.com", "file:///youtube.com", "not a url", undefined])(
    "rejects %s",
    (url) => expect(isYouTubeUrl(url)).toBe(false),
  );
});

describe("formatting", () => {
  it("formats timestamps", () => {
    expect(formatTimestamp(0)).toBe("0:00");
    expect(formatTimestamp(75.9)).toBe("1:15");
    expect(formatTimestamp(3725)).toBe("1:02:05");
  });

  it("builds watch urls with an optional start", () => {
    expect(watchUrl("abcDEF12345")).toBe("https://www.youtube.com/watch?v=abcDEF12345");
    expect(watchUrl("abcDEF12345", 61.7)).toBe("https://www.youtube.com/watch?v=abcDEF12345&t=61s");
  });
});
