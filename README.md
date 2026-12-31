# CaseCrop — cover image cropper

A static, single-page, profile-configurable web tool for turning photos and scans of game cases into clean cover-art images. Select or drop one or several images, let CaseCrop find the printed artwork in each, fine-tune the four corner points if needed, and save each crop as `name-cropped.ext`. Every image gets its own tab with an independent crop, ratio lock and filename.

Platform behavior is configured through profiles in `profiles.js`. The current profile is **CaseCrop/Switch** (Nintendo Switch / Switch 2); the project package and folder are named `case-crop` and future console profiles can be added without enabling Switch-only colour rules for them.

No build step, no dependencies, no backend. Images are processed entirely in the browser and never uploaded.

**Highlights**
- 100% client-side — photos and scans never leave the browser.
- Multi-image tabs with paste, drag/drop and browse support.
- Automatic printed-cover detection with manual corner fine-tuning.
- Profile-based platform rules, starting with **CaseCrop/Switch** (Switch / Switch 2).
- Per-tab ratio lock, output filename and PNG/JPEG/WebP saving.
- Works offline and on static hosts; only vanilla HTML, CSS and JavaScript.

## Run it

Open `index.html` directly, or serve the folder locally:

```bash
python3 -m http.server 8080
# then open http://localhost:8080
```

Deploying is just copying these files to any static host (GitHub Pages, Netlify, Cloudflare Pages, S3, nginx…).

## How it works

1. **Drop, paste or browse** for one or several PNG, JPG or WebP images. Dragging anywhere on the page works, and so does dropping new images while editing; selected or dropped files are appended as new tabs, while pasted images are appended and opened in the foreground automatically. Drag events are always cancelled on `dragenter`/`dragover`/`drop` (Firefox only delivers `drop` if `dragover` is cancelled), and the real `dataTransfer.files` payload — with an `items[].getAsFile()` fallback — is passed along in full on drop. Chromium `Files`, Firefox `application/x-moz-file`, `text/uri-list`, empty/unfamiliar type lists, and items-only drops are recognised.
   - Some Linux/Firefox + Nautilus combinations deliver the drag events but expose no readable file at all on drop; in that case the page stays put, does not navigate away, and tells you the browser didn't expose the file. Use **browse**, paste, Chromium, or try Firefox on Windows/X11.
   - Supported desktop browsers: current Chrome/Chromium, Firefox and Safari. Standard file drops plus Firefox/Nautilus-style drag payloads (including items-only drops) were tested in Chromium and Firefox.
   - Unsupported files are skipped, unreadable images are removed after analysis, and a single summary toast reports what was added and what could not be read.
2. **Tabs and background analysis**:
   - The first image becomes active immediately; remaining images are analyzed one at a time in the background so editing the active image is never blocked.
   - Each tab shows a thumbnail, filename, status (`Analyzing…`, `Auto crop`, `Full image` or `Manual crop`) and a close button. Use **Add images** (or **Start over** in the header to clear everything) to manage the batch.
   - Decoded images are cached lazily (up to 3) with LRU eviction; the active image is never evicted, and evicted tabs re-decode transparently with their crop intact when reopened.
   - Tabs can be switched with the mouse or `ArrowLeft` / `ArrowRight` / `Home` / `End`. Closing the active tab selects its neighbour; closing the last tab returns to the landing page.
