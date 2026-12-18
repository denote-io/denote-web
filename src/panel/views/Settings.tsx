import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { normalizeChannelKey, type SummaryTemplate } from "../../../shared/templates.ts";
import type { CompanionConfig, LlmProvider, ToolStatus, WhisperBackend } from "../../../shared/types.ts";
import type { CompanionClient } from "../../lib/companion.ts";
import { type ExtensionSettings, newTemplateId, type Theme } from "../../lib/settings.ts";
import type { Connection } from "../App.tsx";
import { LanguageFields } from "../components/LanguageFields.tsx";

interface Props {
  settings: ExtensionSettings;
  updateSettings: (next: ExtensionSettings) => Promise<void>;
  client: CompanionClient;
  connection: Connection;
  onRecheck: () => Promise<void>;
  /** Channel or site of the active tab, offered as a template key. */
  currentSource: { key: string; label: string } | null;
}

const THEMES: Theme[] = ["dark", "light", "system"];
const PROVIDER_GROUPS: { label: string; providers: { value: LlmProvider; label: string }[] }[] = [
  {
    label: "Local (nothing leaves this computer)",
    providers: [
      { value: "auto", label: "Auto-detect (Ollama, llama.cpp, LM Studio)" },
      { value: "ollama", label: "Ollama" },
      { value: "openai", label: "OpenAI-compatible endpoint" },
    ],
  },
  {
    label: "Your subscription, through its official CLI",
    providers: [
      { value: "claude-cli", label: "Claude (Claude Code CLI)" },
      { value: "codex-cli", label: "ChatGPT (Codex CLI)" },
      { value: "gemini-cli", label: "Gemini (Gemini CLI)" },
    ],
  },
  {
    label: "API key",
    providers: [{ value: "anthropic", label: "Anthropic API (ant auth login or ANTHROPIC_API_KEY)" }],
  },
];

const SUBSCRIPTION_PROVIDERS: LlmProvider[] = ["claude-cli", "codex-cli", "gemini-cli"];
const ENDPOINT_PROVIDERS: LlmProvider[] = ["auto", "ollama", "openai"];

function modelHint(provider: LlmProvider): string {
  if (SUBSCRIPTION_PROVIDERS.includes(provider)) return "(empty: the CLI's default model)";
  if (provider === "anthropic") return "(empty: claude-opus-5-5)";
  return "(empty: first Llama model the endpoint offers)";
}
const WHISPER_BACKENDS: { value: WhisperBackend; label: string }[] = [
  { value: "auto", label: "Auto-detect" },
  { value: "whisper-cpp", label: "whisper.cpp (whisper-cli)" },
  { value: "mlx-whisper", label: "mlx-whisper" },
  { value: "openai-whisper", label: "openai-whisper" },
  { value: "endpoint", label: "Transcription endpoint" },
];

