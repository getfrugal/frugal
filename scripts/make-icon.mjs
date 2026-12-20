// Draws Frugal's icon: three code lines of shrinking length on a green tile,
// meaning "only the lines it needs". Writes assets/icon.png and assets/icon.svg.
// Usage: node scripts/make-icon.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SIZE = 512;
const ACCENT = [0x0f, 0x7b, 0x5a]; // #0F7B5A
const TILE_RADIUS = 112;
// Bars as [x, y, width] in a 512 grid; all are 56 tall with round ends.
const BAR_H = 56;
const BARS = [
  [112, 148, 288],
  [112, 228, 208],
  [112, 308, 128],
];

/** Signed distance to a rounded rectangle (negative inside). */
function roundedRect(px, py, x, y, w, h, r) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const qx = Math.abs(px - cx) - (w / 2 - r);
  const qy = Math.abs(py - cy) - (h / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

const coverage = (d) => Math.min(1, Math.max(0, 0.5 - d));

const rows = [];
for (let y = 0; y < SIZE; y++) {
  const row = Buffer.alloc(1 + SIZE * 4);
  for (let x = 0; x < SIZE; x++) {
    const px = x + 0.5;
    const py = y + 0.5;
    const tile = coverage(roundedRect(px, py, 0, 0, SIZE, SIZE, TILE_RADIUS));
    let bar = 0;
    for (const [bx, by, bw] of BARS) bar = Math.max(bar, coverage(roundedRect(px, py, bx, by, bw, BAR_H, BAR_H / 2)));
    const i = 1 + x * 4;
    for (let c = 0; c < 3; c++) row[i + c] = Math.round(ACCENT[c] * (1 - bar) + 255 * bar);
    row[i + 3] = Math.round(tile * 255);
  }
  rows.push(row);
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body));
  return Buffer.concat([len, body, crc]);
}

const header = Buffer.alloc(13);
header.writeUInt32BE(SIZE, 0);
header.writeUInt32BE(SIZE, 4);
header[8] = 8; // bit depth
header[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", header),
  chunk("IDAT", zlib.deflateSync(Buffer.concat(rows), { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

const hex = `#${ACCENT.map((c) => c.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" role="img" aria-label="Frugal">
  <rect width="${SIZE}" height="${SIZE}" rx="${TILE_RADIUS}" fill="${hex}"/>
${BARS.map(([x, y, w]) => `  <rect x="${x}" y="${y}" width="${w}" height="${BAR_H}" rx="${BAR_H / 2}" fill="#fff"/>`).join("\n")}
</svg>
`;

fs.mkdirSync(path.join(root, "assets"), { recursive: true });
fs.writeFileSync(path.join(root, "assets", "icon.png"), png);
fs.writeFileSync(path.join(root, "assets", "icon.svg"), svg);
console.log(`assets/icon.png (${Math.round(png.length / 1024)} KB) and assets/icon.svg written`);
