import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const outDir = path.resolve("src-tauri/icons");
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderKordonPixels(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const pad = Math.max(1, Math.floor(size * 0.06));
  const radius = Math.max(2, Math.floor(size * 0.2));

  const inRoundedRect = (x, y) => {
    const x0 = pad;
    const y0 = pad;
    const x1 = size - 1 - pad;
    const y1 = size - 1 - pad;
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const cx = x < x0 + radius ? x0 + radius : x > x1 - radius ? x1 - radius : x;
    const cy = y < y0 + radius ? y0 + radius : y > y1 - radius ? y1 - radius : y;
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= radius * radius;
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      if (!inRoundedRect(x, y)) {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
        continue;
      }

      const nx = x / size;
      const ny = y / size;

      // Crisp tactical shield + K emblem in emerald & sky
      const border =
        nx < 0.12 || nx > 0.88 || ny < 0.12 || ny > 0.88;
      const kStem = nx >= 0.27 && nx <= 0.39 && ny >= 0.23 && ny <= 0.77;
      const kUpper =
        nx >= 0.38 &&
        nx <= 0.73 &&
        Math.abs(ny - (0.5 - (nx - 0.38) * 0.82)) <= 0.085 &&
        ny >= 0.22;
      const kLower =
        nx >= 0.38 &&
        nx <= 0.73 &&
        Math.abs(ny - (0.5 + (nx - 0.38) * 0.82)) <= 0.085 &&
        ny <= 0.78;

      if (kStem || kUpper || kLower) {
        rgba[idx] = 16;
        rgba[idx + 1] = 185;
        rgba[idx + 2] = 129;
        rgba[idx + 3] = 255;
      } else if (border) {
        rgba[idx] = 36;
        rgba[idx + 1] = 48;
        rgba[idx + 2] = 63;
        rgba[idx + 3] = 255;
      } else {
        rgba[idx] = 13;
        rgba[idx + 1] = 16;
        rgba[idx + 2] = 21;
        rgba[idx + 3] = 255;
      }
    }
  }
  return rgba;
}

function encodePngRgba(size, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function encodeIcoFromPngs(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);

  const dirSize = entries.length * 16;
  let offset = 6 + dirSize;
  const dirs = [];
  const payloads = [];

  for (const { size, png } of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = size >= 256 ? 0 : size;
    dir[1] = size >= 256 ? 0 : size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4);
    dir.writeUInt16LE(32, 6);
    dir.writeUInt32LE(png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirs.push(dir);
    payloads.push(png);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirs, ...payloads]);
}

const p32 = encodePngRgba(32, renderKordonPixels(32));
const p128 = encodePngRgba(128, renderKordonPixels(128));
const p256 = encodePngRgba(256, renderKordonPixels(256));
const p16 = encodePngRgba(16, renderKordonPixels(16));
const p48 = encodePngRgba(48, renderKordonPixels(48));

fs.writeFileSync(path.join(outDir, "32x32.png"), p32);
fs.writeFileSync(path.join(outDir, "128x128.png"), p128);
fs.writeFileSync(path.join(outDir, "128x128@2x.png"), p256);
fs.writeFileSync(path.join(outDir, "icon.png"), p256);
fs.writeFileSync(
  path.join(outDir, "icon.ico"),
  encodeIcoFromPngs([
    { size: 16, png: p16 },
    { size: 32, png: p32 },
    { size: 48, png: p48 },
    { size: 256, png: p256 },
  ])
);

console.log("Generated RGBA PNGs and multi-size icon.ico in src-tauri/icons");
