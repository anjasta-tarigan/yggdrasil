/**
 * Generate a minimal macOS .icns icon from a large PNG source.
 * Uses `icnp` (composite PNG) chunks — modern macOS accepts PNG data
 * directly and scales as needed.
 *
 * Usage: node scripts/make-icns.mjs <source.png>
 */

import fs from "node:fs";
import path from "node:path";

const source = process.argv[2] || "electron/assets/icon-256.png";
if (!fs.existsSync(source)) {
  throw new Error(`Missing source PNG: ${source}`);
}
const pngData = fs.readFileSync(source);

// Build chunks: type (4 bytes) + size (4 bytes, BE, incl. header) + data
function chunk(type, data) {
  const header = Buffer.alloc(8);
  header.write(type, 0, "ascii");
  header.writeUInt32BE(8 + data.length, 4);
  return Buffer.concat([header, data]);
}

const chunks = [chunk("icnp", pngData)];

// icns header: magic "icns" + total size (BE)
const body = Buffer.concat(chunks);
const header = Buffer.alloc(8);
header.write("icns", 0, "ascii");
header.writeUInt32BE(8 + body.length, 4);

const icns = Buffer.concat([header, body]);
fs.writeFileSync(path.join("electron/assets", "icon.icns"), icns);
console.log(`Created icon.icns (${icns.length} bytes)`);
