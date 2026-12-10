// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { mockPdf } from "../../tests/mock-pdf.ts";
import { blocksToText, DocumentError, looksLikePdf, originPattern, type PdfLib, readHtml, readPdf, siteOf } from "./document.ts";

const ARTICLE = `<!doctype html><html lang="it-IT"><head><title>Mock bread guide | Mock Site</title>
<meta property="og:site_name" content="Mock Site"><meta name="author" content="Mock Author"></head>
<body><nav><a href="/">Home</a><a href="/shop">Shop</a></nav>
<article><h1>Mock bread guide</h1>
<p>Flour, water and salt are all a mock loaf needs. ${"Mock filler sentence about dough. ".repeat(12)}</p>
<h2>Steps</h2><ul><li>Mix the dough<ul><li>Rest it</li></ul></li><li>Bake it</li></ul>
<p>${"Another mock paragraph about crust and crumb. ".repeat(12)}</p>
<pre>  mock code
  block</pre></article>
<footer>Mock footer links</footer></body></html>`;

describe("readHtml", () => {
  it("keeps the article and drops the page chrome", () => {
    const { document, text } = readHtml(ARTICLE, "https://www.mock.example/guides/bread");
    expect(document).toMatchObject({
      kind: "page",
      url: "https://www.mock.example/guides/bread",
      site: "Mock Site",
      siteUrl: "https://www.mock.example",
      author: "Mock Author",
      language: "it",
    });
    expect(document.title).toContain("Mock bread guide");
    expect(text).toContain("Flour, water and salt are all a mock loaf needs.");
    expect(text).toContain("### Steps");
    expect(text).toContain("- Mix the dough\n\n- Rest it\n\n- Bake it");
    expect(text).toContain("mock code\n  block");
    expect(text).not.toContain("Mock footer links");
    expect(text).not.toContain("Shop");
  });

  it("falls back to the whole body for short pages and refuses empty ones", () => {
    const short = readHtml("<title>Tiny</title><p>Just one mock line.</p>", "http://127.0.0.1:9/x");
    expect(short.text).toBe("Just one mock line.");
    expect(short.document).toMatchObject({ title: "Tiny", site: "127.0.0.1" });
    expect(() => readHtml("<title>Empty</title><body></body>", "https://mock.example/")).toThrow(DocumentError);
  });
});

describe("blocksToText", () => {
  it("joins nested blocks once", () => {
    const root = new DOMParser().parseFromString("<blockquote><p>quoted</p></blockquote><div>loose</div>", "text/html").body;
    expect(blocksToText(root)).toBe("quoted");
    const loose = new DOMParser().parseFromString("<div>only <b>loose</b> text</div>", "text/html").body;
    expect(blocksToText(loose)).toBe("only loose text");
  });
});

describe("URL helpers", () => {
  it("derives sites, permission patterns and PDF guesses", () => {
    expect(siteOf("https://www.mock.example/a")).toEqual({ site: "mock.example", siteUrl: "https://www.mock.example" });
    expect(siteOf("file:///Users/mock/doc.pdf")).toEqual({ site: "Local files", siteUrl: "" });
    expect(originPattern("https://mock.example:8443/a?b")).toBe("https://mock.example:8443/*");
    expect(originPattern("file:///tmp/a.pdf")).toBe("file:///*");
    expect(looksLikePdf("https://mock.example/paper.PDF?download=1")).toBe(true);
    expect(looksLikePdf("https://mock.example/paper")).toBe(false);
  });
});

describe("readPdf", () => {
  it("extracts text and metadata", async () => {
    const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfLib;
    const { document, text } = await readPdf(
      mockPdf(["Mock PDF first line", "Mock PDF second line"], "Mock Paper"),
      "https://mock.example/files/mock-paper.pdf",
      pdfjs,
    );
    expect(document).toMatchObject({ kind: "pdf", title: "Mock Paper", author: "Mock Author", site: "mock.example" });
    expect(text).toContain("Mock PDF first line");
    expect(text).toContain("Mock PDF second line");
  });

  it("explains a PDF without a text layer", async () => {
    const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfLib;
    await expect(readPdf(mockPdf([], ""), "https://mock.example/scan.pdf", pdfjs)).rejects.toThrow(/no text layer/);
  });
});
