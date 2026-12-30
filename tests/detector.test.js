'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { detectCover, defaults } = require('../detector.js');
const { get: getProfile } = require('../profiles.js');

const switchOptions = getProfile('switch').detector;
function detectSwitch(img, options) {
  return detectCover(img, Object.assign({}, switchOptions, options || {}));
}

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

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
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

/* Dark cover with large near-black top/bottom bands and a vivid centre. */
function darkCover() {
  const w = 520, h = 860;
  const art = { x0: 18, y0: 30, x1: 498, y1: 810 }; // 480 x 780
  const shell = { x0: 8, y0: 8, x1: 512, y1: 852 };
  const aw = art.x1 - art.x0, ah = art.y1 - art.y0;
  return makeImage(w, h, (x, y) => {
    if (x >= art.x0 && x < art.x1 && y >= art.y0 && y < art.y1) {
      const u = (x - art.x0) / aw, v = (y - art.y0) / ah;
      const grain = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      const n = grain - Math.floor(grain);
      // red platform-style corner block
      if (u < 0.18 && v < 0.21) {
        if (u > 0.055 && u < 0.12 && v > 0.07 && v < 0.16) return [250, 248, 244];
        return [clampByte(226 + n * 8), 8, clampByte(20 + n * 8)];
      }
      // organic fiery glow fading into the near-black artwork at top/bottom
      const glow = Math.max(0, Math.min(1, (1 - Math.hypot((u - 0.5) / 0.58, (v - 0.54) / 0.5)) * 1.9));
      const flick = 0.78 + 0.22 * Math.sin(x * 0.21 + y * 0.13);
      const c = artPixel(x, y, aw, ah, 41);
      let r = 5 + glow * (215 * flick + c[0] * 0.25);
      let g = 4 + glow * (105 * flick + c[1] * 0.15) + 14 * glow * glow;
      let b = 4 + glow * (25 + c[2] * 0.1);
      // faint crest in the dark top area
      const crest = Math.exp(-(Math.pow((u - 0.66) / 0.15, 2) + Math.pow((v - 0.1) / 0.045, 2)));
      r += 24 * crest; g += 6 * crest; b += 4 * crest;
      // small capsule-style caption and label marks in the dark lower margin
      if (v > 0.88 && u > 0.06 && u < 0.27 && Math.floor(v * 100) % 4 === 0 && Math.floor(u * 60) % 3 === 0) { r = 150; g = 146; b = 138; }
      if (v > 0.82 && u > 0.72 && u < 0.92 && v < 0.885) { r = 180; g = 146; b = 42; }
      return [clampByte(r), clampByte(g), clampByte(b)];
    }
    if (x >= shell.x0 && x < shell.x1 && y >= shell.y0 && y < shell.y1) {
      const e = Math.min(x - shell.x0, shell.x1 - 1 - x, y - shell.y0, shell.y1 - 1 - y);
      const g = e < 3 ? 150 : 205 + 10 * Math.sin((x - shell.x0) * 0.09);
      return [g, g + 1, g + 4];
    }
    return [250, 250, 250];
  });
}

/* Pastel cover whose top quarter is pale/white artwork like a light backdrop,
 * sitting just inside a neutral grey plastic rim. */
