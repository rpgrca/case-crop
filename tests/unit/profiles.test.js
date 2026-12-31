'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const profiles = require('../../profiles.js');

test('profile registry exposes only the Switch profile for now', () => {
  assert.deepEqual(profiles.list(), [{ id: 'switch', label: 'CaseCrop/Switch' }]);
  assert.equal(profiles.defaultProfileId, 'switch');
  assert.equal(profiles.getDefault().id, 'switch');
  assert.equal(profiles.get('switch').label, 'CaseCrop/Switch');
  assert.equal(profiles.get('missing'), null);
});

test('Switch profile opts into Switch-only detector features', () => {
  const detector = profiles.get('switch').detector;
  assert.equal(detector.profileId, 'switch');
  assert.equal(detector.targetRatio, 0.625);
  assert.equal(detector.switchRedLogoAnchor, true);
  assert.equal(detector.switch2RedBanner, true);
  assert.equal(detector.redPlasticFrame, true);
});
