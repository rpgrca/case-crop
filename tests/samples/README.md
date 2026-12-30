# Local sample corpus

Everything in this folder except this README is ignored by git, so you can
keep full-resolution cover photos here without committing them.

Samples and baselines are grouped **one directory per profile**, matching the
profile ids in `profiles.js`:

```text
tests/samples/
  switch/                 # CaseCrop/Switch
    cover-one.jpg
    expected.json         # ignored
    .cache/*.png          # ignored normalized working-size PNGs
```

## Review and save baselines

1. Drop PNG, JPG/JPEG or WebP cover images into the folder for the profile
   being tested — currently `tests/samples/switch/`.
2. Run:

   ```bash
   npm run samples:review
   ```

   This starts a local review page (default `http://127.0.0.1:8788/`) that runs
   each sample through `detector.js` with its profile's detector options in the
   browser using the same 840 px working scale as the app.

3. Inspect each detected crop and result preview. For images that look right,
   click **Accept current crop** (or **Accept all new/changed**), then click
   **Save baselines**.
4. Saving writes two ignored artifacts inside each profile folder:
   - `expected.json` — frozen crop boxes and source metadata for that profile
   - `.cache/*.png` — normalized working-size PNGs used by the offline check

5. Run the offline regression check:

   ```bash
   npm run test:samples
   ```

   It checks all profile folders found under `tests/samples/`. It fails if a
   crop drifts beyond the tolerance (default ±4 px), if a sample image was
   removed or changed since its baseline, or if the cache is missing.

If you change the detector or a profile on purpose, run `npm run samples:review`
again, inspect the changed crops, and accept only the ones that are correct.

## Promote a sample to a committed fixture

Use **Promote to fixture** on a sample card to copy a normalized fixture into
`tests/fixtures/` and add it to `tests/fixtures/manifest.json` with its profile
id. Those two files are meant to be committed and then run as part of the normal
`npm test` suite.

## Environment overrides

- `SAMPLES_DIR=/path` — use a different local sample root (with per-profile subfolders).
- `FIXTURES_DIR=/path` — use a different fixture output folder for promotion.
- `PORT=8788` — review server port (falls forward if busy).
- `SAMPLES_NO_OPEN=1` — do not try to open a browser automatically.
