import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { type BrowserContext, chromium, expect, type Page, test, type Worker } from "@playwright/test";
import { mockPdf } from "../mock-pdf.ts";

const ROOT = resolve(import.meta.dirname, "..", "..");
const DIST = join(ROOT, "dist");
const FIXTURES = join(import.meta.dirname, "fixtures");
const VIDEO_URL = "https://www.youtube.com/watch?v=mockVID0001";

let workDir: string;
let vault: string;
let llm: Server;
let llmUrl: string;
let companion: ChildProcess;
let companionLog = "";
let port: number;
let token: string;
let context: BrowserContext;
let worker: Worker;
let extensionId: string;
const prompts: string[] = [];

const ARTICLE = `<!doctype html><html lang="it"><head><title>Mock focaccia article</title></head><body>
<nav>Mock navigation links</nav><article><h1>Mock focaccia article</h1>
<p>${"Focaccia needs olive oil, a long rise and a hot oven. ".repeat(10)}</p>
<p>${"Dimple the dough with oiled fingers before baking. ".repeat(10)}</p></article>
<footer>Mock footer</footer></body></html>`;

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const { port: free } = probe.address() as AddressInfo;
  await new Promise((done) => probe.close(done));
  return free;
}

async function startMockModel(): Promise<string> {
  llm = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    request.on("end", () => {
      if (request.url === "/article") {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return response.end(ARTICLE);
      }
      if (request.url === "/papers/mock-paper.pdf") {
        // Headless Chromium downloads PDFs instead of showing them, so the tab gets a page and the extension the PDF.
        if (request.headers["sec-fetch-dest"] === "document") {
          response.writeHead(200, { "Content-Type": "text/html" });
          return response.end("<title>mock-paper.pdf</title><p>PDF viewer stand-in</p>");
        }
        response.writeHead(200, { "Content-Type": "application/pdf" });
        return response.end(Buffer.from(mockPdf(["Mock paper says rye needs more water."], "Mock Rye Paper")));
      }
      response.writeHead(200, { "Content-Type": "application/json" });
      if (request.url === "/v1/models") return response.end(JSON.stringify({ data: [{ id: "mock-llama" }] }));
      if (request.url === "/v1/chat/completions") {
        const prompt = (JSON.parse(body) as { messages: { content: string }[] }).messages[0]?.content ?? "";
        prompts.push(prompt);
        const content = "## TL;DR\nA **mock summary** about bread.\n\n## Key points\n- Feed the starter";
        return response.end(JSON.stringify({ choices: [{ message: { content } }] }));
      }
      response.end("{}");
    });
  });
  await new Promise<void>((done) => llm.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(llm.address() as AddressInfo).port}`;
}

test.beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "denote-web-e2e-"));
  vault = join(workDir, "vault");
  const home = join(workDir, "home");
  await mkdir(home, { recursive: true });
  llmUrl = await startMockModel();
  await writeFile(join(home, "config.json"), JSON.stringify({ vaultPath: vault, llm: { baseUrl: llmUrl } }));

  port = await freePort();
  companion = spawn(process.execPath, [join(ROOT, "companion", "src", "main.ts"), "--port", String(port)], {
    env: { ...process.env, DENOTE_WEB_HOME: home, PATH: `${join(FIXTURES, "bin")}${delimiter}${process.env.PATH}` },
    stdio: ["ignore", "pipe", "pipe"],
  });
  companion.stdout?.on("data", (chunk: Buffer) => (companionLog += chunk.toString("utf8")));
  companion.stderr?.on("data", (chunk: Buffer) => (companionLog += chunk.toString("utf8")));
  await expect
    .poll(async () => {
      if (companion.exitCode !== null) throw new Error(`The companion exited early:\n${companionLog}`);
      return fetch(`http://127.0.0.1:${port}/health`).then(
        (response) => response.ok,
        () => false,
      );
    })
    .toBe(true);
  token = (await readFile(join(home, "token"), "utf8")).trim();

  context = await chromium.launchPersistentContext(join(workDir, "profile"), {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  await context.route("https://www.youtube.com/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/oembed") {
      return route.fulfill({
        json: {
          title: "Mock video about sourdough",
          author_name: "Mock Channel",
          author_url: "https://www.youtube.com/@mockchannel",
        },
      });
    }
    return route.fulfill({ contentType: "text/html", body: "<title>Mock YouTube</title><h1>Mock YouTube page</h1>" });
  });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  extensionId = new URL(worker.url()).host;
});

