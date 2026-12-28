const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// Minimal pure-Node RGBA PNG encoder to generate crisp PWA icons with zero native dependencies.
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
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

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const t = (x + y) / (2 * size);
      // Dark obsidian gradient background
      let r = Math.round(15 * (1 - t) + 8 * t);
      let g = Math.round(23 * (1 - t) + 10 * t);
      let b = Math.round(42 * (1 - t) + 15 * t);

      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy) / (size / 2);

      // Accent gradient (sky-400 to indigo-400)
      const ar = Math.round(56 * (1 - t) + 129 * t);
      const ag = Math.round(189 * (1 - t) + 140 * t);
      const ab = Math.round(248 * (1 - t) + 248 * t);

      const blend = (alpha) => {
        r = Math.round(r * (1 - alpha) + ar * alpha);
        g = Math.round(g * (1 - alpha) + ag * alpha);
        b = Math.round(b * (1 - alpha) + ab * alpha);
      };

      // Outer ring
      if (Math.abs(dist - 0.66) < 0.045) blend(0.32);
      // Middle ring
      if (Math.abs(dist - 0.46) < 0.05) blend(0.68);
      // Center solid disc
      if (dist <= 0.27) blend(1.0);

      // Play triangle cutout inside center disc
      const nx = dx / (size / 2);
      const ny = dy / (size / 2);
      if (nx >= -0.06 && nx <= 0.12) {
        const halfH = (0.12 - nx) * 0.65;
        if (Math.abs(ny) <= halfH) {
          r = 8;
          g = 10;
          b = 15;
        }
      }

      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }

  return encodePng(size, size, rgba);
}

const outDir = path.resolve(__dirname, '..', 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'icon-192.png'), renderIcon(192));
fs.writeFileSync(path.join(outDir, 'icon-512.png'), renderIcon(512));
fs.writeFileSync(path.join(outDir, 'apple-touch-icon.png'), renderIcon(180));
console.log('Generated PWA PNG icons in public/icons/');
