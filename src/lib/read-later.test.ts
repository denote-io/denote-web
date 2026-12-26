import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { READ_LATER_LIMIT, type ReadLaterItem } from "../../shared/types.ts";
import {
  addItem,
  addToQueue,
  changeQueue,
  clearRead,
  findItem,
  loadQueue,
  onQueueChanged,
  orderQueue,
  queueKey,
  removeItem,
  sanitizeQueue,
  setRead,
} from "./read-later.ts";

const item = (overrides: Partial<ReadLaterItem> = {}): ReadLaterItem => ({
  url: "https://mock.example/articles/bread",
  title: "Mock bread article",
  kind: "page",
  addedAt: 1_000,
  read: false,
  ...overrides,
});

describe("queueKey", () => {
  it.each([
    ["https://mock.example/articles/bread#comments", "https://mock.example/articles/bread"],
    ["https://mock.example/articles/bread#:~:text=mock", "https://mock.example/articles/bread"],
    ["HTTPS://Mock.Example:443/articles/bread", "https://mock.example/articles/bread"],
    ["https://mock.example/articles/bread?page=2#top", "https://mock.example/articles/bread?page=2"],
    ["https://docs.mock.example/#/guide/start", "https://docs.mock.example/#/guide/start"],
    ["https://docs.mock.example/#!/guide", "https://docs.mock.example/#!/guide"],
    ["file:///Users/mock/Papers/rye.pdf#page=3", "file:///Users/mock/Papers/rye.pdf"],
  ])("gives %j the key %j", (url, key) => {
    expect(queueKey(url)).toBe(key);
  });

  it("gives every address of a YouTube video the same key", () => {
    const key = "https://www.youtube.com/watch?v=abcDEF12345";
    for (const url of [
      "https://www.youtube.com/watch?v=abcDEF12345&t=90s&list=PLmock",
      "https://youtu.be/abcDEF12345",
      "https://m.youtube.com/watch?v=abcDEF12345",
      "https://www.youtube.com/shorts/abcDEF12345",
    ]) {
      expect(queueKey(url)).toBe(key);
    }
  });

  it.each(["chrome://extensions", "chrome-extension://mock/sidepanel.html", "javascript:alert(1)", "about:blank", "not a url", ""])(
    "has no key for %j",
    (url) => {
      expect(queueKey(url)).toBeNull();
    },
  );
});

describe("addItem", () => {
  it("puts a new unread item first", () => {
    const queue = [item()];
    const added = addItem(queue, { url: "https://mock.example/papers/rye.pdf", title: "  Mock rye\n paper ", kind: "pdf" }, 2_000);
    expect(added.outcome).toBe("added");
    expect(added.queue).toEqual([
      { url: "https://mock.example/papers/rye.pdf", title: "Mock rye paper", kind: "pdf", addedAt: 2_000, read: false },
      item(),
    ]);
    expect(queue).toEqual([item()]);
  });

  it("keeps one entry per page", () => {
    const queue = [item()];
    const again = addItem(queue, { url: "https://mock.example/articles/bread#comments", title: "Other title", kind: "page" }, 2_000);
    expect(again).toEqual({ queue, outcome: "exists" });
  });

  it("queues a read page again as unread, at the top, with its latest address and title", () => {
    const queue = [item({ url: "https://mock.example/other", addedAt: 1_500 }), item({ read: true })];
    const again = addItem(queue, { url: "https://mock.example/articles/bread#crust", title: "Mock bread article, updated", kind: "page" }, 2_000);
    expect(again.outcome).toBe("requeued");
    expect(again.queue).toEqual([
      item({ url: "https://mock.example/articles/bread#crust", title: "Mock bread article, updated", addedAt: 2_000 }),
      item({ url: "https://mock.example/other", addedAt: 1_500 }),
    ]);
  });

  it("keeps the known title when the page has none yet", () => {
    const again = addItem([item({ read: true })], { url: item().url, title: "", kind: "page" }, 2_000);
    expect(again.queue[0]?.title).toBe("Mock bread article");
  });

  it("refuses a new page when the queue is full, but still queues a read one again", () => {
    const full = Array.from({ length: READ_LATER_LIMIT }, (_, index) =>
      item({ url: `https://mock.example/p/${index}`, addedAt: index + 1, read: index === 0 }),
    );
    expect(addItem(full, { url: "https://mock.example/new", title: "New", kind: "page" }, 9_000)).toEqual({ queue: full, outcome: "full" });
    const again = addItem(full, { url: "https://mock.example/p/0", title: "Again", kind: "page" }, 9_000);
    expect(again.outcome).toBe("requeued");
    expect(again.queue).toHaveLength(READ_LATER_LIMIT);
  });

  it.each(["chrome://settings", "javascript:alert(1)", `https://mock.example/${"x".repeat(5000)}`])("refuses %j", (url) => {
    const queue = [item()];
    expect(addItem(queue, { url, title: "Mock", kind: "page" }, 2_000)).toEqual({ queue, outcome: "unsupported" });
  });
});

