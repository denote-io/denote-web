import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { postLong } from "./http.ts";

let server: Server | null = null;

async function serve(listener: RequestListener): Promise<string> {
  server = createServer(listener);
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const post = { headers: {}, body: "città", timeoutMs: 5000 };

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)));
  server = null;
});

describe("postLong", () => {
  it("returns the status and the text, and sends the body in UTF-8", async () => {
    const url = await serve((request, response) => {
      response.writeHead(418);
      request.pipe(response);
    });
    expect(await postLong(url, post)).toEqual({ status: 418, text: "città" });
  });

  it("says when the server does not answer in time", async () => {
    const url = await serve(() => undefined);
    await expect(postLong(url, { ...post, timeoutMs: 50 })).rejects.toThrow(/did not answer within/);
  });

  it("explains a dropped or refused connection", async () => {
    const url = await serve((request) => request.socket.destroy());
    await expect(postLong(url, post)).rejects.toThrow(/closed before the answer.*ECONNRESET/);
    await new Promise((resolve) => server?.close(resolve));
    server = null;
    await expect(postLong(url, post)).rejects.toThrow(/Is the server running\?.*ECONNREFUSED/);
  });

  it("fails when the answer is cut off halfway", async () => {
    const url = await serve((_request, response) => {
      response.writeHead(200, { "Content-Length": 100 });
      response.write("half", () => response.destroy());
    });
    await expect(postLong(url, post)).rejects.toThrow(/closed before the answer/);
  });

  it("stops when cancelled", async () => {
    const url = await serve(() => undefined);
    const controller = new AbortController();
    const pending = postLong(url, { ...post, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});
