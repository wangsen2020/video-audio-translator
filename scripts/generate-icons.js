const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const radius = size * 0.24;
  const cx = size / 2;
  const cy = size / 2;

  function roundedRectSignedDist(x, y, rx, ry, rw, rh, r) {
    const dx = Math.max(rx + r - x, 0, x - (rx + rw - r));
    const dy = Math.max(ry + r - y, 0, y - (ry + rh - r));
    return Math.sqrt(dx * dx + dy * dy) - r;
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const d = roundedRectSignedDist(x + 0.5, y + 0.5, size * 0.05, size * 0.05, size * 0.9, size * 0.9, radius);
      if (d > 1.0) {
        buf[idx + 3] = 0;
        continue;
      }
      const edgeAlpha = d > 0 ? Math.max(0, 1 - d) : 1;

      const t = (x + y) / (2 * size);
      let r = Math.round(18 + 20 * t);
      let g = Math.round(28 + 60 * t);
      let b = Math.round(54 + 110 * t);
      let a = Math.round(255 * edgeAlpha);

      // Music-lyric waveform bars + caption underline motif
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;

      const inBar1 = nx >= 0.24 && nx <= 0.32 && ny >= 0.34 && ny <= 0.60;
      const inBar2 = nx >= 0.37 && nx <= 0.45 && ny >= 0.24 && ny <= 0.64;
      const inBar3 = nx >= 0.50 && nx <= 0.58 && ny >= 0.30 && ny <= 0.60;
      const inBar4 = nx >= 0.63 && nx <= 0.71 && ny >= 0.38 && ny <= 0.58;
      const inCaptionLine1 = nx >= 0.22 && nx <= 0.78 && ny >= 0.68 && ny <= 0.75;
      const inCaptionLine2 = nx >= 0.30 && nx <= 0.70 && ny >= 0.79 && ny <= 0.85;

      if (inBar1 || inBar2 || inBar3 || inBar4) {
        r = 56;
        g = 229;
        b = 179;
      } else if (inCaptionLine1) {
        r = 255;
        g = 255;
        b = 255;
      } else if (inCaptionLine2) {
        r = 165;
        g = 220;
        b = 255;
      } else {
        // subtle radial highlight
        const distC = Math.hypot(x - cx, y - cy) / (size * 0.6);
        const glow = Math.max(0, 1 - distC) * 28;
        r = Math.min(255, r + Math.round(glow * 0.4));
        g = Math.min(255, g + Math.round(glow * 0.8));
        b = Math.min(255, b + Math.round(glow));
      }

      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = a;
    }
  }
  return encodePng(size, size, buf);
}

const assetsDir = path.join(__dirname, '..', 'assets');
fs.mkdirSync(assetsDir, { recursive: true });
fs.writeFileSync(path.join(assetsDir, 'icon.png'), renderIcon(256));
fs.writeFileSync(path.join(assetsDir, 'tray.png'), renderIcon(32));
console.log('Generated assets/icon.png (256x256) and assets/tray.png (32x32)');
