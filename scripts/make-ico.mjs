/**
 * Generate a multi-size Windows .ico icon from PNG sources.
 * Modern ICO files embed PNG images (Vista+), so we write the ICO container
 * with PNG image data for each size.
 *
 * Usage: node scripts/make-ico.mjs <output.ico> <png1> [png2 ...]
 */

import fs from "node:fs";
import path from "node:path";

const sizes = [16, 32, 48, 64, 128, 256];
const pngDir = "electron/assets";

const images = sizes.map((size) => {
  const file = path.join(pngDir, `icon-${size}.png`);
  if (!fs.existsSync(file)) {
    throw new Error(`Missing source PNG: ${file}`);
  }
  const data = fs.readFileSync(file);
  return { size, data };
});

// ICO header: reserved (0), type (1 = ICO), count
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type = 1 (ICO)
header.writeUInt16LE(images.length, 4); // count

// Directory entries: 16 bytes each, then image data after all entries
const entrySize = 16;
const offset = 6 + images.length * entrySize;
const entries = Buffer.alloc(images.length * entrySize);
const imageBuffers = [];

let currentOffset = offset;
for (let i = 0; i < images.length; i++) {
  const img = images[i];
  const width = img.size >= 256 ? 0 : img.size; // 0 = 256 in ICO
  const height = img.size >= 256 ? 0 : img.size;

  entries.writeUInt8(width, i * entrySize + 0);
  entries.writeUInt8(height, i * entrySize + 1);
  entries.writeUInt8(0, i * entrySize + 2); // color count (0 = no palette)
  entries.writeUInt8(0, i * entrySize + 3); // reserved
  entries.writeUInt16LE(0, i * entrySize + 4); // color planes (0 for PNG)
  entries.writeUInt16LE(32, i * entrySize + 6); // bit count (0 for PNG, but 32 is safe)
  entries.writeUInt32LE(img.data.length, i * entrySize + 8); // size of image data
  entries.writeUInt32LE(currentOffset, i * entrySize + 12); // offset of image data

  imageBuffers.push(img.data);
  currentOffset += img.data.length;
}

const ico = Buffer.concat([header, entries, ...imageBuffers]);
fs.writeFileSync(path.join(pngDir, "icon.ico"), ico);
console.log(`Created icon.ico with ${images.length} images (sizes: ${sizes.join(", ")})`);