test.afterAll(async () => {
  await context?.close();
  companion?.kill();
  await new Promise((done) => (llm ? llm.close(done) : done(null)));
  if (workDir) await rm(workDir, { recursive: true, force: true });
});

async function openPanel(hash = ""): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 420, height: 760 });
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html${hash}`);
  return page;
}

test("opens its panel from the toolbar on any tab", async () => {
  const behavior = await worker.evaluate(async () => ({
    panel: (await chrome.sidePanel.getOptions({})).enabled,
    onClick: (await chrome.sidePanel.getPanelBehavior()).openPanelOnActionClick,
  }));
  expect(behavior).toEqual({ panel: true, onClick: true });
});

test("pairs, summarizes the current video, saves it and finds it in the library", async () => {
  const video = await context.newPage();
  await video.goto(VIDEO_URL);

  const panel = await openPanel("#settings");
  // Not the default port: a real companion may be running there.
  await panel.getByLabel("Port").fill(String(await freePort()));
  await panel.getByRole("button", { name: "Save and connect" }).click();
  await expect(panel.getByRole("status").first()).toHaveText("Companion offline");
  await expect(panel.getByRole("alert")).toContainText("npm run companion");

  await panel.getByLabel("Port").fill(String(port));
  await panel.getByRole("button", { name: "Save and connect" }).click();
  await expect(panel.getByRole("alert")).toContainText("pairing token");

  await panel.getByLabel("Pairing token").fill(token);
  await panel.getByRole("button", { name: "Save and connect" }).click();
  await expect(panel.getByRole("status").first()).toHaveText("Companion connected");
  await expect(panel.getByText("mock-yt-dlp")).toBeVisible();

  await panel.getByRole("tab", { name: "Summarize" }).click();
  await expect(panel.getByText("Open a video, page or PDF")).toBeVisible();

  // The panel follows the active tab, exactly as it does when docked beside a video.
  await video.bringToFront();
  await expect(panel.getByRole("heading", { name: "Mock video about sourdough" })).toBeVisible();
  await expect(panel.getByText("Global default")).toBeVisible();

  await panel.getByLabel(/^Template/).selectOption({ label: "Study notes" });
  await expect(panel.getByText("Just this time")).toBeVisible();
  await expect(panel.getByLabel("Summary language")).toHaveValue("en");
  await panel.getByLabel("Summary language").selectOption({ label: "Italian" });
  await panel.getByRole("button", { name: "Summarize video" }).click();

  await expect(panel.getByText("A mock summary about bread.")).toBeVisible();
  await expect(panel.locator(".markdown strong")).toHaveText("mock summary");
  await expect(panel.getByRole("timer")).toHaveText(/^Total time \d+:\d\d$/);
  const notePath = join(vault, "denote-web", "youtube", "mockchannel-mock-channel", "mock-video-about-sourdough-mockVID0001.md");
  await expect(panel.getByRole("link", { name: "Open in Denote" })).toHaveAttribute(
    "href",
    `denote:///${notePath.slice(1).split("/").map(encodeURIComponent).join("/")}`,
  );

  const note = await readFile(notePath, "utf8");
  expect(note).toContain('template: "Study notes"');
  expect(note).toContain("transcript_source: subtitles");
  expect(note).toContain("[0:01](https://www.youtube.com/watch?v=mockVID0001&t=1s) Welcome to the mock bakery.");
  expect(prompts.at(-1)).toContain("Today we feed the sourdough starter.");
  expect(note).toContain("language: en\nsummary_language: it\n");
  expect(prompts.at(-1)).toContain("study notes in Italian");

  await panel.getByRole("tab", { name: "Library" }).click();
  await panel.getByRole("searchbox", { name: "Search library" }).fill("crust sings");
  await panel.getByRole("button", { name: /Mock video about sourdough/ }).click();
  await expect(panel.getByRole("heading", { name: "Transcript" })).toBeVisible();
  await expect(panel.getByText("Bake it until the crust sings.")).toBeVisible();

  await panel.getByRole("button", { name: "Library" }).click();
  await panel.getByRole("searchbox", { name: "Search library" }).fill("no such words here");
  await expect(panel.getByText("No matches")).toBeVisible();
});

