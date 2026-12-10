#!/usr/bin/env node
// Regenerates public/icons/*.png: the Denote moss mark with a play triangle. No dependencies.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const MOSS = [0x9f, 0xbe, 0x85];
const GRAPHITE = [0x12, 0x13, 0x15];
const SAMPLES = 4;

function crc32(buffer) {
  let crc = ~0;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** Rounded rectangle on the unit square with the brand's alternating corner radii. */
function inMark(x, y) {
  const big = 0.3;
  const small = 0.12;
  const corners = [
    [big, big, big, x < big && y < big],
    [1 - small, small, small, x > 1 - small && y < small],
    [1 - big, 1 - big, big, x > 1 - big && y > 1 - big],
    [small, 1 - small, small, x < small && y > 1 - small],
  ];
  for (const [cx, cy, radius, inCorner] of corners) {
    if (inCorner) return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
  }
  return x >= 0 && x <= 1 && y >= 0 && y <= 1;
}

function inTriangle(x, y) {
  const left = 0.38;
  const right = 0.7;
  if (x < left || x > right) return false;
  const half = 0.2 * (1 - (x - left) / (right - left));
  return Math.abs(y - 0.5) <= half;
}

function render(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    const row = py * (size * 4 + 1);
    for (let px = 0; px < size; px++) {
      let mark = 0;
      let triangle = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const x = (px + (sx + 0.5) / SAMPLES) / size;
          const y = (py + (sy + 0.5) / SAMPLES) / size;
          if (inMark(x, y)) mark++;
          if (inTriangle(x, y)) triangle++;
        }
      }
      const total = SAMPLES * SAMPLES;
      const blend = triangle / total;
      const offset = row + 1 + px * 4;
      for (let channel = 0; channel < 3; channel++) {
        raw[offset + channel] = Math.round(MOSS[channel] * (1 - blend) + GRAPHITE[channel] * blend);
      }
      raw[offset + 3] = Math.round((mark / total) * 255);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const outDir = join(import.meta.dirname, "..", "public", "icons");
mkdirSync(outDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const file = join(outDir, `icon-${size}.png`);
  writeFileSync(file, render(size));
  console.log(`wrote ${file}`);
}
