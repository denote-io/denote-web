import { extractVideoId } from "../shared/youtube.ts";

const PANEL_PATH = "sidepanel.html";

/** The panel and toolbar button exist only on tabs that show a YouTube video. */
async function syncTab(tabId: number, url: string | undefined): Promise<void> {
  const onVideo = extractVideoId(url) !== null;
  try {
    await chrome.sidePanel.setOptions({ tabId, path: PANEL_PATH, enabled: onVideo });
    await (onVideo ? chrome.action.enable(tabId) : chrome.action.disable(tabId));
  } catch (error) {
    // The tab can close while the calls are in flight.
    console.warn(`[denote-web] Could not update tab ${tabId}:`, error);
  }
}

async function initialize(): Promise<void> {
  try {
    await chrome.sidePanel.setOptions({ enabled: false });
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    await chrome.action.disable();
    const tabs = await chrome.tabs.query({});
    await Promise.all(tabs.map((tab) => (tab.id === undefined ? undefined : syncTab(tab.id, tab.url))));
  } catch (error) {
    console.error("[denote-web] Initialization failed:", error);
  }
}

chrome.runtime.onInstalled.addListener(() => void initialize());
chrome.runtime.onStartup.addListener(() => void initialize());

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url !== undefined || changeInfo.status === "loading") void syncTab(tabId, tab.url);
});
