// Generates Aquila PNG icons with Node built-ins only (zlib). Usage: node icons.mjs <publicDir>
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2];
const BG = [0x14, 0x16, 0x1c], OR = [0xff, 0x8a, 0x3d], OR2 = [0xff, 0xb3, 0x6b];
// Shapes in a 512 box (same as icon.svg)
const peak = [[256, 92], [440, 404], [72, 404]];
const notch = [[256, 262], [326, 404], [186, 404]];
const legA = [[256, 92], [72, 404], [186, 404]], legB = [[256, 92], [186, 404], [256, 262]]; // lighter left leg

const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
function png(size, px) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const inTri = (x, y, [a, b, c]) => {
  const s = (p, q) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
  const d1 = s(a, b), d2 = s(b, c), d3 = s(c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};
const inRR = (x, y, r) => { // rounded rect 0..512
  const cx = Math.min(Math.max(x, r), 512 - r), cy = Math.min(Math.max(y, r), 512 - r);
  return x >= 0 && y >= 0 && x <= 512 && y <= 512 && (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
function render(size, { radius, scale }) {
  const px = Buffer.alloc(size * size * 4), SS = 4;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const X = ((x + (sx + 0.5) / SS) / size) * 512, Y = ((y + (sy + 0.5) / SS) / size) * 512;
      if (!inRR(X, Y, radius)) continue;
      const lx = (X - 256) / scale + 256, ly = (Y - 256) / scale + 256; // logo space
      let c = BG;
      if (inTri(lx, ly, peak) && !inTri(lx, ly, notch)) c = (inTri(lx, ly, legA) || inTri(lx, ly, legB)) ? OR2 : OR;
      r += c[0]; g += c[1]; b += c[2]; a += 255;
    }
    const n = SS * SS, i = (y * size + x) * 4;
    if (a) { px[i] = r / (a / 255); px[i + 1] = g / (a / 255); px[i + 2] = b / (a / 255); }
    px[i + 3] = Math.round(a / n);
  }
  return png(size, px);
}
const jobs = [
  ['pwa-192x192.png', 192, { radius: 96, scale: 1 }],
  ['pwa-512x512.png', 512, { radius: 96, scale: 1 }],
  ['maskable-512x512.png', 512, { radius: 0, scale: 0.72 }],
  ['apple-touch-icon.png', 180, { radius: 0, scale: 0.8 }],
  ['favicon-32x32.png', 32, { radius: 96, scale: 1 }],
];
for (const [name, size, opt] of jobs) { writeFileSync(join(out, name), render(size, opt)); console.log('wrote', name); }
