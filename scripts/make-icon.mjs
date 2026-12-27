// Builds build/icon.ico from build/icon.svg.
// Each size is a PNG frame inside the ICO container (supported since Windows Vista).

import { readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const SIZES = [16, 24, 32, 48, 64, 128, 256];
const svg = readFileSync('build/icon.svg');

const frames = [];
for (const size of SIZES) {
  const png = await sharp(svg, { density: 384 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toBuffer();
  frames.push({ size, png });
}

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(frames.length, 4);

const entries = Buffer.alloc(16 * frames.length);
let offset = header.length + entries.length;

frames.forEach(({ size, png }, i) => {
  const at = i * 16;
  entries.writeUInt8(size >= 256 ? 0 : size, at); // width (0 means 256)
  entries.writeUInt8(size >= 256 ? 0 : size, at + 1); // height (0 means 256)
  entries.writeUInt8(0, at + 2); // palette colours
  entries.writeUInt8(0, at + 3); // reserved
  entries.writeUInt16LE(1, at + 4); // colour planes
  entries.writeUInt16LE(32, at + 6); // bits per pixel
  entries.writeUInt32LE(png.length, at + 8);
  entries.writeUInt32LE(offset, at + 12);
  offset += png.length;
});

const ico = Buffer.concat([header, entries, ...frames.map((f) => f.png)]);
writeFileSync('build/icon.ico', ico);
console.log(`build/icon.ico written (${ico.length} bytes, sizes: ${SIZES.join(', ')})`);
