const PANEL_PATH = "sidepanel.html";

/** The toolbar button opens the panel on any tab; the panel decides what it can summarize there. */
async function initialize(): Promise<void> {
  try {
    await chrome.sidePanel.setOptions({ path: PANEL_PATH, enabled: true });
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (error) {
    console.error("[denote-web] Initialization failed:", error);
  }
}

chrome.runtime.onInstalled.addListener(() => void initialize());
chrome.runtime.onStartup.addListener(() => void initialize());