describe("queue changes", () => {
  const queue = [
    item({ url: "https://mock.example/a", addedAt: 3_000 }),
    item({ url: "https://mock.example/b", addedAt: 2_000, read: true }),
    item({ url: "https://www.youtube.com/watch?v=abcDEF12345", kind: "video", addedAt: 1_000 }),
  ];

  it("finds an item by any address of its page", () => {
    expect(findItem(queue, "https://youtu.be/abcDEF12345")).toBe(queue[2]);
    expect(findItem(queue, "https://mock.example/a#part-2")).toBe(queue[0]);
    expect(findItem(queue, "https://mock.example/missing")).toBeUndefined();
    expect(findItem(queue, "chrome://settings")).toBeUndefined();
  });

  it("marks one item read or unread and leaves the rest alone", () => {
    const read = setRead(queue, "https://mock.example/a#part-2", true);
    expect(read.map((entry) => entry.read)).toEqual([true, true, false]);
    expect(read[1]).toBe(queue[1]);
    expect(setRead(read, "https://mock.example/a", false)).toEqual(queue);
    expect(setRead(queue, "https://mock.example/b", true)).toBe(queue);
    expect(setRead(queue, "https://mock.example/missing", true)).toBe(queue);
  });

  it("removes one item", () => {
    expect(removeItem(queue, "https://youtu.be/abcDEF12345")).toEqual([queue[0], queue[1]]);
    expect(removeItem(queue, "https://mock.example/missing")).toBe(queue);
  });

  it("clears the read items only", () => {
    expect(clearRead(queue)).toEqual([queue[0], queue[2]]);
  });

  it("lists unread items first, newest first in each group", () => {
    const mixed = [
      item({ url: "https://mock.example/old-read", addedAt: 1_000, read: true }),
      item({ url: "https://mock.example/old", addedAt: 2_000 }),
      item({ url: "https://mock.example/new-read", addedAt: 4_000, read: true }),
      item({ url: "https://mock.example/new", addedAt: 3_000 }),
    ];
    expect(orderQueue(mixed).map((entry) => new URL(entry.url).pathname)).toEqual(["/new", "/old", "/new-read", "/old-read"]);
    expect(mixed[0]?.url).toBe("https://mock.example/old-read");
  });
});

describe("sanitizeQueue", () => {
  it("returns an empty queue for missing or broken data", () => {
    expect(sanitizeQueue(undefined)).toEqual([]);
    expect(sanitizeQueue("garbage")).toEqual([]);
    expect(sanitizeQueue({ items: [item()] })).toEqual([]);
  });

  it("drops entries that cannot be opened or dated, and repairs the rest", () => {
    const stored = [
      { url: "https://mock.example/kept", title: "  Kept \n title ", kind: "pdf", addedAt: 5_000, read: true },
      { url: "HTTPS://mock.example/defaults", addedAt: 4_000, kind: "podcast", read: "yes", title: 7 },
      { url: "javascript:alert(1)", title: "Script", kind: "page", addedAt: 3_000, read: false },
      { url: "chrome://settings", title: "Browser page", kind: "page", addedAt: 3_000, read: false },
      { url: "https://mock.example/no-date", title: "No date", kind: "page", read: false },
      { url: "https://mock.example/bad-date", title: "Bad date", kind: "page", addedAt: 1e20, read: false },
      { title: "No address", kind: "page", addedAt: 3_000, read: false },
      "garbage",
      null,
    ];
    expect(sanitizeQueue(stored)).toEqual([
      { url: "https://mock.example/kept", title: "Kept title", kind: "pdf", addedAt: 5_000, read: true },
      { url: "https://mock.example/defaults", title: "", kind: "page", addedAt: 4_000, read: false },
    ]);
  });

  it("merges entries for the same page, keeping the latest", () => {
    const stored = [
      item({ url: "https://mock.example/articles/bread#old", addedAt: 1_000, read: true }),
      item({ url: "https://youtu.be/abcDEF12345", kind: "video", addedAt: 2_000 }),
      item({ url: "https://mock.example/articles/bread", addedAt: 3_000 }),
      item({ url: "https://www.youtube.com/watch?v=abcDEF12345", kind: "video", addedAt: 1_500, read: true }),
    ];
    expect(sanitizeQueue(stored)).toEqual([
      item({ url: "https://mock.example/articles/bread", addedAt: 3_000 }),
      item({ url: "https://youtu.be/abcDEF12345", kind: "video", addedAt: 2_000 }),
    ]);
  });

  it("keeps the newest items when there are more than the limit", () => {
    const stored = Array.from({ length: READ_LATER_LIMIT + 20 }, (_, index) =>
      item({ url: `https://mock.example/p/${index}`, addedAt: index + 1 }),
    );
    const queue = sanitizeQueue(stored);
    expect(queue).toHaveLength(READ_LATER_LIMIT);
    expect(queue[0]?.url).toBe(`https://mock.example/p/${READ_LATER_LIMIT + 19}`);
    expect(queue.at(-1)?.url).toBe("https://mock.example/p/20");
  });
});

