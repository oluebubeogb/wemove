// Generates the PWA PNG icons (teal rounded tile with a white "W").
// Usage: node scripts/gen-icons.mjs
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const BG = [15, 118, 110];
const FG = [255, 255, 255];

// W glyph as 4 strokes in normalised coordinates (0..1).
const STROKES = [
  [[0.22, 0.31], [0.36, 0.71]],
  [[0.36, 0.71], [0.50, 0.45]],
  [[0.50, 0.45], [0.64, 0.71]],
  [[0.64, 0.71], [0.78, 0.31]],
];

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1e-9;
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  return Math.hypot(px - qx, py - qy);
}

function insideRoundedRect(x, y, radius) {
  if (radius <= 0) return true;
  const cx = Math.min(Math.max(x, radius), 1 - radius);
  const cy = Math.min(Math.max(y, radius), 1 - radius);
  return Math.hypot(x - cx, y - cy) <= radius;
}

function renderPng(size, { maskable = false } = {}) {
  const ss = 3; // supersampling per axis
  const radius = maskable ? 0 : 0.2;
  const scale = maskable ? 0.68 : 0.86;
  const stroke = (maskable ? 0.058 : 0.062) * (maskable ? 0.9 : 1);
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      let bgCover = 0;
      let fgCover = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const nx = (x + (sx + 0.5) / ss) / size;
          const ny = (y + (sy + 0.5) / ss) / size;
          if (!insideRoundedRect(nx, ny, radius)) continue;
          bgCover++;
          // Transform glyph coordinates around centre for maskable safe zone.
          const gx = (nx - 0.5) * scale + 0.5;
          const gy = (ny - 0.5) * scale + 0.5;
          let d = Infinity;
          for (const [a, b] of STROKES) d = Math.min(d, distToSegment(gx, gy, a[0], a[1], b[0], b[1]));
          if (d <= stroke) fgCover++;
        }
      }
      const total = ss * ss;
      const bgA = bgCover / total;
      const fgA = fgCover / total;
      const i = rowStart + 1 + x * 4;
      if (bgA === 0) {
        raw[i] = raw[i + 1] = raw[i + 2] = raw[i + 3] = 0;
        continue;
      }
      const t = Math.min(1, fgA / bgA);
      raw[i] = Math.round(BG[0] * (1 - t) + FG[0] * t);
      raw[i + 1] = Math.round(BG[1] * (1 - t) + FG[1] * t);
      raw[i + 2] = Math.round(BG[2] * (1 - t) + FG[2] * t);
      raw[i + 3] = Math.round(bgA * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const outDir = path.join(process.cwd(), "public", "icons");
mkdirSync(outDir, { recursive: true });
const outputs = [
  ["icon-192.png", 192, {}],
  ["icon-512.png", 512, {}],
  ["icon-maskable-512.png", 512, { maskable: true }],
];
for (const [name, size, opts] of outputs) {
  const buf = renderPng(size, opts);
  writeFileSync(path.join(outDir, name), buf);
  console.log(`wrote public/icons/${name} (${buf.length} bytes)`);
}
