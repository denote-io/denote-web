import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { type BrowserContext, chromium, expect, type Page, test, type Worker } from "@playwright/test";

const ROOT = resolve(import.meta.dirname, "..", "..");
const DIST = join(ROOT, "dist");
const FIXTURES = join(import.meta.dirname, "fixtures");
const VIDEO_URL = "https://www.youtube.com/watch?v=mockVID0001";

let workDir: string;
let vault: string;
let llm: Server;
let companion: ChildProcess;
let companionLog = "";
let port: number;
let token: string;
let context: BrowserContext;
let worker: Worker;
let extensionId: string;
const prompts: string[] = [];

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
  const modelUrl = await startMockModel();
  await writeFile(join(home, "config.json"), JSON.stringify({ vaultPath: vault, llm: { baseUrl: modelUrl } }));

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

const tabState = (urlPattern: string) =>
  worker.evaluate(async (pattern) => {
    const [tab] = await chrome.tabs.query({ url: pattern });
    if (tab?.id === undefined) return null;
    const [enabled, panel] = await Promise.all([
      chrome.action.isEnabled(tab.id),
      chrome.sidePanel.getOptions({ tabId: tab.id }),
    ]);
    return { action: enabled, panel: panel.enabled === true };
  }, urlPattern);

async function openPanel(hash = ""): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 420, height: 760 });
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html${hash}`);
  return page;
}

test("is available only on YouTube video tabs", async () => {
  const video = await context.newPage();
  await video.goto(VIDEO_URL);
  await expect.poll(() => tabState("https://www.youtube.com/watch*")).toEqual({ action: true, panel: true });

  await video.goto("https://www.youtube.com/feed/subscriptions");
  await expect.poll(() => tabState("https://www.youtube.com/feed/*")).toEqual({ action: false, panel: false });
  await video.close();
});

test("pairs, summarizes the current video, saves it and finds it in the library", async () => {
  const video = await context.newPage();
  await video.goto(VIDEO_URL);

  const panel = await openPanel("#settings");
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
  await expect(panel.getByText("Open a YouTube video")).toBeVisible();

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
  const notePath = join(vault, "YouTube", "Mock Channel", "Mock video about sourdough [mockVID0001].md");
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