describe("stored queue", () => {
  type Listener = (changes: Record<string, { newValue?: unknown }>, area: string) => void;
  let stored: Record<string, unknown>;
  let listeners: Listener[];
  let failWrites: boolean;

  beforeEach(() => {
    stored = {};
    listeners = [];
    failWrites = false;
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: async (key: string) => ({ [key]: stored[key] }),
          set: async (values: Record<string, unknown>) => {
            // A real write takes a moment; without that, changes could never overlap.
            await new Promise((done) => setTimeout(done, 1));
            if (failWrites) throw new Error("mock quota exceeded");
            Object.assign(stored, structuredClone(values));
            for (const listener of listeners) {
              listener(Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { newValue }])), "local");
            }
          },
        },
        onChanged: {
          addListener: (listener: Listener) => listeners.push(listener),
          removeListener: (listener: Listener) => (listeners = listeners.filter((other) => other !== listener)),
        },
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("starts empty and repairs what an older or edited store holds", async () => {
    expect(await loadQueue()).toEqual([]);
    stored.readLater = [item(), { url: "javascript:alert(1)", addedAt: 1 }, item({ url: `${item().url}#again`, addedAt: 500 })];
    expect(await loadQueue()).toEqual([item()]);
  });

  it("adds, updates and removes items in storage", async () => {
    vi.spyOn(Date, "now").mockReturnValue(7_000);
    expect(await addToQueue({ url: "https://mock.example/a", title: "Mock A", kind: "page" })).toBe("added");
    expect(await addToQueue({ url: "https://mock.example/a#again", title: "Mock A", kind: "page" })).toBe("exists");
    expect(stored.readLater).toEqual([{ url: "https://mock.example/a", title: "Mock A", kind: "page", addedAt: 7_000, read: false }]);

    await changeQueue((queue) => setRead(queue, "https://mock.example/a", true));
    expect(await loadQueue()).toEqual([{ url: "https://mock.example/a", title: "Mock A", kind: "page", addedAt: 7_000, read: true }]);
    await changeQueue(clearRead);
    expect(stored.readLater).toEqual([]);
  });

  it("applies overlapping changes one after another, losing none", async () => {
    const outcomes = await Promise.all(
      ["a", "b", "c", "d"].map((name) => addToQueue({ url: `https://mock.example/${name}`, title: name, kind: "page" })),
    );
    expect(outcomes).toEqual(["added", "added", "added", "added"]);
    expect((await loadQueue()).map((entry) => entry.title).sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("reports a failed write and keeps working afterwards", async () => {
    failWrites = true;
    await expect(addToQueue({ url: "https://mock.example/a", title: "Mock A", kind: "page" })).rejects.toThrow("mock quota exceeded");
    failWrites = false;
    expect(await addToQueue({ url: "https://mock.example/a", title: "Mock A", kind: "page" })).toBe("added");
  });

  it("tells listeners about changes to the queue only", async () => {
    const seen: ReadLaterItem[][] = [];
    const stop = onQueueChanged((queue) => seen.push(queue));
    await addToQueue({ url: "https://mock.example/a", title: "Mock A", kind: "page" });
    for (const listener of listeners) {
      listener({ readLater: { newValue: [item()] } }, "sync");
      listener({ settings: { newValue: {} } }, "local");
      listener({ readLater: { newValue: undefined } }, "local");
    }
    stop();
    await addToQueue({ url: "https://mock.example/b", title: "Mock B", kind: "page" });
    expect(seen.map((queue) => queue.map((entry) => entry.title))).toEqual([["Mock A"], []]);
  });
});