test("can leave the transcript out, or skip the note for a one-shot summary", async () => {
  const folder = join(vault, "denote-web", "youtube", "mockchannel-mock-channel");
  const before = await readdir(folder);
  const video = await context.newPage();
  await video.goto(VIDEO_URL);
  const panel = await openPanel();
  await video.bringToFront();

  // Reopening the panel shows the last job for this video.
  await panel.getByRole("button", { name: "New summary" }).click();
  await panel.getByLabel("Include the transcript in the note").uncheck();
  await panel.getByRole("button", { name: "Summarize video" }).click();
  await expect(panel.getByRole("link", { name: "Open in Denote" })).toBeVisible();
  const added = (await readdir(folder)).filter((name) => !before.includes(name));
  expect(added).toHaveLength(1);
  const note = await readFile(join(folder, added[0] ?? ""), "utf8");
  expect(note).toContain("## Summary");
  expect(note).not.toContain("## Transcript");

  await panel.getByRole("button", { name: "New summary" }).click();
  await panel.getByLabel("Save note to library").uncheck();
  await expect(panel.getByLabel("Include the transcript in the note")).toHaveCount(0);
  await expect(panel.getByText("One-shot summary: it is shown here only")).toBeVisible();
  await panel.getByRole("button", { name: "Summarize video" }).click();
  await expect(panel.getByText("One-shot summary, not saved")).toBeVisible();
  await expect(panel.getByText("A mock summary about bread.")).toBeVisible();
  await expect(panel.getByRole("link", { name: "Open in Denote" })).toHaveCount(0);
  expect(await readdir(folder)).toHaveLength(before.length + 1);
});

test("summarizes a web page and a PDF with their own forms", async () => {
  const siteFolder = join(vault, "denote-web", "pages", new URL(llmUrl).host.replace(":", "-"));
  const page = await context.newPage();
  await page.goto(`${llmUrl}/article`);
  const panel = await openPanel();
  await page.bringToFront();

  await expect(panel.getByRole("heading", { name: "Mock focaccia article" })).toBeVisible();
  await expect(panel.getByText("Web page · 127.0.0.1")).toBeVisible();
  await expect(panel.getByLabel("Transcript language")).toHaveCount(0);
  await panel.getByLabel("Summary language").selectOption({ label: "Same as the page" });
  await panel.getByRole("button", { name: "Summarize page" }).click();

  await expect(panel.getByText("A mock summary about bread.")).toBeVisible();
  expect(prompts.at(-1)).toContain("Summarize the web page \"Mock focaccia article\" by 127.0.0.1");
  expect(prompts.at(-1)).toContain("Write Markdown in Italian");
  expect(prompts.at(-1)).toContain("Dimple the dough with oiled fingers");
  expect(prompts.at(-1)).not.toContain("Mock navigation links");
  const pageNote = await readFile(join(siteFolder, "article-mock-focaccia-article.md"), "utf8");
  expect(pageNote).toContain("kind: page");
  expect(pageNote).toContain("## Page text");

  await page.goto(`${llmUrl}/papers/mock-paper.pdf`);
  await page.bringToFront();
  await expect(panel.getByText("PDF · 127.0.0.1")).toBeVisible();
  await panel.getByRole("button", { name: "Summarize PDF" }).click();
  await expect(panel.getByText("PDF, 7 words")).toBeVisible();
  expect(prompts.at(-1)).toContain("Summarize the PDF \"Mock Rye Paper\"");
  expect(prompts.at(-1)).toContain("Mock paper says rye needs more water.");
  const pdfNote = await readFile(join(siteFolder, "papers-mock-paper-pdf-mock-rye-paper.md"), "utf8");
  expect(pdfNote).toContain("tags: [pdf, denote-web]");

  await panel.getByRole("tab", { name: "Library" }).click();
  await panel.getByLabel("Kind").selectOption({ label: "PDFs" });
  await expect(panel.getByRole("button", { name: /Mock Rye Paper/ })).toBeVisible();
  await expect(panel.getByRole("button", { name: /Mock focaccia article/ })).toHaveCount(0);
});
