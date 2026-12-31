# CaseCrop — Agent Handover

**Handover prepared by:** DeepSeek  
**Repository:** `~/src/case-crop`  
**Branch:** `main`  
**Current commit:** latest commit on `main` (history was rebased after handover)  
**License:** MIT (see `LICENSE`)

## Project overview

CaseCrop is a dependency-free, static, browser-only cover image cropper. Users
drop, paste or browse game-case photos and scans, CaseCrop finds the printed
cover artwork, lets the user adjust the four corners (with an optional ratio
lock), and downloads the crop as `name-cropped.ext`.

- No build step, no runtime dependencies, no backend.
- Images are processed entirely in the browser and never uploaded.
- Current profile: **CaseCrop/Switch** (Nintendo Switch / Switch 2).
- Platform behavior lives under profile configuration in `profiles.js`.
- Git object format is SHA-1; there is no remote configured.

## Current working tree

At handover, these changes are **uncommitted**:

- `LICENSE` — new MIT license file (`Copyright (c) 2026 CaseCrop contributors`)
- `README.md` — added GitHub-friendly highlights and a License section
- `AGENT.md` — this handover file

Everything else is committed and the working tree was clean before these
documentation changes.

## Important repository rules

- **Never push by default.** Pushing is always done manually by the user unless
  the user explicitly grants permission after you ask for that specific push.
- **Never create a commit unless the user explicitly requests that commit.**
- Keep `npm test` dependency-free and CI-safe using committed tests/fixtures.
- Local sample images, `tests/samples/<profile>/expected.json` and `.cache/`
  stay gitignored; only `tests/samples/README.md` is tracked.
- Keep Switch-only behavior opt-in by profile; do not leak it into the generic
  detector defaults or future platform profiles.
- Current profile selector should contain only `CaseCrop/Switch` until future
  profiles are intentionally added.
- The user prefers maintaining a clean, modular codebase; see the modular
  detector split plan at the top of `TODO.md`.

## Commands

```bash
npm test                  # unit + integration (currently 25/25)
npm run test:unit         # fast non-image tests only (currently 4/4)
npm run test:integration  # synthetic scenes + real-image fixtures (21/21)
npm run test:samples      # local ignored sample baselines (currently 26/26)
npm run samples:review    # local review page/server, default :8788
npm run serve             # python3 -m http.server 8080
```

Node version used: **v20.20.2**. There are no npm dependencies installed in the
repository. Browser verification uses `/snap/bin/chromium` and
`/snap/bin/firefox`; temporary Playwright tooling was kept outside the repo.

## File map

- `index.html`, `styles.css`, `app.js` — static UI, tabs, paste/drop/browse,
  background analysis queue, corner editing, ratio lock, per-tab saving.
- `profiles.js` — profile registry/config: detector options, Switch feature
  flags, ratio lock and profile copy. Only `switch` is currently defined.
- `detector.js` — generic cover-rectangle detector plus opt-in profile-gated
  Switch features.
- `tests/unit/` — fast non-image tests (API validation, defaults, profiles).
- `tests/integration/` — synthetic-scene tests and real-image fixture tests.
- `tests/fixtures/` — committed palette-quantised regression fixtures and
  `manifest.json` (entries include `profile`).
- `tests/png.js` — shared dependency-free PNG decoder.
- `tests/samples/` — per-profile local sample corpus/review workflow.
- `tests/review.html`, `tests/review.js` — local crop review and baseline save.
- `scripts/samples-server.mjs` — local review server, baseline writer and
  fixture promoter.
- `scripts/test-samples.mjs` — offline runner for saved local baselines.
- `TODO.md` — multi-platform plan and next modular-detector extraction plan.

## Recent fixes and where they live

General detector core (defaults, apply to future profiles unless overridden):

- `backdropSuppression` — masks large hue-coherent textured border backdrops
  (e.g. wooden tabletops); requires coverage around multiple image sides.
- `lineWeight` / `lineSupport` — continuous label-edge prior; keeps pale
  artwork margins without cropping inside full-bleed artwork.
- `fullBleedBorder` — preserves already-cropped cover artwork when all four
  image borders look like varied printed artwork.
- Paste behavior in `app.js` — pasted images are appended and brought to the
  foreground immediately; drop/browse keep the existing active tab.

Switch-profile-specific (gated by `profiles.js` `switch` detector flags):

- `switchRedLogoAnchor` — Switch red corner-logo anchor.
- `switch2RedBanner` — Switch 2 top banner, same-colour red rim fallback and
  already-cropped Switch 2 full-label (`fullLabelSheet`) detection.
- `redPlasticFrame` — pink/red plastic case rim detection/masking.

Important caveat: core aspect-ratio defaults are still Switch-shaped
(`targetRatio: 0.625`, `minRatio: 0.42`, `maxRatio: 1.08`). Future DS/PS/generic
profiles must set their own ratios in `profiles.js`; otherwise generic detection
and `fullBleedBorder` remain biased toward portrait 5:8 covers.

## Test structure

- `tests/unit/` contains non-image tests only.
- All image-processing tests live under `tests/integration/` so mutation/fast
  unit runs can exclude the heavy image suite.
- `tests/integration/real-images.test.js` is driven by
  `tests/fixtures/manifest.json`; fixtures include wood tabletop, Hyrule pale
  margins, Switch 2 red case, same-colour red rim, already-cropped Switch 2 and
  full-bleed cases.
- `npm run test:samples` currently reports 26 matched local Switch baselines.

## Next work (see `TODO.md` top section)

The next planned refactor is to split Switch-specific detector logic out of
`detector.js` into a separate UMD module (e.g. `detector-switch.js`) registered
as a feature provider, leaving `detector.js` generic. The plan covers feature
hooks, `profiles.js` `featureProvider: 'switch'`, browser/Node wiring, debug
field compatibility, and regression checks. `TODO.md` still contains some
older counts/paths from before the unit/integration split; use the current
commands and paths above.

Other pending work:

- Additional profiles (`ds`, `ps4`, `ps5`, generic named profile) and
  square-cover tuning; no new profiles should be added until requested.
- Optional mutation testing: StrykerJS + `@stryker-mutator/tap-runner` works
  with the Node TAP output, but `detector.js` has ~3,300 mutants and full runs
  are slow. Mutation runs should target `tests/unit/` only and be scoped or
  incremental. Stryker is not currently installed in the repository.
- `app.js` and `scripts/*.mjs` are not covered by Node test coverage; browser
  Playwright/manual verification is needed for UI behavior.

## Sample review workflow

1. Put images in `tests/samples/switch/`.
2. Run `npm run samples:review` and inspect cards in the local browser page.
3. Accept good crops, save baselines (`expected.json` + `.cache/`), then run
   `npm run test:samples`.
4. Optionally use **Promote to fixture** to add a palette-quantised PNG plus
   manifest entry under `tests/fixtures/`.

## Verification before handing back

- Run `npm test` (must stay green).
- Run `npm run test:samples` when detector/profile behavior changes.
- Verify UI changes in Chromium/Firefox when relevant.
- Check `git diff --check` and `git status`; do not commit or push unless asked.
