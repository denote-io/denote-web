import { useEffect, useState } from "react";
import { extractVideoId } from "../../shared/youtube.ts";
import { describeVideo, type PageVideo } from "../lib/video.ts";

/** Follows the active tab and reports the video it shows, or null when it is not a YouTube video. */
export function useActiveVideo(): PageVideo | null {
  const [videoId, setVideoId] = useState<string | null>(null);
  const [video, setVideo] = useState<PageVideo | null>(null);

  useEffect(() => {
    let disposed = false;
    const refresh = async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!disposed) setVideoId(extractVideoId(tab?.url));
      } catch (error) {
        console.error("[denote-web] Could not read the active tab:", error);
      }
    };
    const onUpdated = (_tabId: number, change: { url?: string }) => {
      if (change.url !== undefined) void refresh();
    };
    const onActivated = () => void refresh();
    void refresh();
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onActivated.addListener(onActivated);
    return () => {
      disposed = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onActivated.removeListener(onActivated);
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

  return video;
}
