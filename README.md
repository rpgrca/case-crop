# CaseCrop — Switch cover image cropper

A static, single-page web tool for turning photos and scans of Nintendo Switch game cases into clean cover-art images. Drop an image, let CaseCrop find the printed artwork, fine-tune the four corner points if needed, and save the crop as `name-cropped.ext`.

No build step, no dependencies, no backend. Images are processed entirely in the browser and never uploaded.

## Run it

Open `index.html` directly, or serve the folder locally:

```bash
python3 -m http.server 8080
# then open http://localhost:8080
```

Deploying is just copying these files to any static host (GitHub Pages, Netlify, Cloudflare Pages, S3, nginx…).

## How it works

1. **Drop, paste or browse** for a PNG, JPG or WebP image. Dragging anywhere on the page works, and so does dropping a new image while editing. Drag events are always cancelled on `dragenter`/`dragover`/`drop` (Firefox only delivers `drop` if `dragover` is cancelled), and the real `dataTransfer.files` payload — with an `items[].getAsFile()` fallback — is checked on drop. Chromium `Files`, Firefox `application/x-moz-file`, `text/uri-list`, empty/unfamiliar type lists, and items-only drops are recognised.
   - Some Linux/Firefox + Nautilus combinations deliver the drag events but expose no readable file at all on drop; in that case the page stays put, does not navigate away, and tells you the browser didn't expose the file. Use **browse**, paste, Chromium, or try Firefox on Windows/X11.
   - Supported desktop browsers: current Chrome/Chromium, Firefox and Safari. Standard file drops plus Firefox/Nautilus-style drag payloads (including items-only drops) were tested in Chromium and Firefox.
2. **Automatic crop** runs in the browser (`detector.js`):
   - Scores each pixel for artwork-ness (chroma, detail, edges).
   - Searches candidate rectangles from a coarse 2% grid, colour-edge peaks and content-step peaks, plus the bounding box of large blobs in a saturation mask.
   - Ranks rectangles by mean artwork saturation, boundary evidence, a 5:8 aspect prior, area and how little artwork is left outside — then refines each side at working-pixel resolution.
   - Boundary gating is conditional: outer-case rims are penalised when a boundary has both a crisp colour edge and a content step inside a neutral band, while dark or pale artwork edges (black margins, white-haired/pastel tops) keep their edge evidence.
   - A short outward snap recovers plain near-black artwork margins when a stronger printed edge lies just outside the chosen line.
   - Leaves clear/glossy plastic rims, outer case edges, shadows and studio backdrops outside the crop.
   - Flat, full-bleed cover scans are kept as the full image (no hairline trimming).
3. **Preview & adjust**:
   - The uploaded image is shown against a dark checkerboard, with everything outside the crop dimmed.
   - Four corner points can be dragged with mouse, pen or touch. A rule-of-thirds grid appears while adjusting.
   - With a corner focused, arrow keys move it by 1 px; hold Shift for 10 px.
   - **Lock 5:8 cover ratio** keeps the standard Switch cover proportions while dragging or nudging. Locked crops are exact integer multiples (width = 5k, height = 8k).
   - **Reset to auto** restores the detected crop (and releases the ratio lock). **Use full image** selects the whole image.
4. **Crop & save image** renders the selected region at full source resolution and downloads it.
   - `The Legend of Zelda.jpg` → `The Legend of Zelda-cropped.jpg`
   - PNG, JPEG and WebP inputs keep their format; `.jpeg` stays `.jpeg`.
   - If the name already ends in `-cropped`, it is not duplicated.
   - JPEG is encoded at quality 0.94 with transparency flattened onto white; PNG keeps transparency; WebP quality 0.94.
   - A toast confirms the downloaded filename and final pixel size.

## UI states

- **Cover detected** (green): auto crop trimmed something. Reset is disabled; Use full image and the corner handles are available.
- **Full image selected** (amber): no clear outer border was found (for example, a raw cover scan). Nothing is cropped.
- **Custom crop** (red): the crop differs from the auto result. Reset to auto and Use full image are available.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Page structure, inline SVG icons/illustration |
| `styles.css` | Responsive layout, landing page, editor, handles, overlays, toasts |
| `detector.js` | Dependency-free cover-rectangle detector (browser + Node) |
| `app.js` | File loading, UI state, canvas rendering, corner dragging, ratio lock, saving |
| `favicon.svg` | App icon |
| `tests/detector.test.js` | Synthetic-image detector tests using `node:test` |

## Tests

```bash
npm test        # or: node --test tests/
```

The tests generate seven synthetic scenes in memory (flat artwork, white studio packshot with clear plastic rim, saturated label on a dark speckled backdrop, tight physical case with glossy frame, a large image that exercises internal resampling, a dark cover with near-black top/bottom artwork bands, and a pale-topped pastel cover) and check the detected pixel rectangle.

## Notes & limitations

- The detector is a tuned heuristic aimed at **portrait Switch covers** (roughly 5:8). It leans on colour and edges, so it works best when the printed art is more colourful/detailed than the plastic border and backdrop. Clear plastic photographed over a busy wooden or patterned table, strongly tilted/perspective photos, or non-Switch aspect ratios may need a few corner drags — or **Use full image** / **Reset to auto** as a starting point.
- Results are deliberately snapped to the working copy (longest side 840 px) and mapped back to full-resolution pixel edges, so auto-crop precision is roughly ±1–3 source pixels for typical images. Manual corner adjustments and the final render are in full source pixels.
- Limits: 100 megapixels and 16,384 px per side; PNG, JPEG and WebP only. HEIC and SVG are not supported.
- EXIF orientation is honoured where the browser decodes it (`createImageBitmap(..., { imageOrientation: 'from-image' })` with an `<img>` fallback).
- The page uses no network requests and works offline. It also works from `file://` in current Chrome, Firefox and Safari; serving over HTTP is recommended for consistent clipboard/EXIF behaviour.

## Tuning

All heuristic weights live in `DEFAULTS` at the top of `detector.js` (`targetRatio`, `aspectWeight`, `areaWeight`, `evidenceWeight`, `cutPenalty`, `tinyTrim`, `edgeSnap`, …). `detectCover(imageData, options)` accepts overrides without mutating the defaults, which makes it easy to evaluate variants in tests or from the console:

```js
CoverDetector.detectCover(imageData, { aspectWeight: 0.3 })
```
