import { useEffect, useState } from "react";
import { extractVideoId, isYouTubeUrl } from "../../shared/youtube.ts";
import { looksLikePdf } from "../lib/document.ts";
import { describeVideo, type PageVideo } from "../lib/video.ts";

export type ActiveSource =
  | { kind: "video"; video: PageVideo }
  | { kind: "document"; tabId: number; url: string; title: string; pdf: boolean }
  /** A YouTube page without a video (home, channel, search): stays in video mode. */
  | { kind: "youtube" }
  /** Chrome hides the address of tabs the extension may not read yet. */
  | { kind: "hidden" }
  | { kind: "none" };

interface TabInfo {
  id: number | undefined;
  url: string | undefined;
  title: string | undefined;
}

function classify(tab: TabInfo | undefined): ActiveSource {
  if (!tab || tab.id === undefined) return { kind: "none" };
  if (!tab.url) return { kind: "hidden" };
  if (isYouTubeUrl(tab.url)) return { kind: "youtube" };
  let url: URL;
  try {
    url = new URL(tab.url);
  } catch {
    return { kind: "none" };
  }
  if (!["http:", "https:", "file:"].includes(url.protocol)) return { kind: "none" };
  return { kind: "document", tabId: tab.id, url: url.href, title: tab.title ?? "", pdf: looksLikePdf(url.href) };
}

/** Follows the active tab: a YouTube video, a page or PDF the panel can read, or nothing usable. */
export function useActiveSource(): ActiveSource {
  const [tab, setTab] = useState<TabInfo | undefined>(undefined);
  const [video, setVideo] = useState<PageVideo | null>(null);
  const videoId = extractVideoId(tab?.url);

  useEffect(() => {
    let disposed = false;
    const refresh = async () => {
      try {
        const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!disposed) setTab(active ? { id: active.id, url: active.url, title: active.title } : undefined);
      } catch (error) {
        console.error("[denote-web] Could not read the active tab:", error);
      }
    };
    // A tab that moves to a site the extension may not read reports a new status only, never an address or a title.
    const onUpdated = (_tabId: number, change: { url?: string; title?: string; status?: string }) => {
      if (change.url !== undefined || change.title !== undefined || change.status !== undefined) void refresh();
    };
    const onActivated = () => void refresh();
    const onPermissions = () => void refresh();
    void refresh();
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.permissions.onAdded.addListener(onPermissions);
    return () => {
      disposed = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.permissions.onAdded.removeListener(onPermissions);
    };
  }, []);

  useEffect(() => {
    if (!videoId) {
      setVideo(null);
      return;
    }
    let disposed = false;
    setVideo({ id: videoId, title: "", channel: "", channelUrl: "" });
    void describeVideo(videoId).then((described) => {
      if (!disposed) setVideo(described);
    });
    return () => {
      disposed = true;
    };
  }, [videoId]);

  if (videoId) return video ? { kind: "video", video } : { kind: "youtube" };
  return classify(tab);
}