function StatusRow({ tool }: { tool: ToolStatus }) {
  return (
    <li className="step" data-state={tool.available ? "done" : "failed"}>
      <span aria-hidden="true">{tool.available ? "✓" : "✕"}</span>
      <span>
        {tool.name}
        <span className="step-detail">{tool.detail}</span>
      </span>
    </li>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <span>
        {label} {hint && <span className="hint">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function Settings({ settings, updateSettings, client, connection, onRecheck, currentSource }: Props) {
  const [port, setPort] = useState(String(settings.companionPort));
  const [token, setToken] = useState(settings.token);
  const [config, setConfig] = useState<CompanionConfig | null>(null);
  const [configMessage, setConfigMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [newChannel, setNewChannel] = useState("");
  const connected = connection.state === "ok";
  const { templates, globalTemplateId, channelTemplates } = settings.templates;

  useEffect(() => {
    if (!connected) {
      setConfig(null);
      return;
    }
    let disposed = false;
    client.getConfig().then(
      (loaded) => {
        if (!disposed) setConfig(loaded);
      },
      (cause: Error) => {
        if (!disposed) setConfigMessage({ tone: "error", text: cause.message });
      },
    );
    return () => {
      disposed = true;
    };
  }, [client, connected]);

  const saveConnection = () => {
    const parsed = Number(port);
    void updateSettings({
      ...settings,
      companionPort: Number.isInteger(parsed) ? parsed : settings.companionPort,
      token: token.trim(),
    });
  };

  const saveConfig = async () => {
    if (!config) return;
    try {
      setConfig(await client.updateConfig(config));
      setConfigMessage({ tone: "ok", text: "Saved." });
      await onRecheck();
    } catch (cause) {
      setConfigMessage({ tone: "error", text: (cause as Error).message });
    }
  };

  const setTemplates = (next: Partial<ExtensionSettings["templates"]>) =>
    void updateSettings({ ...settings, templates: { ...settings.templates, ...next } });

  const editTemplate = (id: string, patch: Partial<SummaryTemplate>) =>
    setTemplates({ templates: templates.map((template) => (template.id === id ? { ...template, ...patch } : template)) });

  const removeTemplate = (id: string) => {
    const remaining = templates.filter((template) => template.id !== id);
    setTemplates({
      templates: remaining,
      globalTemplateId: globalTemplateId === id ? (remaining[0]?.id ?? "") : globalTemplateId,
      channelTemplates: Object.fromEntries(Object.entries(channelTemplates).filter(([, value]) => value !== id)),
    });
  };

  const setChannel = (channel: string, templateId: string | null) => {
    const next = { ...channelTemplates };
    if (templateId) next[normalizeChannelKey(channel)] = templateId;
    else delete next[channel];
    setTemplates({ channelTemplates: next });
  };

  const models = connection.status?.llm.models ?? [];

  return (
    <>
      <section className="section">
        <h2 className="section-title">Companion</h2>
        <p className="notice">
          The companion runs yt-dlp, Whisper and the model you pick on this computer. Start it with{" "}
          <code>npm run companion</code> and paste the pairing token it prints.
        </p>
        <div className="row">
          <div className="grow">
            <Field label="Pairing token">
              <input
                className="input"
                type="password"
                value={token}
                autoComplete="off"
                onChange={(event) => setToken(event.target.value)}
              />
            </Field>
          </div>
          <div style={{ width: 96 }}>
            <Field label="Port">
              <input className="input" inputMode="numeric" value={port} onChange={(event) => setPort(event.target.value)} />
            </Field>
          </div>
        </div>
        <div className="row">
          <button type="button" className="btn btn-primary" onClick={saveConnection}>
            Save and connect
          </button>
          <button type="button" className="btn" onClick={() => void onRecheck()}>
            Check again
          </button>
        </div>
        {connection.state === "error" && (
          <p className="notice" data-tone="error" role="alert" style={{ marginTop: 10 }}>
            {connection.message}
          </p>
        )}
        {connection.status && (
          <ul className="steps" style={{ marginTop: 10 }}>
            {connection.status.tools.map((tool) => (
              <StatusRow key={tool.name} tool={tool} />
            ))}
            <StatusRow tool={connection.status.whisper} />
            <StatusRow
              tool={{
                name: connection.status.llm.location === "local" ? "local model" : "model",
                available: connection.status.llm.available,
                detail: connection.status.llm.detail,
              }}
            />
          </ul>
        )}
      </section>

      {config && (
        <section className="section">
          <h2 className="section-title">Denote vault</h2>
          <Field label="Vault folder" hint="(absolute path; empty keeps notes in the companion's own library)">
            <input
              className="input"
              value={config.vaultPath}
              placeholder="/Users/you/Notes"
              onChange={(event) => setConfig({ ...config, vaultPath: event.target.value })}
            />
          </Field>
          <Field label="Folder inside the vault">
            <input
              className="input"
              value={config.libraryFolder}
              onChange={(event) => setConfig({ ...config, libraryFolder: event.target.value })}
            />
          </Field>

          <h2 className="section-title" style={{ marginTop: 16 }}>
            Model
          </h2>
          <Field label="Provider">
            <select
              className="select"
              value={config.llm.provider}
              onChange={(event) =>
                setConfig({ ...config, llm: { ...config.llm, provider: event.target.value as LlmProvider, model: "" } })
              }
            >
              {PROVIDER_GROUPS.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.providers.map((provider) => (
                    <option key={provider.value} value={provider.value}>
                      {provider.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </Field>
          {SUBSCRIPTION_PROVIDERS.includes(config.llm.provider) && (
            <p className="notice" data-tone="warn">
              Transcripts and page text go to the provider and count against your plan. Install the CLI and sign in once
              in a terminal; the companion runs it with tools turned off.
            </p>
          )}
          {config.llm.provider === "anthropic" && (
            <p className="notice" data-tone="warn">
              Transcripts and page text go to Anthropic and are billed per token. Run <code>ant auth login</code> or set{" "}
              <code>ANTHROPIC_API_KEY</code> before starting the companion.
            </p>
          )}
          {ENDPOINT_PROVIDERS.includes(config.llm.provider) && (
            <Field label="Endpoint URL" hint="(empty: look on the usual local ports; hosted APIs read OPENAI_API_KEY)">
              <input
                className="input"
                value={config.llm.baseUrl}
                placeholder="http://127.0.0.1:11434"
                onChange={(event) => setConfig({ ...config, llm: { ...config.llm, baseUrl: event.target.value } })}
              />
            </Field>
          )}
          <Field label="Model" hint={modelHint(config.llm.provider)}>
            <input
              className="input"
              list="models"
              value={config.llm.model}
              onChange={(event) => setConfig({ ...config, llm: { ...config.llm, model: event.target.value } })}
            />
            <datalist id="models">
              {models.map((model) => (
                <option key={model} value={model} />
              ))}
            </datalist>
          </Field>
          {ENDPOINT_PROVIDERS.includes(config.llm.provider) && (
            <Field label=".gguf file" hint="(used through llama-server when no endpoint is running)">
              <input
                className="input"
                value={config.llm.ggufPath}
                placeholder="/Users/you/models/llama-3.2-3b.gguf"
                onChange={(event) => setConfig({ ...config, llm: { ...config.llm, ggufPath: event.target.value } })}
              />
            </Field>
          )}
          <Field label="Characters per request" hint="(0: automatic; longer content is condensed in parts)">
            <input
              className="input"
              inputMode="numeric"
              value={config.llm.contextChars}
              onChange={(event) =>
                setConfig({ ...config, llm: { ...config.llm, contextChars: Number(event.target.value) || 0 } })
              }
            />
          </Field>

          <h2 className="section-title" style={{ marginTop: 16 }}>
            Whisper
          </h2>
          <Field label="Backend" hint="(only used when a video has no subtitles)">
            <select
              className="select"
              value={config.whisper.backend}
              onChange={(event) =>
                setConfig({ ...config, whisper: { ...config.whisper, backend: event.target.value as WhisperBackend } })
              }
            >
              {WHISPER_BACKENDS.map((backend) => (
                <option key={backend.value} value={backend.value}>
                  {backend.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Model" hint="(name, or path to a ggml file for whisper.cpp)">
            <input
              className="input"
              value={config.whisper.model}
              onChange={(event) => setConfig({ ...config, whisper: { ...config.whisper, model: event.target.value } })}
            />
          </Field>
          <Field label="Transcription endpoint URL" hint="(OpenAI-compatible, optional)">
            <input
              className="input"
              value={config.whisper.endpointUrl}
              onChange={(event) =>
                setConfig({ ...config, whisper: { ...config.whisper, endpointUrl: event.target.value } })
              }
            />
          </Field>
          {configMessage && (
            <p className="notice" data-tone={configMessage.tone} role="status">
              {configMessage.text}
            </p>
          )}
          <button type="button" className="btn btn-primary" onClick={() => void saveConfig()}>
            Save companion settings
          </button>
        </section>
      )}

      <section className="section">
        <h2 className="section-title">Templates</h2>
        <p className="notice">
          Placeholders: <code>{"{{transcript}}"}</code> (transcript or page text) <code>{"{{source}}"}</code>{" "}
          <code>{"{{title}}"}</code> <code>{"{{channel}}"}</code> (channel, author or site){" "}
          <code>{"{{language}}"}</code> <code>{"{{url}}"}</code>. Order of use: your choice in the panel, then the
          channel or site default, then the global default.
        </p>
        <Field label="Global default">
          <select
            className="select"
            value={globalTemplateId}
            onChange={(event) => setTemplates({ globalTemplateId: event.target.value })}
          >
            {templates.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name}
              </option>
            ))}
          </select>
        </Field>
        {templates.map((template) => (
          <div key={template.id} className="template-card">
            <div className="row" style={{ marginBottom: 6 }}>
              <input
                className="input grow"
                value={template.name}
                aria-label="Template name"
                onChange={(event) => editTemplate(template.id, { name: event.target.value })}
              />
              <button
                type="button"
                className="btn btn-ghost"
                disabled={templates.length <= 1}
                aria-label={`Delete template ${template.name}`}
                onClick={() => removeTemplate(template.id)}
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
            <textarea
              className="textarea"
              value={template.prompt}
              aria-label={`Prompt for ${template.name}`}
              onChange={(event) => editTemplate(template.id, { prompt: event.target.value })}
            />
          </div>
        ))}
        <button
          type="button"
          className="btn"
          style={{ marginTop: 10 }}
          onClick={() =>
            setTemplates({
              templates: [
                ...templates,
                { id: newTemplateId(), name: "New template", prompt: "Summarize this {{source}}.\n\n{{transcript}}" },
              ],
            })
          }
        >
          <Plus size={14} aria-hidden="true" />
          Add template
        </button>
      </section>

      <section className="section">
        <h2 className="section-title">Per-channel and per-site templates</h2>
        {Object.keys(channelTemplates).length === 0 && <p className="meta">No channel or site has its own template yet.</p>}
        {Object.entries(channelTemplates).map(([channel, templateId]) => (
          <div key={channel} className="mapping">
            <span className="meta" style={{ overflowWrap: "anywhere" }}>
              {channel}
            </span>
            <select
              className="select"
              value={templateId}
              aria-label={`Template for ${channel}`}
              onChange={(event) => setChannel(channel, event.target.value)}
            >
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-ghost"
              aria-label={`Remove ${channel}`}
              onClick={() => setChannel(channel, null)}
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </div>
        ))}
        <div className="row" style={{ marginTop: 8 }}>
          <input
            className="input grow"
            value={newChannel}
            placeholder="https://www.youtube.com/@channel or https://example.com"
            aria-label="Channel or site URL"
            onChange={(event) => setNewChannel(event.target.value)}
          />
          <button
            type="button"
            className="btn"
            disabled={!newChannel.trim()}
            onClick={() => {
              setChannel(newChannel, globalTemplateId);
              setNewChannel("");
            }}
          >
            Add
          </button>
          {currentSource && (
            <button type="button" className="btn btn-ghost" onClick={() => setNewChannel(currentSource.key)}>
              Use {currentSource.label}
            </button>
          )}
        </div>
      </section>

      <section className="section">
        <h2 className="section-title">Defaults</h2>
        <Field label="Appearance">
          <select
            className="select"
            value={settings.theme}
            onChange={(event) => void updateSettings({ ...settings, theme: event.target.value as Theme })}
          >
            {THEMES.map((theme) => (
              <option key={theme} value={theme}>
                {theme[0]?.toUpperCase() + theme.slice(1)}
              </option>
            ))}
          </select>
        </Field>
        <LanguageFields
          summaryLanguage={settings.summaryLanguage}
          onSummaryLanguage={(summaryLanguage) => void updateSettings({ ...settings, summaryLanguage })}
          transcript={{ value: settings.language, onChange: (language) => void updateSettings({ ...settings, language }) }}
          sourceNoun="source"
        />
        <p className="hint" style={{ margin: "-4px 0 10px" }}>
          Keep the transcript in the video's language unless you want YouTube's translated captions.
        </p>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.saveToVault}
            onChange={(event) => void updateSettings({ ...settings, saveToVault: event.target.checked })}
          />
          Save notes to the library by default
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.includeTranscript}
            onChange={(event) => void updateSettings({ ...settings, includeTranscript: event.target.checked })}
          />
          Include the transcript or page text in notes by default
        </label>
      </section>
    </>
  );
}
