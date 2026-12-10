import { watchUrl } from "../../shared/youtube.ts";

export interface PageVideo {
  id: string;
  title: string;
  channel: string;
  channelUrl: string;
}

/** YouTube's public oEmbed endpoint gives the title and channel without touching the page. */
export async function describeVideo(videoId: string, fetcher: typeof fetch = fetch): Promise<PageVideo> {
  const fallback: PageVideo = { id: videoId, title: "", channel: "", channelUrl: "" };
  try {
    const endpoint = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl(videoId))}`;
    const response = await fetcher(endpoint);
    if (!response.ok) return fallback;
    const body = (await response.json()) as Record<string, unknown>;
    return {
      id: videoId,
      title: typeof body.title === "string" ? body.title : "",
      channel: typeof body.author_name === "string" ? body.author_name : "",
      channelUrl: typeof body.author_url === "string" ? body.author_url : "",
    };
  } catch (error) {
    console.warn("[denote-web] Could not read video details:", error);
    return fallback;
  }
}

/** Denote opens `denote:///` links that carry a URL-encoded absolute file path. */
export function denoteLink(absolutePath: string): string {
  const segments = absolutePath.replace(/\\/g, "/").replace(/^\/+/, "").split("/");
  const encoded = segments.map((segment, index) =>
    index === 0 && /^[A-Za-z]:$/.test(segment) ? segment : encodeURIComponent(segment),
  );
  return `denote:///${encoded.join("/")}`;
}
