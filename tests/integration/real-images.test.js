'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { detectCover } = require('../../detector.js');
const { get: getProfile } = require('../../profiles.js');
const { decodePng } = require('../png.js');

/*
 * Real-image regression fixtures, downscaled to the detector's 840 px working
 * size and palette-quantised to keep the repository small. New entries can be
 * added with the review page's "Promote to fixture" action.
 */

const FIXTURES = path.join(__dirname, '..', 'fixtures');
const manifest = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'manifest.json'), 'utf8'));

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

for (const entry of manifest.fixtures) {
  test(entry.title, () => {
    const profile = getProfile(entry.profile || 'switch');
    assert.ok(profile, 'Unknown profile for ' + entry.fixture + ': ' + entry.profile);
    const img = decodePng(path.join(FIXTURES, entry.fixture));
    const res = detectCover(img, profile.detector);
    if (entry.full) {
      assert.equal(res.isFull, true);
      assert.deepEqual(res.crop, { x: 0, y: 0, width: 1, height: 1 });
      return;
    }
    assert.equal(res.isFull, false);
    const actual = cropPx(res, img.width, img.height);
    const expected = {
      x0: entry.box[0], y0: entry.box[1], x1: entry.box[2], y1: entry.box[3]
    };
    assertBox(actual, expected, entry.tolerancePx ?? 4, entry.fixture);
  });
}