function paleCover() {
  const w = 520, h = 840;
  const art = { x0: 20, y0: 34, x1: 500, y1: 816 }; // 480 x 782
  const shell = { x0: 10, y0: 14, x1: 510, y1: 838 };
  const aw = art.x1 - art.x0, ah = art.y1 - art.y0;
  return makeImage(w, h, (x, y) => {
    if (x >= art.x0 && x < art.x1 && y >= art.y0 && y < art.y1) {
      const u = (x - art.x0) / aw, v = (y - art.y0) / ah;
      // red platform-style corner block
      if (u < 0.19 && v < 0.2) {
        if (u > 0.055 && u < 0.13 && v > 0.06 && v < 0.15) return [250, 248, 244];
        return [clampByte(226 + 6 * Math.sin(y * 0.2)), 8, 22];
      }
      // pale ribbon / hair at the top, blending organically into pastel tones
      const strand = 0.5 + 0.5 * Math.sin(u * 26 + v * 18 + Math.sin(v * 9 + u * 6) * 2.2);
      const paleR = 234 + 13 * strand, paleG = 228 + 11 * strand, paleB = 230 + 11 * strand;
      const topness = clamp01((0.42 - v) / 0.28); // 1 at top, 0 lower down; smooth
      const soft = topness * topness * (3 - 2 * topness);
      // lower pastel illustration and eye highlight
      const c = artPixel(x, y, aw, ah, 57);
      let r = c[0] * 0.5 + 128, g = c[1] * 0.5 + 112, b = c[2] * 0.5 + 118;
      const eye = Math.exp(-(Math.pow((u - 0.62) / 0.13, 2) + Math.pow((v - 0.5) / 0.09, 2)));
      if (eye > 0.3) {
        const wgt = clamp01((eye - 0.3) / 0.35);
        r = r * (1 - wgt) + 46 * wgt;
        g = g * (1 - wgt) + 172 * wgt;
        b = b * (1 - wgt) + 168 * wgt;
      }
      return [
        clampByte(r + (paleR - r) * soft),
        clampByte(g + (paleG - g) * soft),
        clampByte(b + (paleB - b) * soft)
      ];
    }
    if (x >= shell.x0 && x < shell.x1 && y >= shell.y0 && y < shell.y1) {
      const e = Math.min(x - shell.x0, shell.x1 - 1 - x, y - shell.y0, shell.y1 - 1 - y);
      const g = e < 3 ? 150 : 212 + 9 * Math.sin((y - shell.y0) * 0.07);
      return [g, g + 1, g + 3];
    }
    return [252, 252, 252];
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

/* Colourful physical case on a saturated wood-grain tabletop. The table fills
 * all four image borders with a single coherent hue and luma grain, so naive
 * saturation scoring treats the whole table as artwork. */
function woodTableCase() {
  const w = 600, h = 840;
  const art = { x0: 110, y0: 100, x1: 510, y1: 740 };
  const shell = { x0: 90, y0: 80, x1: 530, y1: 760 };
  const rnd = prng(777);
  return makeImage(w, h, (x, y) => {
    if (x >= art.x0 && x < art.x1 && y >= art.y0 && y < art.y1) {
      return artPixel(x, y, 400, 640, 101);
    }
    if (x >= shell.x0 && x < shell.x1 && y >= shell.y0 && y < shell.y1) {
      const dx = Math.min(x - shell.x0, shell.x1 - 1 - x);
      const dy = Math.min(y - shell.y0, shell.y1 - 1 - y);
      const edge = Math.min(dx, dy);
      let g = 150 + 14 * Math.sin((x - shell.x0) * 0.12) + 8 * Math.sin(y * 0.06) + (rnd() - 0.5) * 5;
      if (edge < 3) g = 65;
      else if (edge < 8) g = 205;
      else if (dx < 15 && (y + (x - shell.x0)) % 53 < 4) g = 225;
      g = clampByte(g);
      return [g, g + 2, g + 4];
    }
    const wave = Math.sin(y * 0.014) * 1.6;
    const grain = Math.sin(x * 0.21 + wave) * 0.12 +
                  Math.sin(x * 0.47 + y * 0.006 + wave * 0.7) * 0.06 +
                  Math.sin(x * 0.09 + 1.2) * 0.05;
    const v = 0.78 + grain + (rnd() - 0.5) * 0.02;
    return [clampByte(232 * v + 8), clampByte(150 * v + 4), clampByte(85 * v + 2)];
  });
}

/* Monochrome manga-style cover with a red Switch corner, sitting inside a
 * white/clear plastic case on a white backdrop. The dark neutral artwork edges
 * must win over the outer plastic rim, helped by the red top-left anchor. */
function monoCoverWithRedCorner() {
  const w = 520, h = 800;
  const art = { x0: 44, y0: 57, x1: 463, y1: 743 };
  const shell = { x0: 37, y0: 47, x1: 481, y1: 759 };
  const aw = art.x1 - art.x0, ah = art.y1 - art.y0;
  const rnd = prng(123);
  return makeImage(w, h, (x, y) => {
    if (x >= art.x0 && x < art.x1 && y >= art.y0 && y < art.y1) {
      const u = (x - art.x0) / aw, v = (y - art.y0) / ah;
      if (u < 0.22 && v < 0.135) {
        if (u > 0.075 && u < 0.125 && v > 0.034 && v < 0.093) return [250, 248, 246];
        if (u > 0.142 && u < 0.182 && v > 0.034 && v < 0.093) return [250, 248, 246];
        if (u > 0.075 && u < 0.182 && v > 0.098 && v < 0.118) return [250, 248, 246];
        return [clampByte(190 + 8 * Math.sin(y * 0.2)), 3, clampByte(24 + 6 * Math.sin(x * 0.13))];
      }
      const wave = Math.sin(x * 0.19 + y * 0.07) + Math.sin(x * 0.045 - y * 0.13) +
        Math.sin((x + y) * 0.31);
      const face = Math.exp(-(Math.pow((u - 0.58) / 0.22, 2) + Math.pow((v - 0.56) / 0.25, 2)));
      const ink = (wave + rnd() * 0.5) > -0.35 ? 1 : 0;
      let l = ink ? 18 + rnd() * 18 : 232 + rnd() * 12;
      l = l * (1 - face * 0.72) + 238 * face * 0.72;
      if (u > 0.06 && u < 0.20 && v > 0.88 && v < 0.975) return [172, 166, 55];
      if (u > 0.82 && u < 0.94 && v > 0.94 && v < 0.97) return [235, 235, 235];
      return [clampByte(l + 4), clampByte(l), clampByte(l + 4)];
    }
    if (x >= shell.x0 && x < shell.x1 && y >= shell.y0 && y < shell.y1) {
      const dx = Math.min(x - shell.x0, shell.x1 - 1 - x);
      const dy = Math.min(y - shell.y0, shell.y1 - 1 - y);
      const edge = Math.min(dx, dy);
      let g = 224 + 8 * Math.sin((x - shell.x0) * 0.09) + (rnd() - 0.5) * 4;
      if (edge < 3) g = 176;
      else if (dx < 10 && (x - shell.x0) % 9 < 2) g = 246;
      else if (dy < 8 && (y - shell.y0) % 11 < 2) g = 242;
      else if (x > shell.x1 - 24 && (x - shell.x1) % 7 === 0) g = 198;
      return [clampByte(g), clampByte(g + 1), clampByte(g + 2)];
    }
    return [255, 255, 255];
  });
}

/* --------------------------------------------------------------------------
 * Tests
 * ------------------------------------------------------------------------ */

test('flat full-bleed artwork is kept as the full image', () => {
  const img = flatCover();
  const res = detectSwitch(img);
  assert.equal(res.isFull, true);
  assert.deepEqual(res.crop, { x: 0, y: 0, width: 1, height: 1 });
});

test('white studio packshot: trims plastic shell and white backdrop', () => {
  const img = whitePackshot();
  const res = detectSwitch(img);
  assert.equal(res.isFull, false);
  assertBox(cropPx(res, img.width, img.height), { x0: 250, y0: 100, x1: 750, y1: 900 }, 6, 'white packshot');
});

test('saturated label on dark speckled backdrop', () => {
  const img = darkLabel();
  const res = detectSwitch(img);
  assert.equal(res.isFull, false);
  assertBox(cropPx(res, img.width, img.height), { x0: 90, y0: 80, x1: 710, y1: 1072 }, 6, 'dark label');
});

test('tight physical case photo: excludes glossy plastic frame', () => {
  const img = tightPlasticCase();
  const res = detectSwitch(img);
  assert.equal(res.isFull, false);
  assertBox(cropPx(res, img.width, img.height), { x0: 70, y0: 70, x1: 730, y1: 1126 }, 6, 'tight plastic case');
});

test('large images are resampled internally without changing the crop', () => {
  const img = largePackshot();
  const res = detectSwitch(img);
  assert.ok(Math.max(img.width, img.height) > defaults.maxDim);
  assert.ok(res.work.width <= defaults.maxDim && res.work.height <= defaults.maxDim);
  assert.equal(res.isFull, false);
  assertBox(cropPx(res, img.width, img.height), { x0: 300, y0: 200, x1: 1300, y1: 1800 }, 22, 'large packshot');
});

test('dark cover: keeps near-black top and bottom artwork bands', () => {
  const img = darkCover();
  const res = detectSwitch(img);
  assert.equal(res.isFull, false);
  assertBox(cropPx(res, img.width, img.height), { x0: 18, y0: 30, x1: 498, y1: 810 }, 12, 'dark cover');
});

test('pale-topped cover: does not mistake a light artwork top for backdrop', () => {
  const img = paleCover();
  const res = detectSwitch(img);
  assert.equal(res.isFull, false);
  assertBox(cropPx(res, img.width, img.height), { x0: 20, y0: 34, x1: 500, y1: 816 }, 18, 'pale cover');
});

test('wood-grain tabletop backdrop is suppressed instead of extending the crop', () => {
  const img = woodTableCase();
  const res = detectSwitch(img);
  assert.equal(res.isFull, false);
  assertBox(cropPx(res, img.width, img.height), { x0: 110, y0: 100, x1: 510, y1: 740 }, 4, 'wood tabletop');
  assert.ok(res.debug.backdropMask && res.debug.backdropMask.fraction > 0.2, 'wood backdrop was detected');
});

test('monochrome cover: red Switch corner anchors crop inside clear plastic', () => {
  const img = monoCoverWithRedCorner();
  const res = detectSwitch(img);
  assert.equal(res.isFull, false);
  assertBox(cropPx(res, img.width, img.height), { x0: 44, y0: 57, x1: 463, y1: 743 }, 10, 'monochrome cover');
  assert.ok(res.debug.anchor, 'red Switch corner was detected');
});

test('options can override the target aspect ratio and thresholds', () => {
  const img = whitePackshot();
  const tuned = detectSwitch(img, { targetRatio: 0.625, evidenceWeight: 0.25 });
  const box = cropPx(tuned, img.width, img.height);
  assert.ok(box.x1 - box.x0 > 400 && box.y1 - box.y0 > 700);
  // Public defaults must not have been mutated by the call.
  assert.equal(defaults.targetRatio, 0.625);
  assert.equal(defaults.evidenceWeight, 0.25);
});

test('extracted Switch features stay disabled for generic detection', () => {
  const img = monoCoverWithRedCorner();
  const res = detectCover(img);
  assert.equal(res.debug.profileId, 'generic');
  assert.equal(res.debug.anchor, null);
  assert.equal(res.debug.banner, null);
  assert.equal(res.debug.plasticFrame, null);
});

test('detectCover rejects malformed input', () => {
  assert.throws(() => detectCover(null), /ImageData-like/);
  assert.throws(() => detectCover({ data: new Uint8ClampedArray(4), width: 10, height: 10 }), /smaller than/);
});
