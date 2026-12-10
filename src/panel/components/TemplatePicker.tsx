import { normalizeChannelKey, resolveTemplate } from "../../../shared/templates.ts";
import type { ExtensionSettings } from "../../lib/settings.ts";

interface Props {
  settings: ExtensionSettings;
  updateSettings: (next: ExtensionSettings) => Promise<void>;
  /** Channel URL for videos, site origin for pages and PDFs. */
  sourceUrl: string | null;
  sourceName: string;
  noun: "channel" | "site";
  overrideId: string | null;
  onOverride: (id: string | null) => void;
}

export function TemplatePicker({ settings, updateSettings, sourceUrl, sourceName, noun, overrideId, onOverride }: Props) {
  const key = sourceUrl ? normalizeChannelKey(sourceUrl) : null;
  const sourceTemplateId = key ? settings.templates.channelTemplates[key] : undefined;
  const selected = resolveTemplate(settings.templates, sourceUrl, overrideId);
  const origin = overrideId
    ? "Just this time"
    : sourceTemplateId === selected.id
      ? noun === "channel"
        ? "Channel default"
        : "Site default"
      : "Global default";

  const setSourceDefault = (templateId: string | null) => {
    if (!key) return;
    const channelTemplates = { ...settings.templates.channelTemplates };
    if (templateId) channelTemplates[key] = templateId;
    else delete channelTemplates[key];
    void updateSettings({ ...settings, templates: { ...settings.templates, channelTemplates } });
    onOverride(null);
  };

  return (
    <>
      <label className="field">
        <span>
          Template <span className="chip">{origin}</span>
        </span>
        <select className="select" value={selected.id} onChange={(event) => onOverride(event.target.value)}>
          {settings.templates.templates.map((template) => (
            <option key={template.id} value={template.id}>
              {template.name}
            </option>
          ))}
        </select>
      </label>
      {key && (
        <div className="row" style={{ marginBottom: 10 }}>
          {sourceTemplateId !== selected.id && (
            <button type="button" className="btn btn-ghost" onClick={() => setSourceDefault(selected.id)}>
              Always use for {sourceName || `this ${noun}`}
            </button>
          )}
          {sourceTemplateId && (
            <button type="button" className="btn btn-ghost" onClick={() => setSourceDefault(null)}>
              Clear {noun} default
            </button>
          )}
        </div>
      )}
    </>
  );
}
