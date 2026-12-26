import type {
  CompanionConfig,
  CompanionStatus,
  JobSnapshot,
  LibraryEntry,
  LibraryNote,
  ReadLaterItem,
  SourceKind,
  SummarizeRequest,
} from "../../shared/types.ts";

export class CompanionError extends Error {
  readonly kind: "offline" | "unauthorized" | "request";

  constructor(kind: CompanionError["kind"], message: string) {
    super(message);
    this.name = "CompanionError";
    this.kind = kind;
  }
}

export interface CompanionClient {
  status(): Promise<CompanionStatus>;
  getConfig(): Promise<CompanionConfig>;
  updateConfig(config: CompanionConfig): Promise<CompanionConfig>;
  startJob(request: SummarizeRequest): Promise<JobSnapshot>;
  getJob(id: string): Promise<JobSnapshot>;
  cancelJob(id: string): Promise<void>;
  library(query: { q?: string; videoId?: string; url?: string; kind?: SourceKind }): Promise<{ libraryPath: string; entries: LibraryEntry[] }>;
  note(path: string): Promise<LibraryNote & { absolutePath: string }>;
  /** Writes the read-later queue as a checklist note and returns the file's absolute path. */
  saveQueue(items: ReadLaterItem[]): Promise<{ notePath: string }>;
}

export function createCompanionClient(port: number, token: string, fetcher: typeof fetch = fetch): CompanionClient {
  const base = `http://127.0.0.1:${port}`;

  async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetcher(`${base}${path}`, {
        method: init.method ?? "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch {
      throw new CompanionError("offline", `The companion is not running on port ${port}. Start it with: npm run companion`);
    }
    const payload = (await response.json().catch(() => null)) as { error?: string } | null;
    if (response.status === 401) {
      throw new CompanionError("unauthorized", payload?.error ?? "The pairing token is missing or wrong.");
    }
    if (!response.ok) {
      throw new CompanionError("request", payload?.error ?? `The companion answered ${response.status}.`);
    }
    return payload as T;
  }

  const query = (params: Record<string, string | undefined>) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
    const text = search.toString();
    return text ? `?${text}` : "";
  };

  return {
    status: () => call("/status"),
    getConfig: () => call("/config"),
    updateConfig: (config) => call("/config", { method: "PUT", body: config }),
    startJob: (request) => call("/jobs", { method: "POST", body: request }),
    getJob: (id) => call(`/jobs/${id}`),
    cancelJob: async (id) => {
      await call(`/jobs/${id}`, { method: "DELETE" });
    },
    library: (params) => call(`/library${query(params)}`),
    note: (path) => call(`/library/note${query({ path })}`),
    saveQueue: (items) => call("/library/read-later", { method: "POST", body: { items } }),
  };
}
