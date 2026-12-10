import { Readability } from "@mozilla/readability";
import type { DocumentMetadata } from "../../shared/types.ts";

export interface ReadDocument {
  document: DocumentMetadata;
  text: string;
}

export class DocumentError extends Error {}

const BLOCKS = "h1,h2,h3,h4,h5,h6,p,li,pre,blockquote,figcaption,td,th,dt,dd";
const MAX_HTML_CHARS = 20_000_000;

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** One paragraph per block, headings as Markdown, so the note keeps the article's shape. */
export function blocksToText(root: Element): string {
  const blocks = [...root.querySelectorAll(BLOCKS)].filter(
    (element) => !element.parentElement?.closest(BLOCKS) || element.tagName === "LI",
  );
  const paragraphs = blocks
    .map((element) => {
      const tag = element.tagName.toLowerCase();
      if (tag === "pre") return (element.textContent ?? "").trim();
      const text = squash(
        tag === "li"
          ? [...element.childNodes]
              .filter((node) => !(node instanceof Element && node.matches("ul,ol")))
              .map((node) => node.textContent ?? "")
              .join(" ")
          : (element.textContent ?? ""),
      );
      if (!text) return "";
      if (/^h[1-6]$/.test(tag)) return `${"#".repeat(Math.min(Number(tag[1]) + 1, 6))} ${text}`;
      return tag === "li" ? `- ${text}` : text;
    })
    .filter(Boolean);
  return paragraphs.length > 0 ? paragraphs.join("\n\n") : squash(root.textContent ?? "");
}

export function siteOf(url: string): { site: string; siteUrl: string } {
  const parsed = new URL(url);
  if (parsed.protocol === "file:") return { site: "Local files", siteUrl: "" };
  return { site: parsed.hostname.replace(/^www\./, ""), siteUrl: parsed.origin };
}

function languageOf(value: string | null | undefined): string | null {
  const code = value?.trim().split(/[-_]/)[0]?.toLowerCase();
  return code && /^[a-z]{2,3}$/.test(code) ? code : null;
}

/** Reader-mode extraction: drops navigation, ads and comments, keeps the article. */
export function readHtml(html: string, url: string, fallbackTitle = ""): ReadDocument {
  if (html.length > MAX_HTML_CHARS) throw new DocumentError("This page is too large to read.");
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const base = parsed.createElement("base");
  base.href = url;
  parsed.head.prepend(base);
  const lang = languageOf(parsed.documentElement.lang);
  const article = new Readability(parsed.cloneNode(true) as Document).parse();

  let text = "";
  if (article?.content) {
    const container = new DOMParser().parseFromString(article.content, "text/html").body;
    text = blocksToText(container);
  }
  if (!text.trim() && parsed.body) text = blocksToText(parsed.body);
  if (!text.trim()) throw new DocumentError("This page has no readable text.");

  const { site, siteUrl } = siteOf(url);
  return {
    document: {
      kind: "page",
      url,
      title: squash(article?.title || parsed.title || fallbackTitle) || site,
      site: squash(article?.siteName ?? "") || site,
      siteUrl,
      author: squash(article?.byline ?? "") || null,
      published: article?.publishedTime?.slice(0, 10) || null,
      language: languageOf(article?.lang) ?? lang,
    },
    text,
  };
}

interface PdfTextItem {
  str?: string;
  hasEOL?: boolean;
}

export interface PdfLib {
  getDocument(source: { data: Uint8Array; isEvalSupported: boolean; disableFontFace: boolean; verbosity: number }): {
    promise: Promise<{
      numPages: number;
      getPage(number: number): Promise<{ getTextContent(): Promise<{ items: PdfTextItem[] }> }>;
      getMetadata(): Promise<{ info: unknown }>;
    }>;
    destroy(): Promise<void>;
  };
}

async function loadPdfLib(): Promise<PdfLib> {
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs as unknown as PdfLib;
}

function fileTitle(url: string): string {
  const name = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
  return name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim();
}

