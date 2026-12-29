'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { detectCover, defaults } = require('../detector.js');

/* --------------------------------------------------------------------------
 * Synthetic image helpers — no dependencies, no binary fixtures.
 * ------------------------------------------------------------------------ */

function prng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeImage(width, height, fill) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = c[0];
      data[i + 1] = c[1];
      data[i + 2] = c[2];
      data[i + 3] = c.length > 3 ? c[3] : 255;
    }
  }
  return { data, width, height };
}

function clampByte(v) {
  return Math.max(0, Math.min(255, v));
}

/* A busy, colourful "cover artwork" pixel. */
function artPixel(x, y, w, h, seed) {
  const rnd = prng(seed + (((x * 73856093) ^ (y * 19349663)) >>> 0));
  const hue = ((x / w) * 0.9 + (y / h) * 0.5) * Math.PI * 2;
  const bright = 0.72 + 0.28 * Math.abs(Math.sin(x * 0.07 + y * 0.05));
  return [
    clampByte((128 + 110 * Math.sin(hue) + 20 * (rnd() - 0.5)) * bright + 20 * Math.sin(y * 0.3)),
    clampByte((128 + 110 * Math.sin(hue + 2.1) + 20 * (rnd() - 0.5)) * bright + 20 * Math.cos(x * 0.2)),
    clampByte((128 + 110 * Math.sin(hue + 4.2) + 20 * (rnd() - 0.5)) * bright)
  ];
}

