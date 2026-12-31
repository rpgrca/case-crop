# TODO — Make CaseCrop configurable and multi-platform

## Next — Split Switch-specific detector features into modules

### Goal

Keep the generic detector focused on reusable cover-detection logic and move
all Switch/Switch 2 colour and logo rules into a separate feature module, with
no behavior changes to the current Switch profile.

### Target file layout

- `detector.js` — generic detector, scoring and refinement plus a small feature
  provider registry/hook interface. No Switch colour or branding logic.
- `detector-switch.js` — UMD module registered as the `switch` feature
  provider. Contains:
  - red plastic case-rim masking (`redPlasticFrame`)
  - Switch red corner-logo anchor (`switchRedLogoAnchor`)
  - Switch 2 top-banner detection (`switch2RedBanner`)
  - same-colour red label/rim fallback and already-cropped Switch 2 label
    detection (`fullLabelSheet`)
- `profiles.js` — declarative profile data only. Add
  `featureProvider: 'switch'` to the `switch` detector config; keep Switch
  flags/settings there as profile configuration.
- `detector-utils.js` (optional follow-up) — shared low-level helpers such as
  flood fill/connected components, box blur, integral images and resampling,
  to remove duplication between core and platform modules.

### Feature hook contract

- Generic `detectCover(imageData, options)` resolves an optional feature
  provider from `opts.featureProvider` (registered by name) or an injected
  provider object.
- `analyze(context)` runs after base pixel features are computed and returns:
  - artwork/backdrop masks to zero out
  - optional top-left anchor box
  - optional Switch 2 banner/label metadata
  - extra candidate edge positions
- `scoreAdjustment(context)` supplies the optional anchor bonus.
- `postProcess(context)` handles provider-specific crop overrides (Switch 2
  banner/rim cases and already-cropped Switch 2 labels).
- Preserve diagnostic fields (`debug.anchor`, `debug.banner`,
  `debug.plasticFrame`) so existing tests and the review tooling keep working.
- With no provider (generic detection), all Switch-specific debug fields remain
  `null/false` and no Switch heuristics run.

### Implementation steps

- [ ] Add a small feature-provider registry and hook dispatch to `detector.js`
      without changing generic scoring behavior.
- [ ] Create `detector-switch.js` (UMD for browser + Node) and move the four
      Switch-specific feature blocks and their post-processing branches there.
- [ ] Replace inline Switch branches in `detector.js` with generic calls to
      masks, anchor positions/bonus, candidate seeds and post-processing hooks.
- [ ] Update `profiles.js` to reference `featureProvider: 'switch'` on the
      existing Switch profile; keep only `switch` in the visible profile list.
- [ ] Wire script/load order in browser and Node:
  - `index.html`: `profiles.js` → `detector.js` → `detector-switch.js` → `app.js`
  - `tests/review.html`: add `detector-switch.js`
  - `scripts/samples-server.mjs`: serve `detector-switch.js` as a static file
  - Node callers (`tests/detector.test.js`, `tests/real-images.test.js`,
    `scripts/test-samples.mjs`, scripts/samples-server.mjs) require the module
    before running Switch-profile checks.
- [ ] Update `README.md` architecture/file table to document the core vs
      platform module split.
- [ ] Verify:
  - `npm test` remains 22/22.
  - `npm run test:samples` remains 26/26 with 0 px drift.
  - generic detection still reports no Switch anchors/banners/frames.
  - Switch fixtures and browser app/review page produce identical crops.
- [ ] Optional follow-up: extract shared image/component helpers into
      `detector-utils.js` once the platform split is stable.

### Acceptance criteria

- Switch-specific detection code lives only in `detector-switch.js` (with only
  profile configuration/copy in `profiles.js`).
- Adding another platform requires a new provider module plus profile entry,
  not edits to core detector heuristics.
- No crop behavior changes for any existing Switch fixture or sample.

## Progress — 2026-12-30

