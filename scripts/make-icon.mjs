// Generates a crisp 256x256 PNG-backed Windows .ico icon for Virtual Phone Farm (zero external deps).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const buildDir = path.join(root, 'build');
fs.mkdirSync(buildDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makePng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = size / 2;
  const cy = size / 2;
  const rOuter = size * 0.44;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      // Rounded square dark charcoal badge
      const dx = Math.max(Math.abs(x - cx) - size * 0.3, 0);
      const dy = Math.max(Math.abs(y - cy) - size * 0.3, 0);
      const dist = Math.hypot(dx, dy);
      if (dist > size * 0.16) {
        raw[px] = 0; raw[px + 1] = 0; raw[px + 2] = 0; raw[px + 3] = 0;
        continue;
      }
      // Base charcoal background (#161b24) with subtle blue border (#3b82f6)
      let r = 22, g = 27, b = 36, a = 255;
      if (dist > size * 0.13) {
        r = 59; g = 130; b = 246;
      } else {
        // Draw 3x2 grid of stylized phone rectangles inside the badge
        const nx = (x - size * 0.2) / (size * 0.6);
        const ny = (y - size * 0.22) / (size * 0.56);
        if (nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1) {
          const col = Math.floor(nx * 3);
          const row = Math.floor(ny * 2);
          const fx = nx * 3 - col;
          const fy = ny * 2 - row;
          if (fx > 0.15 && fx < 0.85 && fy > 0.12 && fy < 0.88) {
            const active = (row === 0 && col === 0) || (row === 1 && col === 1);
            if (fx < 0.23 || fx > 0.77 || fy < 0.19 || fy > 0.81) {
              r = active ? 34 : 59;
              g = active ? 197 : 130;
              b = active ? 94 : 246;
            } else {
              r = active ? 22 : 30;
              g = active ? 64 : 41;
              b = active ? 46 : 59;
            }
          }
        }
      }
      raw[px] = r; raw[px + 1] = g; raw[px + 2] = b; raw[px + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const png256 = makePng(256);
fs.writeFileSync(path.join(buildDir, 'icon.png'), png256);

// Pack PNG inside a standard Windows ICO container (supported since Windows Vista+).
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2); // ICO
header.writeUInt16LE(1, 4); // 1 image
const dir = Buffer.alloc(16);
dir[0] = 0; // 256px
dir[1] = 0; // 256px
dir[2] = 0;
dir[3] = 0;
dir.writeUInt16LE(1, 4);
dir.writeUInt16LE(32, 6);
dir.writeUInt32LE(png256.length, 8);
dir.writeUInt32LE(22, 12); // offset = 6 + 16
fs.writeFileSync(path.join(buildDir, 'icon.ico'), Buffer.concat([header, dir, png256]));
console.log('[icon] generated build/icon.png and build/icon.ico');
