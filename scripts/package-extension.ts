#!/usr/bin/env node
// Checks the built extension in dist/ and zips it for the Chrome Web Store: release/denote-web-<version>.zip.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

export interface ZipEntry {
  name: string;
  data: Buffer;
}

interface Manifest {
  version?: unknown;
  icons?: Record<string, string>;
  action?: { default_icon?: Record<string, string> };
  background?: { service_worker?: string };
  options_ui?: { page?: string };
}

const VERSION = /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/;
// Fixed 1980-01-01 timestamp: the same build always gives the same zip.
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const UTF8_FLAG = 0x0800;

export class PackageError extends Error {}

/** Lists files under `root` as forward-slash paths, sorted. */
export function listFiles(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.push(relative(root, path).split(sep).join("/"));
    }
  };
  walk(root);
  return files.sort();
}

/** Problems that would make the store reject the upload or ship something unintended. */
export function checkBuild(manifest: Manifest, packageVersion: string, files: string[]): string[] {
  const problems: string[] = [];
  const version = typeof manifest.version === "string" ? manifest.version : "";
  if (!VERSION.test(version) || version.split(".").some((part) => Number(part) > 65535)) {
    problems.push(`manifest version "${version}" must be 1 to 4 numbers from 0 to 65535, such as 1.2.0`);
  } else if (version !== packageVersion) {
    problems.push(`manifest version ${version} differs from package.json version ${packageVersion}; set both to the same value`);
  }
  const referenced = [
    ...Object.values(manifest.icons ?? {}),
    ...Object.values(manifest.action?.default_icon ?? {}),
    manifest.background?.service_worker,
    manifest.options_ui?.page?.split("#")[0],
  ].filter((path): path is string => Boolean(path));
  const present = new Set(files);
  for (const path of referenced) {
    if (!present.has(path)) problems.push(`manifest refers to ${path}, which is not in the build`);
  }
  for (const file of files) {
    const base = file.split("/").pop() ?? file;
    if (file.endsWith(".map")) problems.push(`${file} is a source map; build without source maps`);
    else if (base.startsWith(".")) problems.push(`${file} is a hidden file and should not ship`);
  }
  return problems;
}

/** Writes a deflated zip archive. Entries keep the given order. */
export function zip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const fileName = Buffer.from(name, "utf8");
    const compressed = deflateRawSync(data, { level: 9 });
    const checksum = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(fileName.length, 26);
    locals.push(local, fileName, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(UTF8_FLAG, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(fileName.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, fileName);

    offset += local.length + fileName.length + compressed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

function readJson<T>(path: string): T {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch (error) {
    throw new PackageError(`Could not read ${path}: ${(error as Error).message}`);
  }
}

export function packageExtension(root: string): { path: string; version: string; files: number; bytes: number } {
  const dist = join(root, "dist");
  if (!existsSync(join(dist, "manifest.json"))) {
    throw new PackageError("dist/manifest.json is missing. Run npm run build first.");
  }
  const manifest = readJson<Manifest>(join(dist, "manifest.json"));
  const { version } = readJson<{ version: string }>(join(root, "package.json"));
  const files = listFiles(dist);
  const problems = checkBuild(manifest, version, files);
  if (problems.length > 0) throw new PackageError(`The build is not ready to publish:\n- ${problems.join("\n- ")}`);

  const archive = zip(files.map((name) => ({ name, data: readFileSync(join(dist, name)) })));
  const outDir = join(root, "release");
  mkdirSync(outDir, { recursive: true });
  const path = join(outDir, `denote-web-${version}.zip`);
  writeFileSync(path, archive);
  return { path, version, files: files.length, bytes: archive.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = packageExtension(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
    console.log(`Packaged ${result.files} files, version ${result.version}: ${result.path} (${(result.bytes / 1024).toFixed(0)} KB)`);
  } catch (error) {
    console.error(error instanceof PackageError ? error.message : error);
    process.exitCode = 1;
  }
}
