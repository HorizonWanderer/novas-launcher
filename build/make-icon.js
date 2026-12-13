// Generates build/icon.png (256x256 pixel-art pine + cheese moon) with no dependencies.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const art = [
  '................',
  '..........GGG...',
  '.....l...GGgGG..',
  '....lLl..GgGgG..',
  '....LLL...GGG...',
  '...lLLLl........',
  '...LLDLL........',
  '..lLLLLLl.......',
  '..LLDLLDL.......',
  '.lLLLLLLLl......',
  '.LLDLLLDLL......',
  'lLLLLLLLLLl.....',
  'LLLLDLLLDLLL....',
  '.....TT.........',
  '.....TT.........',
  '................',
];
const C = {
  '.': [0, 0, 0, 0],
  l: [166, 226, 46, 255], L: [63, 166, 90, 255], D: [31, 107, 58, 255],
  T: [120, 72, 40, 255], G: [244, 197, 66, 255], g: [196, 140, 30, 255],
};

const S = 256, scale = 14, off = Math.floor((S - 16 * scale) / 2);
const px = Buffer.alloc(S * S * 4);
// rounded dark-forest tile background with a vertical gradient
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
  const r = 48, cx = Math.min(Math.max(x, r), S - r), cy = Math.min(Math.max(y, r), S - r);
  const inside = (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  const i = (y * S + x) * 4;
  if (!inside) continue;
  const t = y / S;
  px[i] = 8 + 14 * t; px[i + 1] = 30 + 40 * t; px[i + 2] = 18 + 20 * t; px[i + 3] = 255;
}
for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
  const c = C[art[y][x]];
  if (!c[3]) continue;
  for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
    const i = ((off + y * scale + dy) * S + off + x * scale + dx) * 4;
    px.set(c, i);
  }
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