- [x] Renamed repository folder/package to `case-crop` and branded the current profile as `CaseCrop/Switch`.
- [x] Added `profiles.js` with only the `switch` profile for now; moved 5:8 ratio, red logo anchor, Switch 2 banner and red plastic-frame flags into its detector config and profile copy/ratio lock.
- [x] Core detector no longer enables Switch colour/logo logic by default; options explicitly enable profile features, and profile features stay off for generic detection.
- [x] Added profile selector to the app UI (currently only `CaseCrop/Switch`), with profile-aware titles, landing copy, ratio-lock copy and ratio-lock proportions.
- [x] Moved local sample corpus to `tests/samples/switch/` (images, `expected.json`, `.cache/`) and made review server, review page, offline runner, fixture manifest and promotion profile-aware.
- [x] Verified Switch regression fixtures and all 22 local Switch sample baselines still match.
- [ ] Additional profiles (`ds`, `ps4`, `ps5`, `generic` named profile), square-cover tuning and multi-profile sample set — pending later work.

## Goal

Turn the current Switch-specific cropper into a configurable **CaseCrop** project
with platform profiles. The current Nintendo Switch behaviour becomes
**CaseCrop/Switch**, while other platforms (Nintendo DS, PS4, PS5, and a generic
fallback) can be added without Switch-only assumptions leaking into them.

Key requirements:

- Platform-specific rules must be opt-in by profile:
  - Switch red corner logo anchor
  - Switch 2 pure-red banner detection
  - Red plastic-case frame detection/masking
  - 5:8 aspect target and ratio limits
- Support more square cover shapes, especially Nintendo DS covers.
- Keep all existing Switch crops and tests unchanged unless intentionally updated.
- Keep the local sample review/promote workflow, extended to understand profiles.
- Rename the project/package to `case-crop`, with Switch named `CaseCrop/Switch`.

## Naming decisions

- Repository / folder / package name: `case-crop`
  - Current path: `~/src/switch-cover-image-cropper`
  - Target path: `~/src/case-crop`
- Umbrella product name: `CaseCrop`
- Platform profile labels:
  - `CaseCrop/Switch` (default profile for existing behaviour)
  - Future: `CaseCrop/DS`, `CaseCrop/PS4`, `CaseCrop/PS5`, `CaseCrop/Generic`
- Internal profile ids: `switch`, `ds`, `ps4`, `ps5`, `generic`
- Generated output names remain generic: `name-cropped.ext`

## Phase 0 — Baseline and guardrails

- [ ] Record current test baseline: `npm test` must stay green (currently 16/16).
- [ ] Record current real-image benchmark crops and IoUs (the 17 local benchmark
      images plus the saved `tests/samples/expected.json` baselines) so profile
      refactors can be checked for Switch regressions.
- [ ] Confirm which current samples in local `tests/samples/` belong to Switch
      and move/group them under the Switch profile once profile-aware sample
      parsing is in place.
- [ ] Add a short note in TODO/README that platform profiles are selected
      explicitly until auto-detection is proven reliable.

## Phase 1 — Rename project and brand

- [ ] Rename the repository folder from `switch-cover-image-cropper` to
      `case-crop` (plain filesystem rename; do not rewrite git history).
- [ ] Update `package.json`:
  - `"name": "case-crop"`
  - description mentions configurable console cover crops, not Switch only.
  - keep scripts: `test`, `serve`, `samples:review`, `test:samples`.
- [ ] Update branding/UI copy:
  - Product brand remains `CaseCrop`.
  - Add profile label in the header/editor/landing title, default `CaseCrop/Switch`.
  - Page `<title>` / document title should include active profile, e.g.
    `CaseCrop/Switch — cover image cropper` (or current file name + profile).
  - Update meta description, landing headline/copy, feature list, empty/loading
    messages and README screenshots/copy to be platform-neutral where generic,
    or profile-specific where Switch-specific.
  - Current Switch-only wording (“Switch cover art”, “5:8 cover ratio”, “Switch
    game cases”) must come from the active profile/copy, not hardcoded in HTML.
- [ ] Update README:
  - Title `CaseCrop`.
  - Explain profiles, with the Switch profile documented as `CaseCrop/Switch`.
  - Update run instructions and file table paths.
- [ ] Rename internal test/tool descriptive labels where they claim the whole
  project is Switch-only; keep individual Switch test names descriptive.
- [ ] Check `scripts/samples-server.mjs`, `tests/review.*`, `tests/samples/README.md`
  and console output for branding/copy updates.
- [ ] Confirm existing behavior and URLs still work after the rename.

## Phase 2 — Detector profile architecture

### 2.1 Extract profile configuration

