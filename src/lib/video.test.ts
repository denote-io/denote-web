import { describe, expect, it, vi } from "vitest";
import { denoteLink, describeVideo } from "./video.ts";

describe("denoteLink", () => {
  it("encodes a POSIX path", () => {
    expect(denoteLink("/Users/mock/My Notes/YouTube/What? #1 [abc].md")).toBe(
      "denote:///Users/mock/My%20Notes/YouTube/What%3F%20%231%20%5Babc%5D.md",
    );
  });

  it("keeps a Windows drive letter", () => {
    expect(denoteLink("C:\\Users\\mock\\Notes\\a b.md")).toBe("denote:///C:/Users/mock/Notes/a%20b.md");
  });
});

describe("describeVideo", () => {
  it("reads title and channel from oEmbed", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ title: "Mock video", author_name: "Mock Channel", author_url: "https://www.youtube.com/@mockchannel" }),
    );
    expect(await describeVideo("abcDEF12345", fetcher as unknown as typeof fetch)).toEqual({
      id: "abcDEF12345",
      title: "Mock video",
      channel: "Mock Channel",
      channelUrl: "https://www.youtube.com/@mockchannel",
    });
    expect((fetcher.mock.calls[0] as unknown[])[0]).toBe(
      "https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DabcDEF12345",
    );
  });

  it("degrades to the bare id when oEmbed is unavailable", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const empty = { id: "abcDEF12345", title: "", channel: "", channelUrl: "" };
    expect(await describeVideo("abcDEF12345", (async () => new Response("", { status: 401 })) as unknown as typeof fetch)).toEqual(empty);
    expect(
      await describeVideo("abcDEF12345", (async () => {
        throw new Error("offline");
      }) as unknown as typeof fetch),
    ).toEqual(empty);
  });
});
