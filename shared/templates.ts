export interface SummaryTemplate {
  id: string;
  name: string;
  prompt: string;
}

export interface TemplateSettings {
  templates: SummaryTemplate[];
  globalTemplateId: string;
  /** Channel URL (as shown by YouTube) or site URL (origin) to template id. */
  channelTemplates: Record<string, string>;
}

export interface TemplateVariables {
  /** "YouTube video", "web page" or "PDF". */
  source: string;
  title: string;
  channel: string;
  url: string;
  language: string;
  transcript: string;
}

export const TRANSCRIPT_PLACEHOLDER = "{{transcript}}";

export const DEFAULT_TEMPLATES: SummaryTemplate[] = [
  {
    id: "key-points",
    name: "Key points",
    prompt: [
      'Summarize the {{source}} "{{title}}" by {{channel}}.',
      "Write Markdown in {{language}} with exactly these sections:",
      "## TL;DR (2 sentences)",
      "## Key points (5 to 8 bullets, most important first)",
      "## Insights (non-obvious ideas, claims worth checking)",
      "## Takeaways (what to do or remember)",
      "Use only what the content says. Do not invent facts.",
      "",
      "Content:",
      "{{transcript}}",
    ].join("\n"),
  },
  {
    id: "study-notes",
    name: "Study notes",
    prompt: [
      'Turn the {{source}} "{{title}}" by {{channel}} into study notes in {{language}}.',
      "Write Markdown with: ## Overview, ## Concepts (term: explanation), ## Step by step, ## Questions to review.",
      "Stay faithful to the content.",
      "",
      "Content:",
      "{{transcript}}",
    ].join("\n"),
  },
  {
    id: "brief",
    name: "One paragraph",
    prompt: [
      'In {{language}}, summarize the {{source}} "{{title}}" by {{channel}} in one paragraph of at most 120 words, then list 3 takeaways as bullets.',
      "",
      "Content:",
      "{{transcript}}",
    ].join("\n"),
  },
];

export const DEFAULT_TEMPLATE_SETTINGS: TemplateSettings = {
  templates: DEFAULT_TEMPLATES,
  globalTemplateId: "key-points",
  channelTemplates: {},
};

export const SOURCE_LABELS = { video: "YouTube video", page: "web page", pdf: "PDF" } as const;

export function normalizeChannelKey(channelUrl: string): string {
  return channelUrl.trim().replace(/\/+$/, "").toLowerCase();
}

/** Precedence: one-off override, then the channel default, then the global default. */
export function resolveTemplate(
  settings: TemplateSettings,
  channelUrl: string | null,
  overrideId?: string | null,
): SummaryTemplate {
  const byId = (id: string | null | undefined) =>
    id ? settings.templates.find((template) => template.id === id) : undefined;
  const channelId = channelUrl ? settings.channelTemplates[normalizeChannelKey(channelUrl)] : undefined;
  const resolved =
    byId(overrideId) ?? byId(channelId) ?? byId(settings.globalTemplateId) ?? settings.templates[0];
  if (!resolved) throw new Error("No summary template is configured.");
  return resolved;
}

function withLanguage(prompt: string): string {
  const rule = "Write your answer in {{language}}.";
  const at = prompt.indexOf(TRANSCRIPT_PLACEHOLDER);
  return at === -1 ? `${prompt}\n${rule}` : `${prompt.slice(0, at)}${rule}\n\n${prompt.slice(at)}`;
}

export function renderTemplate(prompt: string, variables: TemplateVariables): string {
  // A template that names no language still has to honour the one the user chose.
  const instructions = prompt.includes("{{language}}") ? prompt : withLanguage(prompt);
  const body = instructions.includes(TRANSCRIPT_PLACEHOLDER)
    ? instructions
    : `${instructions}\n\nContent:\n${TRANSCRIPT_PLACEHOLDER}`;
  return body.replace(/\{\{(\w+)\}\}/g, (match, key: string) =>
    Object.hasOwn(variables, key) ? variables[key as keyof TemplateVariables] : match,
  );
}