3. **Automatic crop** runs for each image in the browser (`detector.js` + the active profile in `profiles.js`):
   - Scores each pixel for artwork-ness (chroma, detail, edges).
   - Searches candidate rectangles from a coarse 2% grid, colour-edge peaks and content-step peaks, plus the bounding box of large blobs in a saturation mask.
   - Ranks rectangles by mean artwork saturation, boundary evidence, the profile's target aspect ratio, area and how little artwork is left outside — then refines each side at working-pixel resolution.
   - Boundary gating is conditional: outer-case rims are penalised when a boundary has both a crisp colour edge and a content step inside a neutral band, while dark or pale artwork edges (black margins, white-haired/pastel tops) keep their edge evidence. Content steps are scaled by whether the boundary itself has a real edge, so a clear plastic rim or dark gradient cannot borrow the artwork edge several pixels away.
   - A boundary-line continuity prior rewards a largely uninterrupted edge along a cropped side, as printed label borders are continuous lines while internal artwork edges tend to be shorter or intermittent. This keeps pale artwork margins (white mist, bright skies) inside the selected rectangle without encouraging crops inside full-bleed artwork.
   - Already-cropped cover artwork is kept whole when all four image borders look like varied printed artwork rather than a neutral rim or a hue-coherent tabletop; a pale band at one edge no longer causes a second crop.
   - A large, hue-coherent, textured backdrop touching the image borders (for example a wooden tabletop) is masked out as non-artwork, so saturated wood grain cannot outrank the printed cover. The mask must wrap around multiple image sides and requires a strongly saturated, colour-coherent border region; neutral studio backdrops and multicoloured full-bleed covers are unaffected.
   - **CaseCrop/Switch profile only:** a strong red Switch corner logo (or a Switch 2 red top banner) acts as a soft top-left anchor for the printed artwork. A red plastic case rim is detected as a broad, low-fill frame of slightly pinker red and treated as backdrop rather than artwork. On Switch 2 covers, the pure-red full-width top banner supplies the label's left edge and the rim's inner edge supplies the top/right/bottom bounds. When the label banner uses the same bright red as the plastic rim, a brighter-red banner fallback scans the bottom rim to recover the printed label; an already-cropped Switch 2 label whose top banner spans the full image width is kept as the full image.
   - Non-Switch profiles do not run the red logo, red banner or red plastic-frame logic; those features are opt-in flags in the profile's detector configuration.
   - Full-bleed artwork that runs flush to three image edges (or is trimmed by only a hair) is kept as the full image instead of shaving off a logo or promo strip at the remaining edge.
   - A short outward snap recovers plain near-black artwork margins when a stronger printed edge lies just outside the chosen line.
   - Leaves clear/glossy plastic rims, outer case edges, shadows and studio backdrops outside the crop.
   - Flat, full-bleed cover scans are kept as the full image (no hairline trimming).
4. **Preview & adjust** (per tab):
   - While an image is queued, loading or re-decoding, the stage and inspector show a loading state and the crop/save controls stay disabled until it is ready.
   - The uploaded image is shown against a dark checkerboard, with everything outside the crop dimmed.
   - Four corner points can be dragged with mouse, pen or touch. A rule-of-thirds grid appears while adjusting.
   - With a corner focused, arrow keys move it by 1 px; hold Shift for 10 px.
   - The ratio lock is configured per profile (CaseCrop/Switch uses **Lock 5:8 cover ratio**, with exact integer multiples width = 5k, height = 8k).
   - **Reset to auto** restores the detected crop (and releases the ratio lock). **Use full image** selects the whole image.
   - Crop, ratio lock, output name and save state are independent for every tab.
5. **Crop & save image** renders the active tab's selected region at full source resolution and downloads it. There is no batch-save button; save each tab individually.
   - `The Legend of Zelda.jpg` → `The Legend of Zelda-cropped.jpg`
   - PNG, JPEG and WebP inputs keep their format; `.jpeg` stays `.jpeg`.
   - If the name already ends in `-cropped`, it is not duplicated.
   - JPEG is encoded at quality 0.94 with transparency flattened onto white; PNG keeps transparency; WebP quality 0.94.
   - A toast confirms the downloaded filename and final pixel size.

## UI states

- **Analyzing / Loading** (neutral spinner): the image is queued, being analyzed or re-decoding a cached source. Controls are disabled.
- **Cover detected** (green): auto crop trimmed something. Reset is disabled; Use full image and the corner handles are available.
- **Full image selected** (amber): no clear outer border was found (for example, a raw cover scan). Nothing is cropped.
- **Custom crop** (red): the crop differs from the auto result. Reset to auto and Use full image are available.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Page structure, inline SVG icons/illustration |
| `styles.css` | Responsive layout, landing page, tabs bar, editor, handles, overlays, toasts |
| `profiles.js` | Profile registry: detector options, feature flags, ratio lock and profile-specific copy |
| `detector.js` | Dependency-free cover-rectangle detector (browser + Node); platform features are opt-in options |
| `app.js` | Multi-file intake, tab and queue state, lazy source cache, canvas rendering, corner dragging, ratio lock, per-tab saving |
| `favicon.svg` | App icon |
| `tests/unit/` | Fast non-image unit tests (API validation, defaults, profile registry) |
| `tests/integration/detector-scenes.test.js` | Synthetic-image detector integration tests using `node:test` |
| `tests/integration/real-images.test.js` | Real-image regression tests driven by `tests/fixtures/manifest.json` |
| `tests/samples/README.md` | Local sample corpus workflow (`npm run samples:review`); sample images/baselines are ignored |
| `tests/review.html`, `tests/review.js` | Local crop review and baseline-acceptance page |
| `scripts/samples-server.mjs` | Local review server, baseline saver and fixture promoter |
| `scripts/test-samples.mjs` | Offline regression runner for saved local sample baselines |

