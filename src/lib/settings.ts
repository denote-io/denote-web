import {
  DEFAULT_TEMPLATE_SETTINGS,
  normalizeChannelKey,
  type SummaryTemplate,
  type TemplateSettings,
} from "../../shared/templates.ts";
import {
  DEFAULT_SUMMARY_LANGUAGE,
  isLanguageCode,
  type SummaryLanguage,
  type TranscriptLanguage,
} from "../../shared/languages.ts";
import { COMPANION_DEFAULT_PORT } from "../../shared/types.ts";

export type Theme = "dark" | "light" | "system";

export interface ExtensionSettings {
  companionPort: number;
  token: string;
  theme: Theme;
  /** Transcript language; empty keeps the video's own. */
  language: TranscriptLanguage;
  summaryLanguage: SummaryLanguage;
  saveToVault: boolean;
  includeTranscript: boolean;
  templates: TemplateSettings;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  companionPort: COMPANION_DEFAULT_PORT,
  token: "",
  theme: "dark",
  language: "",
  summaryLanguage: DEFAULT_SUMMARY_LANGUAGE,
  saveToVault: true,
  includeTranscript: true,
  templates: DEFAULT_TEMPLATE_SETTINGS,
};

const STORAGE_KEY = "settings";

function isTemplate(value: unknown): value is SummaryTemplate {
  if (!value || typeof value !== "object") return false;
  const template = value as Record<string, unknown>;
  return (
    typeof template.id === "string" &&
    template.id.length > 0 &&
    typeof template.name === "string" &&
    typeof template.prompt === "string"
  );
}

function sanitizeTemplates(value: unknown): TemplateSettings {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const templates = Array.isArray(raw.templates) ? raw.templates.filter(isTemplate) : [];
  if (templates.length === 0) return DEFAULT_TEMPLATE_SETTINGS;
  const ids = new Set(templates.map((template) => template.id));
  const channelTemplates: Record<string, string> = {};
  if (raw.channelTemplates && typeof raw.channelTemplates === "object") {
    for (const [channel, id] of Object.entries(raw.channelTemplates)) {
      if (typeof id === "string" && ids.has(id)) channelTemplates[normalizeChannelKey(channel)] = id;
    }
  }
  const globalTemplateId =
    typeof raw.globalTemplateId === "string" && ids.has(raw.globalTemplateId)
      ? raw.globalTemplateId
      : (templates[0]?.id ?? "");
  return { templates, globalTemplateId, channelTemplates };
}

/** Stored data can be stale or hand-edited, so every field is checked. */
export function sanitizeSettings(value: unknown): ExtensionSettings {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const port = Number(raw.companionPort);
  return {
    companionPort: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_SETTINGS.companionPort,
    token: typeof raw.token === "string" ? raw.token.trim() : "",
    theme: raw.theme === "light" || raw.theme === "system" ? raw.theme : "dark",
    language: isLanguageCode(raw.language) ? raw.language : "",
    summaryLanguage:
      raw.summaryLanguage === "video" || isLanguageCode(raw.summaryLanguage)
        ? raw.summaryLanguage
        : DEFAULT_SUMMARY_LANGUAGE,
    saveToVault: raw.saveToVault !== false,
    includeTranscript: raw.includeTranscript !== false,
    templates: sanitizeTemplates(raw.templates),
  };
}

export async function loadSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  return sanitizeSettings(stored[STORAGE_KEY]);
}

export async function saveSettings(settings: ExtensionSettings): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: sanitizeSettings(settings) });
}

export function onSettingsChanged(listener: (settings: ExtensionSettings) => void): () => void {
  const handler = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    const change = changes[STORAGE_KEY];
    if (area === "local" && change) listener(sanitizeSettings(change.newValue));
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}

export function newTemplateId(): string {
  return `custom-${crypto.randomUUID().slice(0, 8)}`;
}
