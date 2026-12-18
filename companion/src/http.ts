import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

export interface LongPost {
  headers: Record<string, string>;
  body: string | Uint8Array;
  timeoutMs: number;
  signal?: AbortSignal;
}

const CONNECTION_HINTS: Record<string, string> = {
  ECONNREFUSED: "nothing is listening there. Is the server running?",
  ECONNRESET: "the connection closed before the answer was complete. The server may have crashed or run out of memory; check its log.",
  ENOTFOUND: "the host name does not exist.",
};

/**
 * POST for answers that can take many minutes. Node's `fetch` gives up with a bare "fetch failed"
 * when the headers take over 5 minutes, and a model that does not stream sends them only when it is done.
 */
export async function postLong(url: string, options: LongPost): Promise<{ status: number; text: string }> {
  const { headers, body, timeoutMs, signal } = options;
  const target = new URL(url);
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    return await new Promise((resolve, reject) => {
      const send = target.protocol === "https:" ? httpsRequest : httpRequest;
      const request = send(
        target,
        {
          method: "POST",
          headers: { ...headers, "Content-Length": Buffer.byteLength(body) },
          agent: false,
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("error", reject);
          response.on("end", () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
        },
      );
      request.on("socket", (socket) => socket.setKeepAlive(true, 30_000));
      request.on("error", reject);
      request.end(body);
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (timeout.aborted) {
      throw new Error(`${target.origin} did not answer within ${Math.round(timeoutMs / 60_000)} minutes.`, { cause: error });
    }
    const { code = "", message } = error as NodeJS.ErrnoException;
    throw new Error(`Request to ${target.origin} failed: ${CONNECTION_HINTS[code] ?? message}${code ? ` (${code})` : ""}`, {
      cause: error,
    });
  }
}
