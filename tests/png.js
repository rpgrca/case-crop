'use strict';

const fs = require('node:fs');
const zlib = require('node:zlib');

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/*
 * Minimal PNG reader for non-interlaced 8-bit RGB, RGBA or indexed PNGs.
 * Accepts a file path or a Buffer and returns RGBA ImageData-like pixels.
 */
function decodePng(source) {
  const buf = Buffer.isBuffer(source) ? source : fs.readFileSync(source);
  const label = Buffer.isBuffer(source) ? '<buffer>' : source;
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) {
    throw new Error('Not a PNG: ' + label);
  }
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  let palette = null;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[10] !== 0 || data[11] !== 0 || data[12] !== 0) {
        throw new Error('Unsupported interlaced PNG: ' + label);
      }
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 3 && colorType !== 6)) {
    throw new Error('Unsupported PNG color format: ' + label);
  }

  const bpp = colorType === 3 ? 1 : colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const rows = Buffer.alloc(stride * height);
  let offset = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[offset++];
    const rowStart = y * stride;
    const prevStart = rowStart - stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[offset++];
      const a = x >= bpp ? rows[rowStart + x - bpp] : 0;
      const b = y > 0 ? rows[prevStart + x] : 0;
      const c = x >= bpp && y > 0 ? rows[prevStart + x - bpp] : 0;
      let out;
      if (filter === 0) out = value;
      else if (filter === 1) out = value + a;
      else if (filter === 2) out = value + b;
      else if (filter === 3) out = value + ((a + b) >> 1);
      else if (filter === 4) out = value + paeth(a, b, c);
      else throw new Error('Unknown PNG filter ' + filter);
      rows[rowStart + x] = out & 255;
    }
  }

  const data = new Uint8ClampedArray(width * height * 4);
  if (colorType === 3) {
    if (!palette) throw new Error('Indexed PNG without palette: ' + label);
    for (let i = 0; i < width * height; i++) {
      const p = rows[i] * 3;
      const o = i * 4;
      data[o] = palette[p];
      data[o + 1] = palette[p + 1];
      data[o + 2] = palette[p + 2];
      data[o + 3] = 255;
    }
  } else if (colorType === 6) {
    data.set(rows);
  } else {
    for (let i = 0; i < width * height; i++) {
      const p = i * 3;
      const o = i * 4;
      data[o] = rows[p];
      data[o + 1] = rows[p + 1];
      data[o + 2] = rows[p + 2];
      data[o + 3] = 255;
    }
  }
  return { data, width, height };
}

module.exports = { decodePng };
