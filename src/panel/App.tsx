import { Bookmark, BookOpen, Settings as SettingsIcon, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { CompanionStatus } from "../../shared/types.ts";
import { CompanionError, createCompanionClient } from "../lib/companion.ts";
import { siteOf } from "../lib/document.ts";
import {
  DEFAULT_SETTINGS,
  type ExtensionSettings,
  loadSettings,
  onSettingsChanged,
  saveSettings,
} from "../lib/settings.ts";
import { useActiveSource } from "./useActiveSource.ts";
import { Library } from "./views/Library.tsx";
import { ReadLater } from "./views/ReadLater.tsx";
import { Settings } from "./views/Settings.tsx";
import { Summarize } from "./views/Summarize.tsx";

type View = "summarize" | "read-later" | "library" | "settings";

export interface Connection {
  state: "checking" | "ok" | "error";
  status: CompanionStatus | null;
  message: string;
}

const VIEWS: { id: View; label: string; icon: typeof Sparkles }[] = [
  { id: "summarize", label: "Summarize", icon: Sparkles },
  { id: "read-later", label: "Read later", icon: Bookmark },
  { id: "library", label: "Library", icon: BookOpen },
  { id: "settings", label: "Settings", icon: SettingsIcon },
];

function initialView(): View {
  const hash = window.location.hash.slice(1);
  return VIEWS.find(({ id }) => id === hash)?.id ?? "summarize";
}

export function App() {
  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const [view, setView] = useState<View>(initialView);
  const [openNotePath, setOpenNotePath] = useState<string | null>(null);
  const [connection, setConnection] = useState<Connection>({ state: "checking", status: null, message: "" });
  const source = useActiveSource();

  useEffect(() => {
    loadSettings().then(setSettings, (error: Error) => {
      console.error("[denote-web] Could not load settings:", error);
      setSettings(DEFAULT_SETTINGS);
    });
    // The focused view is the one editing; only background views take changes from storage.
    return onSettingsChanged((next) => {
      if (!document.hasFocus()) setSettings(next);
    });
  }, []);

  const theme = settings?.theme ?? "dark";
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const apply = () => {
      document.documentElement.dataset.theme = theme === "system" ? (media.matches ? "light" : "dark") : theme;
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);

  const updateSettings = useCallback(async (next: ExtensionSettings) => {
    setSettings(next);
    try {
      await saveSettings(next);
    } catch (error) {
      console.error("[denote-web] Could not save settings:", error);
    }
  }, []);

  const port = settings?.companionPort;
  const token = settings?.token;
  const client = useMemo(
    () => (port === undefined || token === undefined ? null : createCompanionClient(port, token)),
    [port, token],
  );

  const checkConnection = useCallback(async () => {
    if (!client) return;
    setConnection((current) => ({ ...current, state: "checking" }));
    try {
      setConnection({ state: "ok", status: await client.status(), message: "" });
    } catch (error) {
      const message = error instanceof CompanionError ? error.message : String(error);
      setConnection({ state: "error", status: null, message });
    }
  }, [client]);

  useEffect(() => {
    void checkConnection();
  }, [checkConnection]);

  if (!settings || !client) return null;

  const currentSource =
    source.kind === "video" && source.video.channelUrl
      ? { key: source.video.channelUrl, label: source.video.channel || "current channel" }
      : source.kind === "document" && siteOf(source.url).siteUrl
        ? { key: siteOf(source.url).siteUrl, label: siteOf(source.url).site }
        : null;

  const openNote = (path: string) => {
    setOpenNotePath(path);
    setView("library");
  };

  return (
    <div className="app">
      <header className="header">
        <span className="brand-mark" aria-hidden="true">
          D
        </span>
        <span className="brand-name">Denote</span>
        <span className="brand-sub">Web</span>
        <span className="spacer" />
        <span className="status-dot" data-state={connection.state} role="status">
          {connection.state === "ok" ? "Companion connected" : connection.state === "error" ? "Companion offline" : "Checking"}
        </span>
      </header>
      <nav className="tabs" role="tablist" aria-label="Views">
        {VIEWS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            className="tab"
            aria-selected={view === id}
            onClick={() => setView(id)}
          >
            <Icon size={14} aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>
      <main className="view" role="tabpanel">
        {view === "summarize" && (
          <Summarize
            settings={settings}
            updateSettings={updateSettings}
            client={client}
            connection={connection}
            source={source}
            onOpenNote={openNote}
            onOpenSettings={() => setView("settings")}
          />
        )}
        {view === "read-later" && <ReadLater source={source} client={client} onSummarize={() => setView("summarize")} />}
        {view === "library" && (
          <Library client={client} connection={connection} openPath={openNotePath} onOpenPath={setOpenNotePath} />
        )}
        {view === "settings" && (
          <Settings
            settings={settings}
            updateSettings={updateSettings}
            client={client}
            connection={connection}
            onRecheck={checkConnection}
            currentSource={currentSource}
          />
        )}
      </main>
    </div>
  );
}
