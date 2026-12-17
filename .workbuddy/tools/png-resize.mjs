// 纯 Node 的 PNG 缩放工具：解码 → 面积平均降采样 → 重新编码（无第三方依赖）
import fs from 'node:fs';
import zlib from 'node:zlib';

/* ---------------- CRC32 ---------------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/* ---------------- 解码 ---------------- */
function decodePng(buffer) {
  let off = 8;
  let ihdr = null;
  const idat = [];
  while (off < buffer.length) {
    const len = buffer.readUInt32BE(off);
    const type = buffer.toString('ascii', off + 4, off + 8);
    const data = buffer.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') ihdr = data;
    else if (type === 'IDAT') idat.push(data);
    off += 12 + len;
  }
  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  const bitDepth = ihdr[8];
  const colorType = ihdr[9];
  const interlace = ihdr[12];
  if (bitDepth !== 8) throw new Error(`仅支持 8 位深，当前 ${bitDepth}`);
  if (colorType !== 6 && colorType !== 2) throw new Error(`仅支持 RGB/RGBA，当前 colorType=${colorType}`);
  if (interlace !== 0) throw new Error('不支持隔行扫描');

  const channels = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(width * height * 4);
  const prev = Buffer.alloc(stride);
  let cur = Buffer.alloc(stride);

  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    raw.copy(cur, 0, rowStart + 1, rowStart + 1 + stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? cur[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      const x = cur[i];
      let val;
      switch (filter) {
        case 0: val = x; break;
        case 1: val = x + a; break;
        case 2: val = x + b; break;
        case 3: val = x + ((a + b) >> 1); break;
        case 4: val = x + paeth(a, b, c); break;
        default: throw new Error(`未知 filter ${filter}`);
      }
      cur[i] = val & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const s = x * channels;
      const d = (y * width + x) * 4;
      out[d] = cur[s];
      out[d + 1] = cur[s + 1];
      out[d + 2] = cur[s + 2];
      out[d + 3] = channels === 4 ? cur[s + 3] : 255;
    }
    cur.copy(prev);
  }
  return { width, height, data: out };
}

/* ---------------- 面积平均降采样 ---------------- */
function resize(src, dstW, dstH) {
  const { width: sw, height: sh, data } = src;
  const out = Buffer.alloc(dstW * dstH * 4);
  const scaleX = sw / dstW;
  const scaleY = sh / dstH;

  for (let dy = 0; dy < dstH; dy++) {
    const y0 = dy * scaleY;
    const y1 = (dy + 1) * scaleY;
    const iy0 = Math.floor(y0), iy1 = Math.min(sh, Math.ceil(y1));
    for (let dx = 0; dx < dstW; dx++) {
      const x0 = dx * scaleX;
      const x1 = (dx + 1) * scaleX;
      const ix0 = Math.floor(x0), ix1 = Math.min(sw, Math.ceil(x1));
      let r = 0, g = 0, b = 0, a = 0, wsum = 0;
      for (let sy = iy0; sy < iy1; sy++) {
        const wy = Math.min(sy + 1, y1) - Math.max(sy, y0);
        if (wy <= 0) continue;
        for (let sx = ix0; sx < ix1; sx++) {
          const wx = Math.min(sx + 1, x1) - Math.max(sx, x0);
          if (wx <= 0) continue;
          const w = wx * wy;
          const s = (sy * sw + sx) * 4;
          const alpha = data[s + 3] / 255;
          // 颜色按 alpha 预乘加权，避免透明边缘发黑
          r += data[s] * alpha * w;
          g += data[s + 1] * alpha * w;
          b += data[s + 2] * alpha * w;
          a += data[s + 3] * w;
          wsum += w;
        }
      }
      const d = (dy * dstW + dx) * 4;
      const aSum = a / wsum;
      const aScale = aSum > 0 ? 255 / aSum * (1 / wsum) : 0;
      out[d] = Math.min(255, Math.round(r * aScale || 0));
      out[d + 1] = Math.min(255, Math.round(g * aScale || 0));
      out[d + 2] = Math.min(255, Math.round(b * aScale || 0));
      out[d + 3] = Math.min(255, Math.round(aSum));
    }
  }
  return { width: dstW, height: dstH, data: out };
}