- [ ] Add a profile registry (e.g. `profiles.js`) exporting profile definitions.
      Start with:

  ```js
  {
    id: 'switch',
    label: 'CaseCrop/Switch',
    targetRatio: 0.625,
    ratioRange: [0.42, 1.08],
    aspectSigma: 0.2,
    features: {
      switchRedAnchor: true,
      switch2Banner: true,
      switchRedPlasticFrame: true
    },
    copy: { ...platform-specific UI text... }
  }
  ```

- [ ] Add a `generic` profile with no platform-specific colour/logo features
      and a broad, configurable ratio range.
- [ ] Define placeholders/skeletons for `ds`, `ps4`, `ps5` profiles; tune only
      after collecting sample images. Start with measured aspect targets and
      generic edge detection, no Switch heuristics.
- [ ] Make `detectCover(imageData, options)` accept `profile` (id string or
      profile object) and merge explicit `options` overrides on top of it.
      Preserve backwards-compatible defaults for existing callers/tests; make
      the default explicitly documented (likely `switch` during migration, or
      require profile in new app code).

### 2.2 Remove hardcoded Switch/aspect assumptions from core

- [ ] Replace hardcoded candidate ratio gate `0.42..1.08` with
      `profile.ratioRange` (or options).
- [ ] Replace hardcoded ratio/score assumptions with profile values:
      `targetRatio`, `aspectSigma`, `aspectWeight`, `minSideFraction`,
      `tinyTrim`, `edgeSnap`.
- [ ] Verify square-ish covers (Nintendo DS target ratios around 0.8–1.0 or as
      measured from real samples) are not rejected by the ratio gate, aspect
      penalty or candidate search. Add options for portrait/square/landscape
      ranges if needed.
- [ ] Gate Switch-specific pixel operations behind profile features:
  - `switchAnchor` red logo clustering
  - `switchBanner` Switch 2 saturated red top band
  - `plasticFrame` pink-red plastic frame mask and frame inner bounds
  - any Switch-specific anchor bonus/snap logic
- [ ] Ensure non-Switch profiles never look for red pixels as a platform hint.
- [ ] Keep shared generic core: colour features, edge profiles, content steps,
      candidate grid, rectangle scoring, coordinate refinement, saturation blob
      seed, outward dark-margin snap.
- [ ] Expose selected profile/metadata in the detection result/debug object for
      tests and review UI.

### 2.3 Profile-specific feature modules

- [ ] Refactor Switch heuristics into clearly named helpers/modules rather than
      long inline blocks, e.g.:
  - `detectSwitchAnchor(R, G, B, w, h)`
  - `detectSwitchBanner(...)`
  - `detectRedPlasticFrame(...)`
- [ ] Add a generic/colour-configurable plastic-frame detector if useful across
      platforms (PS4 blue cases, white/clear PS5 cases, DS cases, etc.). Keep
      colour-specific rules in profile configuration, not global defaults.
- [ ] Design profile hooks for optional top-band/branding anchoring:
  - `features.brandBanner` with profile-specific colours/rules or a custom
    detector callback.
  - `features.plasticFrame` with profile-specific classifier.
- [ ] Do not assume all consoles have the same frame colour, logo colour, top
      band, or orientation. Make each optional.

## Phase 3 — App configuration and profile switching

- [ ] Add a profile selector in the UI (landing and/or editor header), showing
      labels like `CaseCrop/Switch`, `CaseCrop/DS`, `CaseCrop/PS4`, `CaseCrop/PS5`,
      `CaseCrop/Generic`.
- [ ] Decide profile persistence: default to Switch initially or remember last
      selected profile in localStorage; avoid silently auto-detecting until
      reliable.
- [ ] Pass active profile into `detectCover` for all queued images.
- [ ] Decide behavior when changing profile with open tabs:
  - recommended: re-analyze only if batch is empty or prompt that changing
    profile re-runs detection and resets manual crops; show a clear warning.
- [ ] Make profile-specific copy/controls configurable:
  - ratio lock label/target (Switch `Lock 5:8 cover ratio`; DS/etc. ratio label
    from profile; generic `Lock cover ratio` or hide if no ratio configured).
  - landing/editor hints and feature copy.
- [ ] Ensure save output naming stays platform-agnostic.
- [ ] Keep keyboard, multi-image tabs, drag/drop and sample workflow intact.

## Phase 4 — Profile-aware review, samples and fixtures

