# Local sample corpus

Everything in this folder except this README is ignored by git, so you can
keep full-resolution cover photos here without committing them.

## Review and save baselines

1. Drop PNG, JPG/JPEG or WebP cover images into this folder.
2. Run:

   ```bash
   npm run samples:review
   ```

   This starts a local review page (default `http://127.0.0.1:8788/`) that runs
   `detector.js` in the browser using the same 840 px working scale as the app.

3. Inspect each detected crop and result preview. For images that look right,
   click **Accept current crop** (or **Accept all new/changed**), then click
   **Save baselines**.
4. Saving writes two ignored artifacts here:
   - `expected.json` — frozen crop boxes and source metadata
   - `.cache/*.png` — normalized working-size PNGs used by the offline check

5. Run the offline regression check:

   ```bash
   npm run test:samples
   ```

   It fails if a crop drifts beyond the tolerance (default ±4 px), if a sample
   image was removed or changed since its baseline, or if the cache is missing.

If you change the detector on purpose, run `npm run samples:review` again,
inspect the changed crops, and accept only the ones that are correct.

## Promote a sample to a committed fixture

Use **Promote to fixture** on a sample card to copy a normalized fixture into
`tests/fixtures/` and add it to `tests/fixtures/manifest.json`. Those two files
are meant to be committed and then run as part of the normal `npm test` suite.

## Environment overrides

- `SAMPLES_DIR=/path` — use a different local sample folder.
- `FIXTURES_DIR=/path` — use a different fixture output folder for promotion.
- `PORT=8788` — review server port (falls forward if busy).
- `SAMPLES_NO_OPEN=1` — do not try to open a browser automatically.