## Tests

```bash
npm test               # run unit + integration tests
npm run test:unit      # fast non-image tests only
npm run test:integration # synthetic scenes + real-image fixtures
```

Image-processing tests live under `tests/integration/` so they can stay out of
fast unit/mutation runs. `tests/integration/detector-scenes.test.js` generates
synthetic scenes in memory (flat artwork, white studio packshot with clear
plastic rim, saturated label on a dark speckled backdrop, tight physical case
with glossy frame, a large image that exercises internal resampling, a dark
cover with near-black top/bottom artwork bands, a pale-topped pastel cover, a
physical case on a saturated wood-grain tabletop, and a monochrome manga-style
cover with a red Switch corner), checks the detected pixel rectangle, and covers
option overrides. `tests/integration/real-images.test.js` adds real-image
regression checks using small palette-quantised fixtures in `tests/fixtures/`
for `s-l1200.jpg`, `81sbng5Lr+L.jpg`, `91HlvESOlOS.jpg`, the Wanderer cover,
`Remothered-Broken-Porcelain`, `c94ww2yvpfse1.jpg`, `s-l960.jpg` (wooden
tabletop), Hyrule Warriors Definitive Edition (pale right/bottom artwork margins
on a white studio backdrop), Batman Legacy of the Dark Knight (already-cropped
Switch 2 label kept whole) and Kirby Star Allies (already-cropped low-resolution
cover with a pale bottom band kept whole), including full-bleed covers, bottom
artwork/logo preservation and Switch 2 red plastic-case label detection.
`tests/unit/` covers malformed input, generic detector defaults and the profile
registry without loading images.

For local full-resolution samples, put images into a per-profile folder such as `tests/samples/switch/` (ignored by git), run `npm run samples:review`, accept the crops that look right on the review page, and click **Save baselines**. Then `npm run test:samples` checks all profile folders offline. A **Promote to fixture** action can promote a reviewed sample into the committed `tests/fixtures/` manifest, including its profile id. See `tests/samples/README.md` for details.

## Notes & limitations

- The current **CaseCrop/Switch** profile is tuned for portrait Switch covers (roughly 5:8). It leans on colour and edges, so it works best when the printed art is more colourful/detailed than the plastic border and backdrop. Large hue-coherent tabletops such as wood grain are suppressed, but strongly patterned/striped backdrops, strongly tilted/perspective photos, or non-Switch aspect ratios may need a few corner drags — or **Use full image** / **Reset to auto** as a starting point.
- The detector core accepts profile options (`targetRatio`, `minRatio`, `maxRatio`, aspect/evidence weights and opt-in feature flags). Additional console profiles (DS, PS4, PS5, generic) can be added in `profiles.js` with their own ratio settings and feature modules.
- Results are deliberately snapped to the working copy (longest side 840 px) and mapped back to full-resolution pixel edges, so auto-crop precision is roughly ±1–3 source pixels for typical images. Manual corner adjustments and the final render are in full source pixels.
- Background analysis runs sequentially (one image at a time) with a small paint yield between images, so the active editor stays responsive. Up to 3 decoded images are cached; switching back to an evicted tab briefly shows **Loading image…** while it re-decodes.
- Limits: 100 megapixels and 16,384 px per side; PNG, JPEG and WebP only. HEIC and SVG are not supported.
- EXIF orientation is honoured where the browser decodes it (`createImageBitmap(..., { imageOrientation: 'from-image' })` with an `<img>` fallback).
- The page uses no network requests and works offline. It also works from `file://` in current Chrome, Firefox and Safari; serving over HTTP is recommended for consistent clipboard/EXIF behaviour.

## Tuning

All heuristic weights live in `DEFAULTS` at the top of `detector.js` (`targetRatio`, `minRatio`, `maxRatio`, `aspectWeight`, `areaWeight`, `evidenceWeight`, `lineWeight`, `cutPenalty`, `tinyTrim`, `edgeSnap`, `backdropSuppression`, `fullBleedBorder`, plus feature flags). `detectCover(imageData, options)` accepts overrides without mutating the defaults. The app passes the selected profile's `detector` object; tests do the same:

```js
const profile = CaseCropProfiles.get('switch');
CoverDetector.detectCover(imageData, profile.detector)
```

For quick experiments, pass overrides directly:

```js
CoverDetector.detectCover(imageData, { aspectWeight: 0.3 })
```

## License

MIT — see [LICENSE](LICENSE).
