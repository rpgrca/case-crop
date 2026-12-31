'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { detectCover, defaults } = require('../../detector.js');

test('detectCover rejects malformed input', () => {
  assert.throws(() => detectCover(null), /ImageData-like/);
  assert.throws(() => detectCover({ data: new Uint8ClampedArray(4), width: 10, height: 10 }), /smaller than/);
});

test('detector defaults keep Switch-only colour features disabled', () => {
  assert.equal(defaults.profileId, 'generic');
  assert.equal(defaults.switchRedLogoAnchor, false);
  assert.equal(defaults.switch2RedBanner, false);
  assert.equal(defaults.redPlasticFrame, false);
  assert.equal(defaults.backdropSuppression, true);
  assert.equal(defaults.fullBleedBorder, true);
});
