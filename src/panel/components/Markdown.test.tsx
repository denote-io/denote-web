// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Markdown, parseBlocks } from "./Markdown.tsx";

afterEach(cleanup);

describe("parseBlocks", () => {
  it("splits headings, lists, quotes, code and paragraphs", () => {
    const blocks = parseBlocks(
      ["## Title", "", "first", "second", "- a", "  more a", "- b", "1. one", "2) two", "> quoted", "```js", "x = 1", "```"].join("\n"),
    );
    expect(blocks).toEqual([
      { kind: "heading", level: 2, text: "Title" },
      { kind: "paragraph", text: "first second" },
      { kind: "list", ordered: false, items: ["a more a", "b"] },
      { kind: "list", ordered: true, items: ["one", "two"] },
      { kind: "quote", text: "quoted" },
      { kind: "code", text: "x = 1" },
    ]);
  });

  it("copes with an unterminated code fence", () => {
    expect(parseBlocks("```\nopen")).toEqual([{ kind: "code", text: "open" }]);
  });
});

describe("Markdown", () => {
  it("renders inline formatting", () => {
    const { container } = render(<Markdown source={"**bold** and *italic* and `code` and [link](https://example.test/a)"} />);
    expect(container.querySelector("strong")?.textContent).toBe("bold");
    expect(container.querySelector("em")?.textContent).toBe("italic");
    expect(container.querySelector("code")?.textContent).toBe("code");
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://example.test/a");
    expect(link?.getAttribute("rel")).toContain("noopener");
  });

  it("never turns model output into HTML or script links", () => {
    const { container } = render(
      <Markdown source={'<img src=x onerror="alert(1)"> [click](javascript:alert(1)) <script>alert(1)</script>'} />,
    );
    expect(container.querySelector("img, script, a")).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror="alert(1)"> click');
  });
});