/** Blank lines split paragraphs, every page starts a new one, and words hyphenated across lines are joined. */
export async function readPdf(data: Uint8Array, url: string, lib?: PdfLib): Promise<ReadDocument> {
  const pdfjs = lib ?? (await loadPdfLib());
  // Text extraction needs no font files; verbosity 0 keeps pdf.js from warning that they are missing.
  const task = pdfjs.getDocument({ data, isEvalSupported: false, disableFontFace: true, verbosity: 0 });
  try {
    const pdf = await task.promise;
    const pages: string[] = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      const content = await (await pdf.getPage(number)).getTextContent();
      let page = "";
      for (const item of content.items) {
        page += item.str ?? "";
        if (item.hasEOL) page += "\n";
      }
      pages.push(
        page
          .split(/\n\s*\n/)
          .map((paragraph) => squash(paragraph.replace(/-\n(?=\p{Ll})/gu, "")))
          .filter(Boolean)
          .join("\n\n"),
      );
    }
    const text = pages.filter(Boolean).join("\n\n");
    if (!text.trim()) {
      throw new DocumentError("This PDF has no text layer (it may be scanned). Run OCR on it first.");
    }
    const info = ((await pdf.getMetadata().catch(() => ({ info: {} }))).info ?? {}) as Record<string, unknown>;
    const meta = (key: string) => (typeof info[key] === "string" ? squash(info[key]) : "");
    const { site, siteUrl } = siteOf(url);
    return {
      document: {
        kind: "pdf",
        url,
        title: meta("Title") || fileTitle(url) || site,
        site,
        siteUrl,
        author: meta("Author") || null,
        published: null,
        language: languageOf(meta("Language")),
      },
      text,
    };
  } finally {
    await task.destroy();
  }
}

/** Origins the extension may read on request; YouTube and the companion are granted at install. */
export const READ_ORIGINS = ["https://*/*", "http://*/*", "file:///*"];

export function originPattern(url: string): string {
  const parsed = new URL(url);
  return parsed.protocol === "file:" ? "file:///*" : `${parsed.origin}/*`;
}

export const looksLikePdf = (url: string) => /\.pdf$/i.test(new URL(url).pathname);

interface Probe {
  contentType: string;
  html: string;
  title: string;
}

/** Reads the page in the tab, or downloads the PDF it shows. Call from a click: it may ask for permission. */
export async function readTab(tabId: number, url: string, title = ""): Promise<ReadDocument> {
  const granted = await chrome.permissions.request({ origins: [originPattern(url)] });
  if (!granted) throw new DocumentError("Denote needs permission to read this site. Allow it and try again.");

  let probe: Probe | null = null;
  if (!looksLikePdf(url)) {
    try {
      const [injection] = await chrome.scripting.executeScript({
        target: { tabId },
        func: (): Probe => ({
          contentType: document.contentType,
          html: document.contentType.includes("html") ? document.documentElement.outerHTML : "",
          title: document.title,
        }),
      });
      probe = (injection?.result as Probe | undefined) ?? null;
    } catch (error) {
      throw new DocumentError(`Could not read this tab: ${(error as Error).message}`);
    }
  }

  if (probe && probe.contentType !== "application/pdf") {
    if (!probe.html) throw new DocumentError(`Cannot summarize ${probe.contentType} content.`);
    return readHtml(probe.html, url, probe.title || title);
  }

  let response: Response;
  try {
    response = await fetch(url, { credentials: "include" });
  } catch (error) {
    throw new DocumentError(
      url.startsWith("file:")
        ? 'Could not open the local PDF. Turn on "Allow access to file URLs" for Denote Web in chrome://extensions.'
        : `Could not download the PDF: ${(error as Error).message}`,
    );
  }
  if (!response.ok) throw new DocumentError(`Could not download the PDF (HTTP ${response.status}).`);
  return readPdf(new Uint8Array(await response.arrayBuffer()), url);
}