- [ ] Extend sample review tooling so each sample can specify a profile:
  - Preferred layout: `tests/samples/<profile>/...` (ignored by git), or
    profile field in `expected.json`; support existing top-level Switch samples
    as implicit `switch` for backward compatibility during migration.
  - `samples:review` page shows current profile per card and lets user
    choose/override profile for new unbaselined samples.
  - `expected.json` entries store `profile`; `test:samples` calls
    `detectCover(img, { profile: entry.profile })`.
  - Profile changes on a sample mark it changed and require re-accepting.
- [ ] Include `profile` in `tests/fixtures/manifest.json` entries and pass it
      when `tests/real-images.test.js` runs fixture tests.
- [ ] Add a profile dropdown/selector on review cards or filter by profile;
      promote-to-fixture writes the selected profile into the manifest.
- [ ] Update `tests/samples/README.md` with profile folders/examples and
      PS4/PS5/DS workflow.
- [ ] Add a small conversion/migration helper or documented step for the user's
      existing local top-level samples (currently 21 images) to move them under
      `tests/samples/switch/`; keep this outside git.

## Phase 5 — Platform support and tuning

### Switch (`CaseCrop/Switch`)
- [ ] Preserve existing crops for all committed fixtures and local Switch
      baselines.
- [ ] Ensure `npm test` remains green after profile gating, including 51.jpg
      red anchor, Switch 2 red plastic case, full-bleed covers, dark/pale covers.
- [ ] Add profile regression tests proving Switch-specific features do not run
      under `generic`/other profiles (e.g. red artwork image handled without
      Switch red anchor/frame logic).

### Nintendo DS (`CaseCrop/DS`)
- [ ] Collect representative DS cover photos/scans (square-ish cases, plastic
      borders, inserts, sparkly/shiny edges if relevant).
- [ ] Measure actual cover aspect ratios and decide per-profile target ratio,
      ratio range, and whether orientation can vary.
- [ ] Add synthetic tests for square-ish covers and real sample baselines via
      the sample review workflow.
- [ ] Add profile tuning only as needed from samples (no Switch assumptions).

### PS4 / PS5 (`CaseCrop/PS4`, `CaseCrop/PS5`)
- [ ] Collect representative PS4/PS5 case photos and package scans.
- [ ] Measure aspect ratios and branding bars/plastic colors (PS4 blue, PS5
      white/clear, etc.) from real samples.
- [ ] Enable generic core first; then add profile-only frame/banner features if
      samples show clear benefit.
- [ ] Add committed fixture tests and local samples; verify Switch profiles are
      unaffected.

### Generic (`CaseCrop/Generic`)
- [ ] Provide a profile with no platform colour/ratio assumptions (broad
      portrait/square/landscape ratio range, manual/edge-driven crop) for
      unknown games/cases.
- [ ] Test on mixed real images and ensure it never applies Switch red rules.

## Phase 6 — Testing, docs and acceptance criteria

- [ ] Unit tests:
  - profile resolution and option merging
  - ratio range accepts square-ish candidates and rejects invalid extremes
  - Switch-only features disabled in non-Switch profiles
  - `generic` fallback detection
  - existing synthetic tests unchanged
- [ ] Real fixture tests:
  - manifest entries carry profile; all existing Switch fixtures stay unchanged
  - add PS4/PS5/DS fixtures only from reviewed sample baselines
- [ ] Sample workflow tests:
  - update/save with profile metadata
  - `test:samples` passes baseline and fails on crop drift/profile mismatch
  - promote-to-fixture includes profile
- [ ] Browser smoke tests in Chromium + Firefox (and mobile Chromium):
  - upload/drop multiple images per profile
  - profile selector/copy/ratio lock update
  - tabs, manual crop, save, sample review page still work
  - no console errors
- [ ] Update README and TODO:
  - document profile table, ratio settings, adding a new profile, sample
    workflow, known limitations per platform.
- [ ] Final verification commands:
  - `npm test`
  - `npm run test:samples`
  - `npm run samples:review` on Switch, DS, PS4, PS5 sample folders
- [ ] No commit/push until explicitly requested; never push.

## Open decisions

- [ ] Exact target ratio and allowed ratio range for DS, PS4, PS5 after
      measuring real cases.
- [ ] Whether profile selection should be global per app session, per batch,
      or per tab (recommended: per batch).
- [ ] Whether to add automatic profile detection later; do not block first
      implementation on it.
- [ ] Whether the package/UI should retain `CaseCrop` as the umbrella brand
      while profile labels use `CaseCrop/Switch`, `CaseCrop/DS`, etc.
      (current plan assumes yes).
