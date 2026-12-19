// Draws the Loopwise icon (a paper-colored loop on a teal rounded square) as PNGs with no
// external assets or image libraries: pixels are computed here and encoded with node:zlib.
import { mkdirSync, writeFileSync } from "node:fs";
import { Buffer } from "node:buffer";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

export const ICON_SIZES = [16, 32, 48, 128];

const BACKGROUND = [47, 93, 98]; // --accent
const FOREGROUND = [251, 248, 241]; // --paper
const SUPERSAMPLE = 4;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    rows[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Coverage of one sample point in unit space [0,1]: 0 outside, 1 background, 2 foreground. */
function sample(x, y) {
  const inset = 0.04;
  const radius = 0.22;
  const cx = Math.min(Math.max(x, inset + radius), 1 - inset - radius);
  const cy = Math.min(Math.max(y, inset + radius), 1 - inset - radius);
  if (Math.hypot(x - cx, y - cy) > radius) return 0;

  // A ring with a gap at the upper right, and a dot where the loop "closes".
  const dx = x - 0.5;
  const dy = y - 0.5;
  const distance = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx);
  const inGap = angle > -1.25 && angle < -0.35;
  if (distance > 0.2 && distance < 0.31 && !inGap) return 2;
  if (Math.hypot(x - 0.71, y - 0.27) < 0.075) return 2;
  return 1;
}

function drawIcon(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const samples = SUPERSAMPLE * SUPERSAMPLE;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let background = 0;
      let foreground = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const hit = sample(
            (px + (sx + 0.5) / SUPERSAMPLE) / size,
            (py + (sy + 0.5) / SUPERSAMPLE) / size,
          );
          if (hit === 1) background++;
          if (hit === 2) foreground++;
        }
      }
      const covered = background + foreground;
      const offset = (py * size + px) * 4;
      for (let c = 0; c < 3; c++) {
        pixels[offset + c] = covered
          ? Math.round((BACKGROUND[c] * background + FOREGROUND[c] * foreground) / covered)
          : 0;
      }
      pixels[offset + 3] = Math.round((covered / samples) * 255);
    }
  }
  return encodePng(size, pixels);
}

export function writeIcons(outDir) {
  mkdirSync(outDir, { recursive: true });
  for (const size of ICON_SIZES) {
    writeFileSync(join(outDir, `icon-${size}.png`), drawIcon(size));
  }
}
