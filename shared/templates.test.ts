import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATE_SETTINGS, renderTemplate, resolveTemplate, type TemplateSettings } from "./templates.ts";

const settings: TemplateSettings = {
  templates: [
    { id: "a", name: "A", prompt: "A {{transcript}}" },
    { id: "b", name: "B", prompt: "B {{transcript}}" },
    { id: "c", name: "C", prompt: "C {{transcript}}" },
  ],
  globalTemplateId: "a",
  channelTemplates: { "https://www.youtube.com/@mockchannel": "b" },
};

describe("resolveTemplate", () => {
  it("uses the global default when the channel has none", () => {
    expect(resolveTemplate(settings, "https://www.youtube.com/@other").id).toBe("a");
    expect(resolveTemplate(settings, null).id).toBe("a");
  });

  it("prefers the channel default, ignoring case and trailing slash", () => {
    expect(resolveTemplate(settings, "https://www.youtube.com/@MockChannel/").id).toBe("b");
  });

  it("lets a one-off override win over both", () => {
    expect(resolveTemplate(settings, "https://www.youtube.com/@mockchannel", "c").id).toBe("c");
  });

  it("falls back when ids point at deleted templates", () => {
    expect(resolveTemplate({ ...settings, globalTemplateId: "gone" }, null, "also-gone").id).toBe("a");
  });

  it("fails clearly without templates", () => {
    expect(() => resolveTemplate({ templates: [], globalTemplateId: "", channelTemplates: {} }, null)).toThrow(
      /No summary template/,
    );
  });

  it("ships a default that resolves", () => {
    expect(resolveTemplate(DEFAULT_TEMPLATE_SETTINGS, null).id).toBe("key-points");
  });
});

describe("renderTemplate", () => {
  const variables = { title: "T", channel: "C", url: "U", language: "en", transcript: "words {{title}}" };

  it("fills placeholders once and keeps unknown ones", () => {
    expect(renderTemplate("{{title}} by {{channel}} {{nope}}: {{transcript}}", variables)).toBe(
      "T by C {{nope}}: words {{title}}",
    );
  });

  it("appends the transcript when the template forgot it", () => {
    expect(renderTemplate("Summarize.", variables)).toBe("Summarize.\n\nTranscript:\nwords {{title}}");
  });
});
