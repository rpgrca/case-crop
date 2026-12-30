'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { detectCover } = require('../detector.js');

/*
 * Real-image regression fixtures, downscaled to the detector's 840 px working
 * size and palette-quantised to keep the repository small. They reproduce the
 * crops from the original source files without shipping multi-MB photos.
 *   s-l1200.png                   <- s-l1200.jpg
 *   81sbng5Lr+L.png               <- 81sbng5Lr+L.jpg
 *   91HlvESOlOS.png               <- 91HlvESOlOS.jpg
 *   the-wanderer.png              <- the-wanderer-...limitedgamenews.com_.jpg
 *   remothered-broken-porcelain.png <- Remothered-Broken-Porcelain---Nintendo-Switch.jpeg
 *   c94ww2yvpfse1.png             <- c94ww2yvpfse1.jpg (Switch 2 red plastic case)
 */

const FIXTURES = path.join(__dirname, 'fixtures');

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/* Minimal PNG reader for non-interlaced 8-bit RGB or indexed PNGs. */
function decodePng(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) {
    throw new Error('Not a PNG: ' + file);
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
        throw new Error('Unsupported PNG format: ' + file);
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
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 3)) {
    throw new Error('Unsupported PNG color format: ' + file);
  }

  const bpp = colorType === 3 ? 1 : 3;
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
    if (!palette) throw new Error('Indexed PNG without palette: ' + file);
    for (let i = 0; i < width * height; i++) {
      const p = rows[i] * 3;
      const o = i * 4;
      data[o] = palette[p];
      data[o + 1] = palette[p + 1];
      data[o + 2] = palette[p + 2];
      data[o + 3] = 255;
    }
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

function loadFixture(name) {
  const img = decodePng(path.join(FIXTURES, name));
  return { img, res: detectCover(img) };
}

function cropPx(res, width, height) {
  const c = res.crop;
  return {
    x0: Math.round(c.x * width),
    y0: Math.round(c.y * height),
    x1: Math.round((c.x + c.width) * width),
    y1: Math.round((c.y + c.height) * height)
  };
}

function assertBox(actual, expected, tolerance, label) {
  for (const key of ['x0', 'y0', 'x1', 'y1']) {
    assert.ok(
      Math.abs(actual[key] - expected[key]) <= tolerance,
      `${label}: ${key} expected ${expected[key]} ± ${tolerance}, got ${actual[key]} (${JSON.stringify(actual)})`
    );
  }
}

test('real cover s-l1200.jpg: full-bleed artwork is kept whole', () => {
  const { res } = loadFixture('s-l1200.png');
  assert.equal(res.isFull, true);
  assert.deepEqual(res.crop, { x: 0, y: 0, width: 1, height: 1 });
});

test('real cover 81sbng5Lr+L.jpg: full-bleed artwork is kept whole', () => {
  const { res } = loadFixture('81sbng5Lr+L.png');
  assert.equal(res.isFull, true);
  assert.deepEqual(res.crop, { x: 0, y: 0, width: 1, height: 1 });
});

test('real cover the-wanderer…: full-bleed artwork is kept whole', () => {
  const { res } = loadFixture('the-wanderer.png');
  assert.equal(res.isFull, true);
  assert.deepEqual(res.crop, { x: 0, y: 0, width: 1, height: 1 });
});

test('real cover 91HlvESOlOS.jpg: keeps bottom artwork above the plastic border', () => {
  const { img, res } = loadFixture('91HlvESOlOS.png');
  assert.equal(res.isFull, false);
  assertBox(cropPx(res, img.width, img.height), { x0: 4, y0: 22, x1: 494, y1: 818 }, 4, '91HlvESOlOS');
});

test('real cover Remothered-Broken-Porcelain…: keeps full bottom artwork', () => {
  const { img, res } = loadFixture('remothered-broken-porcelain.png');
  assert.equal(res.isFull, false);
  assertBox(cropPx(res, img.width, img.height), { x0: 4, y0: 22, x1: 494, y1: 818 }, 4, 'Remothered');
});

test('real cover c94ww2yvpfse1.jpg: Switch 2 red case crops label without plastic rim', () => {
  const { img, res } = loadFixture('c94ww2yvpfse1.png');
  assert.equal(res.isFull, false);
  assertBox(cropPx(res, img.width, img.height), { x0: 4, y0: 25, x1: 490, y1: 816 }, 4, 'Switch 2 red case');
});