function cropPx(result, width, height) {
  const c = result.crop;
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

/* --------------------------------------------------------------------------
 * Scenes
 * ------------------------------------------------------------------------ */

function flatCover(width = 800, height = 1280) {
  return makeImage(width, height, (x, y) => artPixel(x, y, width, height, 1));
}

function whitePackshot() {
  const w = 1000, h = 1000;
  const art = { x0: 250, y0: 100, x1: 750, y1: 900 };
  const shell = { x0: 218, y0: 68, x1: 782, y1: 932 };
  const rnd = prng(7);
  return makeImage(w, h, (x, y) => {
    const noise = (rnd() - 0.5) * 4;
    if (x >= art.x0 && x < art.x1 && y >= art.y0 && y < art.y1) {
      const c = artPixel(x, y, 500, 800, 3);
      return [clampByte(c[0] + noise), clampByte(c[1] + noise), clampByte(c[2] + noise)];
    }
    if (x >= shell.x0 && x < shell.x1 && y >= shell.y0 && y < shell.y1) {
      const edge = Math.min(x - shell.x0, shell.x1 - 1 - x, y - shell.y0, shell.y1 - 1 - y);
      let g = 210;
      if (edge < 3) g = 150;
      else if ((x - shell.x0) % 37 < 2) g = 245;
      else if ((y - shell.y0) % 53 < 2) g = 238;
      g = clampByte(g + 12 * Math.sin((x - shell.x0) * 0.08) + noise);
      return [g, g + 2, g + 5];
    }
    // soft shadow under the case
    const dx = Math.max(shell.x0 - x, x - (shell.x1 - 1), 0);
    const dy = Math.max(shell.y0 - y, y - (shell.y1 - 1), 0);
    const v = clampByte(255 - Math.max(0, 18 - Math.hypot(dx, dy) * 0.6));
    return [v, v, v];
  });
}

function darkLabel() {
  const w = 800, h = 1200;
  const art = { x0: 90, y0: 80, x1: 710, y1: 1072 };
  const rnd = prng(99);
  return makeImage(w, h, (x, y) => {
    if (x >= art.x0 && x < art.x1 && y >= art.y0 && y < art.y1) {
      const dx = Math.min(x - art.x0, art.x1 - 1 - x);
      const dy = Math.min(y - art.y0, art.y1 - 1 - y);
      if (dx + dy < 18) return [5, 5, 5]; // rounded label corners
      return artPixel(x, y, 620, 992, 11);
    }
    const n = rnd();
    const v = clampByte(n < 0.12 ? 90 + n * 250 : 8 + n * 35);
    return [v, v, v];
  });
}

function tightPlasticCase() {
  const w = 800, h = 1200;
  const art = { x0: 70, y0: 70, x1: 730, y1: 1126 };
  const shell = { x0: 42, y0: 42, x1: 758, y1: 1154 };
  const rnd = prng(13);
  return makeImage(w, h, (x, y) => {
    if (x >= art.x0 && x < art.x1 && y >= art.y0 && y < art.y1) {
      return artPixel(x, y, 660, 1056, 21);
    }
    if (x >= shell.x0 && x < shell.x1 && y >= shell.y0 && y < shell.y1) {
      const dx = Math.min(x - shell.x0, shell.x1 - 1 - x);
      const dy = Math.min(y - shell.y0, shell.y1 - 1 - y);
      const edge = Math.min(dx, dy);
      let g = 122 + 18 * Math.sin((x - shell.x0) * 0.11) + 8 * Math.sin(y * 0.05) + (rnd() - 0.5) * 5;
      if (edge < 3) g = 70;
      else if (edge < 6) g = 190;
      else if (dx < 9 && (y + (x - shell.x0)) % 47 < 3) g = 220;
      if ((x + y * 2) % 197 < 2) g = 185;
      g = clampByte(g);
      return [g, g + 3, g + 2];
    }
    const v = 10 + (rnd() - 0.5) * 8;
    return [v, v, v];
  });
}

function largePackshot() {
  const w = 1600, h = 2000;
  const art = { x0: 300, y0: 200, x1: 1300, y1: 1800 };
  const shell = { x0: 250, y0: 150, x1: 1350, y1: 1850 };
  return makeImage(w, h, (x, y) => {
    if (x >= art.x0 && x < art.x1 && y >= art.y0 && y < art.y1) {
      return artPixel(x, y, 1000, 1600, 31);
    }
    if (x >= shell.x0 && x < shell.x1 && y >= shell.y0 && y < shell.y1) {
      const d = Math.min(x - shell.x0, shell.x1 - 1 - x, y - shell.y0, shell.y1 - 1 - y);
      const g = d < 4 ? 140 : 215 + 10 * Math.sin(x * 0.05);
      return [g, g + 1, g + 4];
    }
    return [252, 252, 252];
  });
}

/* --------------------------------------------------------------------------
 * Tests
 * ------------------------------------------------------------------------ */

test('flat full-bleed artwork is kept as the full image', () => {
  const img = flatCover();
  const res = detectCover(img);
  assert.equal(res.isFull, true);
  assert.deepEqual(res.crop, { x: 0, y: 0, width: 1, height: 1 });
});

test('white studio packshot: trims plastic shell and white backdrop', () => {
  const img = whitePackshot();
  const res = detectCover(img);
  assert.equal(res.isFull, false);
  assertBox(cropPx(res, img.width, img.height), { x0: 250, y0: 100, x1: 750, y1: 900 }, 6, 'white packshot');
});

test('saturated label on dark speckled backdrop', () => {
  const img = darkLabel();
  const res = detectCover(img);
  assert.equal(res.isFull, false);
  assertBox(cropPx(res, img.width, img.height), { x0: 90, y0: 80, x1: 710, y1: 1072 }, 6, 'dark label');
});

test('tight physical case photo: excludes glossy plastic frame', () => {
  const img = tightPlasticCase();
  const res = detectCover(img);
  assert.equal(res.isFull, false);
  assertBox(cropPx(res, img.width, img.height), { x0: 70, y0: 70, x1: 730, y1: 1126 }, 6, 'tight plastic case');
});

test('large images are resampled internally without changing the crop', () => {
  const img = largePackshot();
  const res = detectCover(img);
  assert.ok(Math.max(img.width, img.height) > defaults.maxDim);
  assert.ok(res.work.width <= defaults.maxDim && res.work.height <= defaults.maxDim);
  assert.equal(res.isFull, false);
  assertBox(cropPx(res, img.width, img.height), { x0: 300, y0: 200, x1: 1300, y1: 1800 }, 22, 'large packshot');
});

test('options can override the target aspect ratio and thresholds', () => {
  const img = whitePackshot();
  const tuned = detectCover(img, { targetRatio: 0.625, evidenceWeight: 0.25 });
  const box = cropPx(tuned, img.width, img.height);
  assert.ok(box.x1 - box.x0 > 400 && box.y1 - box.y0 > 700);
  // Public defaults must not have been mutated by the call.
  assert.equal(defaults.targetRatio, 0.625);
  assert.equal(defaults.evidenceWeight, 0.25);
});

test('detectCover rejects malformed input', () => {
  assert.throws(() => detectCover(null), /ImageData-like/);
  assert.throws(() => detectCover({ data: new Uint8ClampedArray(4), width: 10, height: 10 }), /smaller than/);
});
