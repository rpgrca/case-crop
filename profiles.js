/*
 * CaseCrop profiles — platform-specific detection features and UI copy.
 * Add new profiles here; keep platform colour/branding clues out of the core.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CaseCropProfiles = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var PROFILES = {
    switch: {
      id: 'switch',
      label: 'CaseCrop/Switch',
      detector: {
        profileId: 'switch',
        targetRatio: 0.625,
        minRatio: 0.42,
        maxRatio: 1.08,
        aspectSigma: 0.2,
        switchRedLogoAnchor: true,
        switch2RedBanner: true,
        redPlasticFrame: true
      },
      ratioLock: { width: 5, height: 8 },
      copy: {
        landingEyebrow: 'For Nintendo Switch cover art',
        landingLede: 'Drop one or several photos or scans of Switch game cases. CaseCrop finds the printed artwork in each and leaves the clear plastic border, shadows and tabletop outside the crop.',
        featureRatioHtml: 'Four corner points, optional 5:8 lock, <code>name-cropped.jpg</code>',
        ratioLockTitle: 'Lock 5:8 cover ratio',
        ratioLockHint: 'Standard Switch cover proportions'
      }
    }
  };

  var DEFAULT_PROFILE_ID = 'switch';

  function list() {
    var ids = Object.keys(PROFILES);
    return ids.map(function (id) {
      var p = PROFILES[id];
      return { id: p.id, label: p.label };
    });
  }

  function get(id) {
    return Object.prototype.hasOwnProperty.call(PROFILES, id) ? PROFILES[id] : null;
  }

  function getDefault() {
    return PROFILES[DEFAULT_PROFILE_ID];
  }

  return {
    profiles: PROFILES,
    defaultProfileId: DEFAULT_PROFILE_ID,
    list: list,
    get: get,
    getDefault: getDefault
  };
});