/* ---------------- 编码 ---------------- */
function encodePng(img) {
  const { width, height, data } = img;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter none
    data.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });

  const chunk = (type, payload) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(payload.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), payload]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const srgbb = Buffer.from([0]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('sRGB', srgbb),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------------- 画布：把长条校徽居中放进正方形 ---------------- */
function padSquare(src, size, pad = 0.06, bg = null) {
  const out = Buffer.alloc(size * size * 4); // 默认全透明
  if (bg) {
    for (let i = 0; i < size * size; i++) {
      out[i * 4] = bg[0];
      out[i * 4 + 1] = bg[1];
      out[i * 4 + 2] = bg[2];
      out[i * 4 + 3] = 255;
    }
  }
  const inner = Math.round(size * (1 - pad * 2));
  const scale = Math.min(inner / src.width, inner / src.height);
  const w = Math.max(1, Math.round(src.width * scale));
  const h = Math.max(1, Math.round(src.height * scale));
  const scaled = resize(src, w, h);
  const ox = Math.round((size - w) / 2);
  const oy = Math.round((size - h) / 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      const d = ((oy + y) * size + (ox + x)) * 4;
      if (bg) {
        // 与白底做 over 混合，边缘不留透明
        const a = scaled.data[s + 3] / 255;
        out[d] = Math.round(scaled.data[s] * a + out[d] * (1 - a));
        out[d + 1] = Math.round(scaled.data[s + 1] * a + out[d + 1] * (1 - a));
        out[d + 2] = Math.round(scaled.data[s + 2] * a + out[d + 2] * (1 - a));
        out[d + 3] = 255;
      } else {
        out[d] = scaled.data[s];
        out[d + 1] = scaled.data[s + 1];
        out[d + 2] = scaled.data[s + 2];
        out[d + 3] = scaled.data[s + 3];
      }
    }
  }
  return { width: size, height: size, data: out };
}

/* ---------------- 主流程 ---------------- */
const [srcPath, outDir] = process.argv.slice(2);
const src = decodePng(fs.readFileSync(srcPath));
console.log(`源图 ${src.width}x${src.height}`);

// 页头用：高度 128（页头显示 32px，2 倍屏清晰）
const h128 = resize(src, Math.round((src.width * 128) / src.height), 128);
fs.writeFileSync(`${outDir}/logo.png`, encodePng(h128));
console.log(`logo.png      ${h128.width}x${h128.height}  ${(fs.statSync(`${outDir}/logo.png`).size / 1024).toFixed(1)}KB`);

// favicon：64 正方形，居中留白
const favicon = padSquare(src, 64, 0.04);
fs.writeFileSync(`${outDir}/favicon.png`, encodePng(favicon));
console.log(`favicon.png   64x64  ${(fs.statSync(`${outDir}/favicon.png`).size / 1024).toFixed(1)}KB`);

// 备用大图：高度 256（登录页 / 报告插图可用）
const h256 = resize(src, Math.round((src.width * 256) / src.height), 256);
fs.writeFileSync(`${outDir}/logo-lg.png`, encodePng(h256));
console.log(`logo-lg.png   ${h256.width}x${h256.height}  ${(fs.statSync(`${outDir}/logo-lg.png`).size / 1024).toFixed(1)}KB`);

// iOS 主屏图标：180 正方形，白底（iOS 会加圆角，透明会被填黑）
const apple = padSquare(src, 180, 0.08, [255, 255, 255]);
fs.writeFileSync(`${outDir}/apple-touch-icon.png`, encodePng(apple));
console.log(`apple-touch-icon.png 180x180  ${(fs.statSync(`${outDir}/apple-touch-icon.png`).size / 1024).toFixed(1)}KB`);
