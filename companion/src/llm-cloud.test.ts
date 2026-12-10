import { writeFile } from "node:fs/promises";
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import type { LlmStatus } from "../../shared/types.ts";
import type { RunOptions } from "./exec.ts";
import { anthropicStatus, cliStatus, createAnthropicChat, createCliChat } from "./llm-cloud.ts";
import { chooseModel, contextChars, createChat, isLoopback, modelLabel } from "./llm.ts";

const find = async (names: string[]) => `/mock/bin/${names[0]}`;
const missing = async () => null;

describe("subscription CLIs", () => {
  it("reports whether the CLI is installed", async () => {
    expect(await cliStatus("claude-cli", find)).toMatchObject({
      available: true,
      provider: "claude-cli",
      location: "subscription",
    });
    expect((await cliStatus("codex-cli", missing)).detail).toMatch(/Codex is not installed/);
  });

  it("runs claude headless with no tools, the prompt on stdin and no API key", async () => {
    process.env.ANTHROPIC_API_KEY = "mock-key";
    const calls: { command: string; args: string[]; options?: RunOptions }[] = [];
    const chat = createCliChat("claude-cli", "mock-sonnet", {
      find,
      run: async (command, args, options) => {
        calls.push({ command, args, options });
        return { stdout: "answer", stderr: "" };
      },
    });
    expect(await chat("the prompt")).toBe("answer");
    delete process.env.ANTHROPIC_API_KEY;
    const [call] = calls;
    expect(call?.command).toBe("/mock/bin/claude");
    expect(call?.args).toEqual(
      expect.arrayContaining(["-p", "--tools", "", "--safe-mode", "--no-session-persistence", "--model", "mock-sonnet"]),
    );
    expect(call?.options?.input).toBe("the prompt");
    expect(call?.options?.env?.ANTHROPIC_API_KEY).toBeUndefined();
    expect(call?.options?.cwd).toMatch(/denote-web-llm-/);
  });

  it("reads codex's final message from its output file", async () => {
    const chat = createCliChat("codex-cli", null, {
      find,
      run: async (_command, args) => {
        expect(args).toEqual(expect.arrayContaining(["exec", "--sandbox", "read-only", "--ephemeral", "-"]));
        expect(args).not.toContain("--model");
        const outFile = args[args.indexOf("--output-last-message") + 1] ?? "";
        await writeFile(outFile, "from file");
        return { stdout: "progress noise", stderr: "" };
      },
    });
    expect(await chat("p")).toBe("from file");
  });

  it("explains a CLI that disappeared", async () => {
    await expect(createCliChat("gemini-cli", null, { find: missing })("p")).rejects.toThrow(/Gemini CLI is not installed/);
  });

  it("uses the CLI's own model unless one is set", () => {
    const status: LlmStatus = {
      available: true,
      provider: "claude-cli",
      location: "subscription",
      baseUrl: null,
      models: [],
      detail: "",
    };
    expect(chooseModel(status, "")).toBe("");
    expect(modelLabel(status, "")).toBe("Claude Code default");
    expect(chooseModel(status, "opus")).toBe("opus");
    expect(contextChars(status, 0)).toBe(400_000);
    expect(contextChars({ ...status, location: "local" }, 0)).toBe(24_000);
    expect(contextChars(status, 5000)).toBe(5000);
  });
});

type FakeClient = { models: { list: unknown }; beta: { messages: { create: unknown } } };
const fakeFactory = (client: FakeClient) => () => client as unknown as Anthropic;

describe("Anthropic API", () => {
  it("lists models as its status", async () => {
    const status = await anthropicStatus(
      fakeFactory({ models: { list: async () => ({ data: [{ id: "mock-claude" }] }) }, beta: { messages: { create: vi.fn() } } }),
    );
    expect(status).toMatchObject({ available: true, provider: "anthropic", location: "api", models: ["mock-claude"] });
    expect(chooseModel(status, "")).toBe("claude-opus-5-5");
  });

  it("turns failures into a readable status", async () => {
    const status = await anthropicStatus(() => {
      throw new Error("no credentials found");
    });
    expect(status).toMatchObject({ available: false, detail: "no credentials found" });
  });

  it("asks for text and opts into refusal fallback on supported models", async () => {
    const create = vi.fn(async () => ({
      stop_reason: "end_turn",
      content: [
        { type: "thinking", thinking: "" },
        { type: "text", text: "## TL;DR\n" },
        { type: "text", text: "mock" },
      ],
    }));
    const chat = createAnthropicChat("claude-opus-5-5", fakeFactory({ models: { list: vi.fn() }, beta: { messages: { create } } }));
    expect(await chat("prompt")).toBe("## TL;DR\nmock");
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "claude-opus-5-5",
        max_tokens: 16000,
        fallbacks: "default",
        betas: ["server-side-fallback-2026-07-01"],
        messages: [{ role: "user", content: "prompt" }],
      }),
      expect.anything(),
    );
  });

  it("reports a refusal and leaves fallback off for other models", async () => {
    const create = vi.fn(async () => ({
      stop_reason: "refusal",
      stop_details: { explanation: "mock reason" },
      content: [],
    }));
    const chat = createAnthropicChat("mock-haiku", fakeFactory({ models: { list: vi.fn() }, beta: { messages: { create } } }));
    await expect(chat("p")).rejects.toThrow("mock-haiku declined to summarize this content: mock reason");
    expect(create).toHaveBeenCalledWith(expect.not.objectContaining({ fallbacks: expect.anything() }), expect.anything());
  });

  it("refuses to build a chat for an unavailable provider", () => {
    expect(() =>
      createChat({ available: false, provider: null, location: "api", baseUrl: null, models: [], detail: "nope" }, ""),
    ).toThrow("nope");
  });
});

describe("isLoopback", () => {
  it("tells local endpoints from hosted ones", () => {
    expect(isLoopback("http://127.0.0.1:11434")).toBe(true);
    expect(isLoopback("http://localhost:8080")).toBe(true);
    expect(isLoopback("https://api.mock.example/v1")).toBe(false);
    expect(isLoopback("not a url")).toBe(false);
  });
});
