import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "./config.ts";
import { chooseModel, cleanCompletion, createChat, detectLlm } from "./llm.ts";

type Handler = (path: string, body: unknown) => { status?: number; json: unknown };

let server: Server | null = null;

async function mockEndpoint(handler: Handler): Promise<string> {
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const { status = 200, json } = handler(request.url ?? "", text ? JSON.parse(text) : null);
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(json));
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)));
  server = null;
});

describe("detectLlm", () => {
  it("recognizes Ollama and lists its models", async () => {
    const baseUrl = await mockEndpoint((path) =>
      path === "/api/tags" ? { json: { models: [{ name: "mock-mistral" }, { name: "mock-llama3" }] } } : { status: 404, json: {} },
    );
    const status = await detectLlm({ ...DEFAULT_CONFIG.llm, baseUrl });
    expect(status).toMatchObject({ available: true, provider: "ollama", location: "local", baseUrl, models: ["mock-mistral", "mock-llama3"] });
    expect(chooseModel(status, "")).toBe("mock-llama3");
    expect(chooseModel(status, "explicit")).toBe("explicit");
  });

  it("falls back to an OpenAI-compatible endpoint", async () => {
    const baseUrl = await mockEndpoint((path) =>
      path === "/v1/models" ? { json: { data: [{ id: "mock-gguf" }] } } : { status: 404, json: {} },
    );
    expect(await detectLlm({ ...DEFAULT_CONFIG.llm, baseUrl })).toMatchObject({
      available: true,
      provider: "openai",
      models: ["mock-gguf"],
    });
  });

  it("reports an unreachable endpoint", async () => {
    const baseUrl = await mockEndpoint(() => ({ status: 500, json: {} }));
    const status = await detectLlm({ ...DEFAULT_CONFIG.llm, baseUrl });
    expect(status.available).toBe(false);
    expect(status.detail).toContain(baseUrl);
    expect(() => createChat(status, "x")).toThrow(/No local model answered/);
    expect(() => chooseModel(status, "")).toThrow(/no model loaded/);
  });
});

describe("createChat", () => {
  it("talks to Ollama and strips reasoning blocks", async () => {
    let received: unknown;
    const baseUrl = await mockEndpoint((path, body) => {
      received = { path, body };
      return { json: { message: { content: "<think>hidden</think>\n## TL;DR\nmock" } } };
    });
    const chat = createChat({ available: true, provider: "ollama", location: "local", baseUrl, models: [], detail: "" }, "mock-llama3");
    expect(await chat("the prompt")).toBe("## TL;DR\nmock");
    expect(received).toMatchObject({
      path: "/api/chat",
      body: { model: "mock-llama3", stream: false, messages: [{ role: "user", content: "the prompt" }] },
    });
  });

  it("talks to an OpenAI-compatible endpoint", async () => {
    const baseUrl = await mockEndpoint((path) =>
      path === "/v1/chat/completions" ? { json: { choices: [{ message: { content: " answer " } }] } } : { status: 404, json: {} },
    );
    const chat = createChat({ available: true, provider: "openai", location: "local", baseUrl, models: [], detail: "" }, "mock-gguf");
    expect(await chat("p")).toBe("answer");
  });

  it("does not use fetch, which fails when an answer takes over 5 minutes", async () => {
    const baseUrl = await mockEndpoint(() => ({ json: { choices: [{ message: { content: "late answer" } }] } }));
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("fetch failed")));
    try {
      const chat = createChat({ available: true, provider: "openai", location: "local", baseUrl, models: [], detail: "" }, "mock-gguf");
      expect(await chat("p")).toBe("late answer");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("surfaces errors and empty answers", async () => {
    const failing = await mockEndpoint(() => ({ status: 404, json: { error: "model not found" } }));
    await expect(
      createChat({ available: true, provider: "ollama", location: "local", baseUrl: failing, models: [], detail: "" }, "missing")("p"),
    ).rejects.toThrow(/Model missing answered 404.*model not found/);
  });

  it("rejects an empty completion", async () => {
    const baseUrl = await mockEndpoint(() => ({ json: { message: { content: "<think>only thoughts</think>" } } }));
    await expect(
      createChat({ available: true, provider: "ollama", location: "local", baseUrl, models: [], detail: "" }, "m")("p"),
    ).rejects.toThrow(/empty answer/);
    expect(cleanCompletion(" a <think>x</think> b ")).toBe("a  b");
  });
});
