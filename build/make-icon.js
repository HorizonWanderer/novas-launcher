// Generates build/icon.png (512x512): a flat pine on a dark tile, anti-aliased, no dependencies.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const S = 512;
const TILE = [19, 35, 26], PINE = [166, 226, 46], TRUNK = [166, 226, 46];
// Three stacked triangles + trunk, in a 0..1 unit square.
const SHAPES = [
  [[0.50, 0.17], [0.69, 0.42], [0.31, 0.42]],
  [[0.50, 0.30], [0.75, 0.62], [0.25, 0.62]],
  [[0.50, 0.44], [0.81, 0.80], [0.19, 0.80]],
  [[0.46, 0.80], [0.54, 0.80], [0.54, 0.88], [0.46, 0.88]],
];
function inPoly(x, y, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if ((p[i][1] > y) !== (p[j][1] > y) && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  }
  return c;
}
function inTile(x, y) { // rounded square
  const r = 0.2, cx = Math.min(Math.max(x, r), 1 - r), cy = Math.min(Math.max(y, r), 1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
const px = Buffer.alloc(S * S * 4);
const N = 3; // 3x3 supersampling
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
  let tile = 0, pine = 0;
  for (let sy = 0; sy < N; sy++) for (let sx = 0; sx < N; sx++) {
    const u = (x + (sx + 0.5) / N) / S, v = (y + (sy + 0.5) / N) / S;
    if (inTile(u, v)) { tile++; if (SHAPES.some(p => inPoly(u, v, p))) pine++; }
  }
  const total = N * N, i = (y * S + x) * 4;
  const a = tile / total, k = tile ? pine / tile : 0;
  for (let c = 0; c < 3; c++) px[i + c] = Math.round(TILE[c] * (1 - k) + PINE[c] * k);
  px[i + 3] = Math.round(a * 255);
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const raw = Buffer.alloc((S * 4 + 1) * S);
for (let y = 0; y < S; y++) px.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4);
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
]);
fs.writeFileSync(path.join(__dirname, 'icon.png'), png);
console.log('icon.png written');
