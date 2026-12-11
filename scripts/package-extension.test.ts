import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { checkBuild, packageExtension, PackageError, zip } from "./package-extension.ts";

/** Reads entries back through the central directory, as unzip tools do. */
function unzip(archive: Buffer): Map<string, Buffer> {
  const end = archive.length - 22;
  expect(archive.readUInt32LE(end)).toBe(0x06054b50);
  const count = archive.readUInt16LE(end + 10);
  let cursor = archive.readUInt32LE(end + 16);
  const entries = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    expect(archive.readUInt32LE(cursor)).toBe(0x02014b50);
    const checksum = archive.readUInt32LE(cursor + 16);
    const size = archive.readUInt32LE(cursor + 20);
    const nameLength = archive.readUInt16LE(cursor + 28);
    const offset = archive.readUInt32LE(cursor + 42);
    const name = archive.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    const dataStart = offset + 30 + archive.readUInt16LE(offset + 26);
    const data = inflateRawSync(archive.subarray(dataStart, dataStart + size));
    expect(crc32(data)).toBe(checksum);
    entries.set(name, data);
    cursor += 46 + nameLength;
  }
  return entries;
}

const manifest = {
  version: "1.2.0",
  icons: { "128": "icons/icon-128.png" },
  action: { default_icon: { "16": "icons/icon-16.png" } },
  background: { service_worker: "background.js" },
  options_ui: { page: "sidepanel.html#settings" },
};
const files = ["background.js", "icons/icon-128.png", "icons/icon-16.png", "manifest.json", "sidepanel.html"];

describe("checkBuild", () => {
  it("accepts a complete build", () => {
    expect(checkBuild(manifest, "1.2.0", files)).toEqual([]);
  });

  it.each([
    [{ ...manifest, version: "1.2.0-beta" }, "1.2.0-beta", /must be 1 to 4 numbers/],
    [{ ...manifest, version: "1.70000" }, "1.70000", /must be 1 to 4 numbers/],
    [{ ...manifest, version: "01.2" }, "01.2", /must be 1 to 4 numbers/],
    [manifest, "1.3.0", /differs from package.json version 1.3.0/],
  ])("rejects version %j", (bad, packageVersion, message) => {
    expect(checkBuild(bad, packageVersion, files).join("\n")).toMatch(message);
  });

  it("reports missing referenced files, source maps and hidden files", () => {
    const problems = checkBuild(manifest, "1.2.0", [...files.filter((f) => f !== "background.js"), "assets/app.js.map", "assets/.DS_Store"]);
    expect(problems).toEqual([
      "manifest refers to background.js, which is not in the build",
      "assets/app.js.map is a source map; build without source maps",
      "assets/.DS_Store is a hidden file and should not ship",
    ]);
  });
});

describe("zip", () => {
  it("round-trips entries and is byte-for-byte reproducible", () => {
    const entries = [
      { name: "manifest.json", data: Buffer.from('{"name":"Mock"}') },
      { name: "assets/notes – è.txt", data: Buffer.from("mock ".repeat(500)) },
      { name: "empty.txt", data: Buffer.alloc(0) },
    ];
    const archive = zip(entries);
    const read = unzip(archive);
    expect([...read.keys()]).toEqual(entries.map((e) => e.name));
    for (const entry of entries) expect(read.get(entry.name)?.equals(entry.data)).toBe(true);
    expect(zip(entries).equals(archive)).toBe(true);
  });
});

describe("packageExtension", () => {
  let root: string | undefined;
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  function project(version: string, withDist = true): string {
    root = mkdtempSync(join(tmpdir(), "denote-package-"));
    writeFileSync(join(root, "package.json"), JSON.stringify({ version }));
    if (withDist) {
      for (const file of files) {
        const path = join(root, "dist", file);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, file === "manifest.json" ? JSON.stringify(manifest) : `mock ${file}`);
      }
    }
    return root;
  }

  it("writes release/denote-web-<version>.zip with every built file", () => {
    const result = packageExtension(project("1.2.0"));
    expect(result.path).toBe(join(root!, "release", "denote-web-1.2.0.zip"));
    expect([...unzip(readFileSync(result.path)).keys()]).toEqual(files);
  });

  it("explains a missing build", () => {
    expect(() => packageExtension(project("1.2.0", false))).toThrow(/Run npm run build first/);
  });

  it("refuses a version mismatch", () => {
    expect(() => packageExtension(project("2.0.0"))).toThrow(PackageError);
  });
});
