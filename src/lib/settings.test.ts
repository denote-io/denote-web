import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, sanitizeSettings } from "./settings.ts";

describe("sanitizeSettings", () => {
  it("returns defaults for missing or broken data", () => {
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings("garbage")).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ companionPort: 80, theme: "neon", templates: { templates: [] } })).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid values", () => {
    const stored = {
      companionPort: 50123,
      token: "  mock-token  ",
      theme: "system",
      language: "it",
      summaryLanguage: "video",
      saveToVault: false,
      includeTranscript: false,
      templates: {
        templates: [
          { id: "one", name: "One", prompt: "{{transcript}}" },
          { id: "", name: "broken", prompt: "x" },
          { nope: true },
        ],
        globalTemplateId: "one",
        channelTemplates: { "https://www.youtube.com/@MockChannel/": "one", "https://www.youtube.com/@gone": "deleted" },
      },
    };
    expect(sanitizeSettings(stored)).toEqual({
      companionPort: 50123,
      token: "mock-token",
      theme: "system",
      language: "it",
      summaryLanguage: "video",
      saveToVault: false,
      includeTranscript: false,
      templates: {
        templates: [{ id: "one", name: "One", prompt: "{{transcript}}" }],
        globalTemplateId: "one",
        channelTemplates: { "https://www.youtube.com/@mockchannel": "one" },
      },
    });
  });

  it("defaults to English summaries and drops unsupported languages", () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ summaryLanguage: "en", language: "" });
    expect(sanitizeSettings({ summaryLanguage: "it", language: "en" })).toMatchObject({ summaryLanguage: "it", language: "en" });
    expect(sanitizeSettings({ summaryLanguage: "xx", language: "klingon" })).toMatchObject({
      summaryLanguage: "en",
      language: "",
    });
  });

  it("repairs a global default that points at a deleted template", () => {
    const result = sanitizeSettings({
      templates: { templates: [{ id: "one", name: "One", prompt: "p" }], globalTemplateId: "gone" },
    });
    expect(result.templates.globalTemplateId).toBe("one");
  });
});
