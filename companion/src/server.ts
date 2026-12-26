import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  COMPANION_API_VERSION,
  type CompanionConfig,
  type CompanionStatus,
  type SourceKind,
} from "../../shared/types.ts";
import { ConfigError } from "./config.ts";
import { type JobManager, RequestError, validateRequest } from "./jobs.ts";
import { getNote, LibraryAccessError, searchLibrary } from "./library.ts";
import { writeNote } from "./note.ts";
import { buildQueueNote, queueNotePath, validateQueue } from "./read-later.ts";

export interface ServerDeps {
  token: string;
  jobs: JobManager;
  getConfig: () => CompanionConfig;
  updateConfig: (input: unknown) => Promise<CompanionConfig>;
  libraryPath: () => string;
  status: () => Promise<CompanionStatus>;
  now?: () => Date;
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const MAX_BODY_BYTES = 256 * 1024;
/** Jobs can carry the full text of a long page or PDF. */
const MAX_JOB_BODY_BYTES = 12 * 1024 * 1024;
/** A full read-later queue of long addresses. */
const MAX_QUEUE_BODY_BYTES = 4 * 1024 * 1024;

function parseKind(value: string | null): SourceKind | undefined {
  if (!value) return undefined;
  if (value === "video" || value === "page" || value === "pdf") return value;
  throw new HttpError(400, "kind must be video, page or pdf.");
}
const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;

async function readJson(request: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, "Request body is too large.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "Request body is not valid JSON.");
  }
}

function authorized(request: IncomingMessage, token: string): boolean {
  const header = request.headers.authorization ?? "";
  const given = Buffer.from(header.startsWith("Bearer ") ? header.slice(7) : "");
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function createCompanionServer(deps: ServerDeps): Server {
  const route = async (request: IncomingMessage, url: URL): Promise<{ status: number; body: unknown }> => {
    const method = request.method ?? "GET";
    const path = url.pathname;
    const ok = (body: unknown, status = 200) => ({ status, body });

    if (method === "GET" && path === "/health") return ok({ ok: true, apiVersion: COMPANION_API_VERSION });
    if (!authorized(request, deps.token)) {
      throw new HttpError(401, "Missing or wrong pairing token. Copy it from the companion's terminal into settings.");
    }

    if (method === "GET" && path === "/status") return ok(await deps.status());
    if (method === "GET" && path === "/config") return ok(deps.getConfig());
    if (method === "PUT" && path === "/config") return ok(await deps.updateConfig(await readJson(request)));

    if (method === "POST" && path === "/jobs") {
      const { snapshot } = deps.jobs.start(validateRequest(await readJson(request, MAX_JOB_BODY_BYTES)));
      return ok(snapshot, 202);
    }
    const jobId = /^\/jobs\/([0-9a-f-]{36})$/.exec(path)?.[1];
    if (jobId) {
      if (method === "GET") {
        const snapshot = deps.jobs.get(jobId);
        if (!snapshot) throw new HttpError(404, "Job not found. The companion may have restarted.");
        return ok(snapshot);
      }
      if (method === "DELETE") {
        if (!deps.jobs.cancel(jobId)) throw new HttpError(404, "Job not found.");
        return ok({ cancelled: true });
      }
    }

    if (method === "GET" && path === "/library") {
      const entries = await searchLibrary(deps.libraryPath(), {
        query: url.searchParams.get("q") ?? undefined,
        videoId: url.searchParams.get("videoId") ?? undefined,
        url: url.searchParams.get("url") ?? undefined,
        kind: parseKind(url.searchParams.get("kind")),
      });
      return ok({ libraryPath: deps.libraryPath(), entries });
    }
    if (method === "GET" && path === "/library/note") {
      return ok(await getNote(deps.libraryPath(), url.searchParams.get("path") ?? ""));
    }
    if (method === "POST" && path === "/library/read-later") {
      const items = validateQueue(await readJson(request, MAX_QUEUE_BODY_BYTES));
      const created = deps.now?.() ?? new Date();
      const notePath = await writeNote(deps.libraryPath(), queueNotePath(created), buildQueueNote(items, created));
      return ok({ notePath }, 201);
    }
    throw new HttpError(404, `No route for ${method} ${path}.`);
  };

  return createServer((request, response: ServerResponse) => {
    const origin = request.headers.origin;
    const send = (status: number, body: unknown) => {
      response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        ...(origin && EXTENSION_ORIGIN.test(origin)
          ? {
              "Access-Control-Allow-Origin": origin,
              "Access-Control-Allow-Headers": "Authorization, Content-Type",
              "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE",
              Vary: "Origin",
            }
          : {}),
      });
      response.end(status === 204 ? undefined : JSON.stringify(body));
    };

    // Host and Origin checks stop web pages (including DNS rebinding) from reaching the API.
    const port = request.socket.localPort;
    const host = request.headers.host ?? "";
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(403, { error: "Unexpected Host header." });
    if (origin && !EXTENSION_ORIGIN.test(origin)) return send(403, { error: "Origin not allowed." });
    if (request.method === "OPTIONS") return send(204, null);

    route(request, new URL(request.url ?? "/", `http://127.0.0.1:${port}`))
      .then(({ status, body }) => send(status, body))
      .catch((error: Error) => {
        if (error instanceof HttpError) return send(error.status, { error: error.message });
        if (error instanceof RequestError || error instanceof ConfigError) return send(400, { error: error.message });
        if (error instanceof LibraryAccessError) return send(404, { error: error.message });
        console.error(`[server] ${request.method} ${request.url} failed:`, error);
        send(500, { error: error.message || "Internal error." });
      });
  });
}
