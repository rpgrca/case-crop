/*
 * CoverDetector — finds the printed cover rectangle inside a photo of a
 * game case, leaving the plastic border, shadows and backdrop outside the
 * crop. Platform-specific colour/logo clues are enabled by profiles.
 *
 * Strategy
 *   1. Rate every pixel for "artwork-ness" (chroma, local detail, edges).
 *   2. Candidate edges come from a coarse grid plus edge/content-step peaks.
 *   3. Extra seed: union bounding box of large blobs in a saturation mask
 *      (great for colourful covers on black, speckled or neutral backdrops).
 *   4. A large, hue-coherent, textured border backdrop such as a wooden
 *      tabletop is masked out so it cannot outrank the printed cover.
 *   5. Red-pixel clustering finds the Switch corner logo/banner and anchors
 *      the top-left corner to the printed artwork edge.
 *   6. A red plastic case rim is masked as backdrop; on Switch 2 covers the
 *      pure-red full-width top banner plus the rim's inner edge give the label
 *      bounds directly.
 *   7. Score rectangles by mean artwork saturation, boundary evidence, a 5:8
 *      aspect prior and area, then refine each side to working-pixel accuracy.
 *
 * Pure, dependency-free JavaScript. Works in the browser
 * (window.CoverDetector) and in Node (require('./detector.js')) for tests.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CoverDetector = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DEFAULTS = {
    maxDim: 840,         // longest side of the internal working copy
    targetRatio: 0.625,  // 5:8, standard digital Switch cover art
    fullPrior: 0.04,     // small bonus for "no crop needed"
    evidenceWeight: 0.25,
    lineWeight: 0.3,     // continuous-edge support along each cropped side
    cutPenalty: 0.6,
    areaWeight: 0.25,
    aspectWeight: 0.4,
    aspectSigma: 0.2,
    minSideFraction: 0.2,
    tinyTrim: 0.012,     // insets smaller than this on every side -> no crop
    edgeSnap: 0.028,     // bleed-to-edge snap tolerance
    minRatio: 0.42,      // allowed crop aspect-ratio range
    maxRatio: 1.08,
    profileId: 'generic',
    // Suppress large, hue-coherent, textured border backdrops (e.g. wood tables).
    backdropSuppression: true,
    fullBleedBorder: true, // keep artwork already flush on all four sides
    // Optional platform features; profiles opt into these explicitly.
    switchRedLogoAnchor: false,
    switch2RedBanner: false,
    redPlasticFrame: false
  };

  function clamp(value, min, max) {
    return value < min ? min : value > max ? max : value;
  }

  function clamp01(value) {
    return value < 0 ? 0 : value > 1 ? 1 : value;
  }

  function round4(v) {
    return Math.round(v * 10000) / 10000;
  }

  /* Box blur with replicated edges. Separable and O(N). */
  function boxBlur(src, w, h, radius) {
    var n = w * h;
    var tmp = new Float32Array(n);
    var dst = new Float32Array(n);
    var span = radius * 2 + 1;
    var x, y, sum, i;

    for (y = 0; y < h; y++) {
      var row = y * w;
      sum = 0;
      for (i = -radius; i <= radius; i++) sum += src[row + clamp(i, 0, w - 1)];
      for (x = 0; x < w; x++) {
        tmp[row + x] = sum / span;
        sum += src[row + clamp(x + radius + 1, 0, w - 1)] -
               src[row + clamp(x - radius, 0, w - 1)];
      }
    }

    for (x = 0; x < w; x++) {
      sum = 0;
      for (i = -radius; i <= radius; i++) sum += tmp[clamp(i, 0, h - 1) * w + x];
      for (y = 0; y < h; y++) {
        dst[y * w + x] = sum / span;
        sum += tmp[clamp(y + radius + 1, 0, h - 1) * w + x] -
               tmp[clamp(y - radius, 0, h - 1) * w + x];
      }
    }
    return dst;
  }

  /* Summed-area table with a zero border: (w+1) * (h+1). */
  function buildIntegral(map, w, h) {
    var stride = w + 1;
    var integral = new Float64Array(stride * (h + 1));
    for (var y = 0; y < h; y++) {
      var rowSum = 0;
      var srcRow = y * w;
      var prevRow = y * stride;
      var nextRow = (y + 1) * stride;
      for (var x = 0; x < w; x++) {
        rowSum += map[srcRow + x];
        integral[nextRow + x + 1] = integral[prevRow + x + 1] + rowSum;
      }
    }
    return integral;
  }

  function rectSum(integral, stride, x0, y0, x1, y1) {
    return integral[y1 * stride + x1] -
           integral[y0 * stride + x1] -
           integral[y1 * stride + x0] +
           integral[y0 * stride + x0];
  }

  function rectMean(integral, stride, x0, y0, x1, y1) {
    var area = (x1 - x0) * (y1 - y0);
    if (area <= 0) return 0;
    return rectSum(integral, stride, x0, y0, x1, y1) / area;
  }

  /* Bilinear resample of RGBA data. The app pre-scales to a small working
   * copy, so this is only used when the detector is called with a big image. */
  function resample(image, targetW, targetH) {
    var sw = image.width, sh = image.height, sd = image.data;
    var out = new Uint8ClampedArray(targetW * targetH * 4);
    var scaleX = sw / targetW, scaleY = sh / targetH;
    for (var y = 0; y < targetH; y++) {
      var fy = (y + 0.5) * scaleY - 0.5;
      var y0 = clamp(Math.floor(fy), 0, sh - 1);
      var y1 = clamp(y0 + 1, 0, sh - 1);
      var wy = clamp(fy - y0, 0, 1);
      for (var x = 0; x < targetW; x++) {
        var fx = (x + 0.5) * scaleX - 0.5;
        var x0 = clamp(Math.floor(fx), 0, sw - 1);
        var x1 = clamp(x0 + 1, 0, sw - 1);
        var wx = clamp(fx - x0, 0, 1);
        var di = (y * targetW + x) * 4;
        var i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4;
        var i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
        for (var c = 0; c < 4; c++) {
          var top = sd[i00 + c] + (sd[i10 + c] - sd[i00 + c]) * wx;
          var bottom = sd[i01 + c] + (sd[i11 + c] - sd[i01 + c]) * wx;
          out[di + c] = Math.round(top + (bottom - top) * wy);
        }
      }
    }
    return { data: out, width: targetW, height: targetH };
  }

  function normalizeInput(input, maxDim) {
    if (!input || !input.data || !input.width || !input.height) {
      throw new Error('detectCover expects an ImageData-like object.');
    }
    var w = input.width | 0, h = input.height | 0;
    if (input.data.length < w * h * 4) {
      throw new Error('Image data is smaller than width * height * 4.');
    }
    var longest = Math.max(w, h);
    if (longest > maxDim) {
      var scale = maxDim / longest;
      var tw = Math.max(16, Math.round(w * scale));
      var th = Math.max(16, Math.round(h * scale));
      return resample(input, tw, th);
    }
    return { data: input.data, width: w, height: h };
  }

  function smoothProfile(profile, length) {
    var out = new Float32Array(length);
    for (var i = 0; i < length; i++) {
      var a = profile[Math.max(0, i - 1)];
      var b = profile[i];
      var c = profile[Math.min(length - 1, i + 1)];
      out[i] = (a + 2 * b + c) * 0.25;
    }
    return out;
  }

  /* Local maxima inside [lo, hi], strongest first, with non-max suppression. */
  function pickPeaks(profile, length, lo, hi, maxCount, nmsRadius, minValue) {
    var peaks = [];
    lo = Math.max(1, Math.round(lo));
    hi = Math.min(length - 1, Math.round(hi));
    for (var i = lo; i <= hi; i++) {
      var value = profile[i];
      if (value < minValue) continue;
      if (value >= profile[i - 1] && value >= profile[i + 1] &&
          (value > profile[i - 1] || value >= profile[i + 1])) {
        peaks.push({ pos: i, value: value });
      }
    }
    peaks.sort(function (a, b) { return b.value - a.value; });
    var accepted = [];
    for (var p = 0; p < peaks.length && accepted.length < maxCount; p++) {
      var candidate = peaks[p];
      var tooClose = false;
      for (var a = 0; a < accepted.length; a++) {
        if (Math.abs(accepted[a].pos - candidate.pos) < nmsRadius) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) accepted.push(candidate);
    }
    return accepted;
  }

  /* Positions where the averaged content level rises (low side) or falls
   * (high side), i.e. roughly where artwork gives way to plastic/backdrop. */
  function pickContentSteps(profile, axisLen, side, win, maxCount) {
    var prefix = new Float64Array(axisLen + 1);
    for (var i = 0; i < axisLen; i++) prefix[i + 1] = prefix[i] + profile[i];
    var results = [];
    var zoneLo = side === 'low' ? 1 : Math.floor(axisLen * 0.58);
    var zoneHi = side === 'low' ? Math.floor(axisLen * 0.42) : axisLen - 1;
    var lo = Math.max(win + 1, zoneLo);
    var hi = Math.min(axisLen - win - 1, zoneHi);
    for (var k = lo; k <= hi; k++) {
      var before = (prefix[k] - prefix[k - win]) / win;
      var after = (prefix[k + win] - prefix[k]) / win;
      var jump = after - before;
      if (side === 'low' ? jump < 0.05 : jump > -0.05) continue;
      if (Math.max(after, before) < 0.28) continue;
      results.push({ pos: k, jump: Math.abs(jump) });
    }
    results.sort(function (a, b) { return b.jump - a.jump; });
    var accepted = [];
    var radius = Math.max(4, win * 2);
    for (var r = 0; r < results.length && accepted.length < maxCount; r++) {
      var ok = true;
      for (var a = 0; a < accepted.length; a++) {
        if (Math.abs(accepted[a].pos - results[r].pos) < radius) {
          ok = false;
          break;
        }
      }
      if (ok) accepted.push(results[r]);
    }
    return accepted;
  }

  function uniqueSorted(values) {
    values.sort(function (a, b) { return a - b; });
    var out = [];
    for (var i = 0; i < values.length; i++) {
      if (i === 0 || values[i] !== values[i - 1]) out.push(values[i]);
    }
    return out;
  }

  /* Uniform 2% grid over the plausible border zone. The search is later
   * refined to single working pixels, so the grid only has to land in the
   * right basin. */
  function buildCoarsePositions(axisLen, side) {
    var low = side === 'low';
    var border = low ? 0 : axisLen;
    var gridStep = Math.max(4, Math.round(0.02 * axisLen));
    var positions = [border];
    var p;
    if (low) {
      for (p = gridStep; p <= Math.floor(0.42 * axisLen); p += gridStep) positions.push(p);
    } else {
      for (p = axisLen - gridStep; p >= Math.ceil(0.58 * axisLen); p -= gridStep) positions.push(p);
    }
    return { positions: positions, gridStep: gridStep };
  }

  function addEvidencePositions(base, edgeProfile, contentProfile, axisLen, side) {
    var low = side === 'low';
    var lo = low ? 1 : Math.ceil(axisLen * 0.58);
    var hi = low ? Math.floor(axisLen * 0.42) : axisLen - 1;
    var nms = Math.max(2, Math.round(0.006 * axisLen));
    var smoothed = smoothProfile(edgeProfile, axisLen + 1);
    var peaks = pickPeaks(smoothed, axisLen + 1, lo, hi, 8, nms, 0.006);
    var win = Math.max(2, Math.round(0.012 * axisLen));
    var steps = pickContentSteps(contentProfile, axisLen, side, win, 4);
    var extra = [];
    for (var s = 0; s < steps.length; s++) extra.push(steps[s].pos);
    for (var e = 0; e < peaks.length; e++) extra.push(peaks[e].pos);
    return uniqueSorted(base.concat(extra));
  }

  /**
   * Detect the printed cover rectangle.
   *
   * @param {{data: ArrayLike<number>, width: number, height: number}} imageData
   * @param {object} [options] Optional overrides of DEFAULTS (used by tests).
   * @returns {{
   *   crop: {x: number, y: number, width: number, height: number},
   *   trimmed: {left: number, top: number, right: number, bottom: number},
   *   isFull: boolean,
   *   score: number,
   *   fullScore: number,
   *   work: {width: number, height: number},
   *   debug: object
   * }}
   *   crop and trimmed are fractions (0..1) of the image width/height.
   */
  function detectCover(imageData, options) {
    var opts = {};
    for (var key in DEFAULTS) opts[key] = DEFAULTS[key];
    if (options) {
      for (var k in options) {
        if (Object.prototype.hasOwnProperty.call(options, k) && options[k] != null) {
          opts[k] = options[k];
        }
      }
    }

    var img = normalizeInput(imageData, opts.maxDim);
    var data = img.data, w = img.width, h = img.height;
    var N = w * h, i, x, y;

    /* ---------- 1. Colour features -------------------------------------- */
    var R = new Float32Array(N), G = new Float32Array(N), B = new Float32Array(N);
    var sat = new Float32Array(N), luma = new Float32Array(N);

    for (i = 0; i < N; i++) {
      var o = i * 4;
      var alpha = data[o + 3] / 255;
      var r = data[o] * alpha + 255 * (1 - alpha); // transparency reads as white
      var g = data[o + 1] * alpha + 255 * (1 - alpha);
      var b = data[o + 2] * alpha + 255 * (1 - alpha);
      R[i] = r; G[i] = g; B[i] = b;
      var mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
      var mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      // Normalise chroma with a floor so JPEG noise in near-black areas does
      // not look like vivid artwork.
      sat[i] = mx > 0 ? (mx - mn) / Math.max(mx, 72) : 0;
      luma[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    }

    var luma2 = new Float32Array(N);
    for (i = 0; i < N; i++) luma2[i] = luma[i] * luma[i];

    var meanY = boxBlur(luma, w, h, 2);
    var meanY2 = boxBlur(luma2, w, h, 2);
    var localStd = new Float32Array(N);
    for (i = 0; i < N; i++) {
      localStd[i] = Math.sqrt(Math.max(0, meanY2[i] - meanY[i] * meanY[i]));
    }

    var gradX = new Float32Array(N), gradY = new Float32Array(N);
    for (y = 0; y < h; y++) {
      var row = y * w;
      var yu = y > 0 ? y - 1 : 0, yd = y < h - 1 ? y + 1 : h - 1;
      for (x = 0; x < w; x++) {
        var xl = x > 0 ? x - 1 : 0, xr = x < w - 1 ? x + 1 : w - 1;
        gradX[row + x] = (luma[row + xr] - luma[row + xl]) * 0.5;
        gradY[row + x] = (luma[yd * w + x] - luma[yu * w + x]) * 0.5;
      }
    }
    var gradMag = new Float32Array(N);
    for (i = 0; i < N; i++) {
      gradMag[i] = Math.sqrt(gradX[i] * gradX[i] + gradY[i] * gradY[i]);
    }
    var meanGrad = boxBlur(gradMag, w, h, 1);
    var meanSat = boxBlur(sat, w, h, 2);

    /* A large, coherently coloured, textured backdrop connected to the image
     * borders (for example a wooden tabletop) is not artwork. Mask it out so
     * its saturation and grain do not compete with the printed cover. The
     * border must be strongly hue-coherent and saturated, and the masked
     * region must be textured and leave most of the image visible; ordinary
     * neutral studio packshots and multicoloured full-bleed covers stay
     * untouched. */
    var backdropMask = (function () {
      if (!opts.backdropSuppression) return null;
      var ring = Math.max(2, Math.round(Math.min(w, h) * 0.025));
      var sumW = 0, sumX = 0, sumY = 0, borderCount = 0;
      var x, y, i;
      for (y = 0; y < h; y++) {
        var topOrBottom = y < ring || y >= h - ring;
        for (x = 0; x < w; x++) {
          if (!topOrBottom && x >= ring && x < w - ring) continue;
          borderCount++;
          var idx = y * w + x;
          if (sat[idx] < 0.12) continue;
          var br = R[idx], bg = G[idx], bb = B[idx];
          var bhx = br - 0.5 * (bg + bb);
          var bhy = 0.8660254 * (bg - bb);
          var bmag = Math.sqrt(bhx * bhx + bhy * bhy);
          if (bmag < 1e-6) continue;
          var weight = sat[idx];
          sumW += weight;
          sumX += (bhx / bmag) * weight;
          sumY += (bhy / bmag) * weight;
        }
      }
      if (borderCount === 0 || sumW === 0) return null;
      var borderSat = sumW / borderCount;
      var resultant = Math.sqrt(sumX * sumX + sumY * sumY);
      var coherence = resultant / sumW;
      if (borderSat < 0.32 || coherence < 0.92) return null;
      var mx = sumX / resultant, my = sumY / resultant;
      var similar = new Uint8Array(N);
      for (i = 0; i < N; i++) {
        if (sat[i] < 0.16) continue;
        var sr = R[i], sg = G[i], sb = B[i];
        var shx = sr - 0.5 * (sg + sb);
        var shy = 0.8660254 * (sg - sb);
        var smag = Math.sqrt(shx * shx + shy * shy);
        if (smag < 1e-6) continue;
        if ((shx / smag) * mx + (shy / smag) * my > 0.866) similar[i] = 1;
      }
      var mask = new Uint8Array(N);
      var stack = new Int32Array(N);
      var sp = 0;
      function seed(idx) {
        if (similar[idx] && !mask[idx]) { mask[idx] = 1; stack[sp++] = idx; }
      }
      for (y = 0; y < h; y++) {
        var edgeY = y < ring || y >= h - ring;
        for (x = 0; x < w; x++) {
          if (!edgeY && x >= ring && x < w - ring) continue;
          seed(y * w + x);
        }
      }
      var area = 0, texture = 0;
      while (sp > 0) {
        var cur = stack[--sp];
        area++;
        texture += localStd[cur];
        var px = cur % w, py = (cur / w) | 0;
        var nb;
        if (px > 0) { nb = cur - 1; if (similar[nb] && !mask[nb]) { mask[nb] = 1; stack[sp++] = nb; } }
        if (px < w - 1) { nb = cur + 1; if (similar[nb] && !mask[nb]) { mask[nb] = 1; stack[sp++] = nb; } }
        if (py > 0) { nb = cur - w; if (similar[nb] && !mask[nb]) { mask[nb] = 1; stack[sp++] = nb; } }
        if (py < h - 1) { nb = cur + w; if (similar[nb] && !mask[nb]) { mask[nb] = 1; stack[sp++] = nb; } }
      }
      var frac = area / N;
      var meanTexture = area > 0 ? texture / area : 0;
      if (frac < 0.06 || frac > 0.72 || meanTexture < 0.015) return null;
      var sideTop = 0, sideBottom = 0, sideLeft = 0, sideRight = 0;
      for (x = 0; x < w; x++) {
        if (mask[x]) sideTop++;
        if (mask[(h - 1) * w + x]) sideBottom++;
      }
      for (y = 0; y < h; y++) {
        if (mask[y * w]) sideLeft++;
        if (mask[y * w + w - 1]) sideRight++;
      }
      var coveredSides = 0;
      if (sideTop / w >= 0.2) coveredSides++;
      if (sideBottom / w >= 0.2) coveredSides++;
      if (sideLeft / h >= 0.2) coveredSides++;
      if (sideRight / h >= 0.2) coveredSides++;
      if (coveredSides < 3) return null;
      return {
        mask: mask,
        pixels: area,
        fraction: round4(frac),
        coherence: round4(coherence),
        borderSat: round4(borderSat)
      };
    })();

    /* A red plastic case forms a broad, low-fill frame of slightly pinker red
     * around the printed label. Treat that frame as non-artwork backdrop. */
    var plasticFrame = !opts.redPlasticFrame ? null : (function () {
      var mask = new Uint8Array(N);
      for (var pi = 0; pi < N; pi++) {
        var pr = R[pi], pg = G[pi], pb = B[pi];
        if (pr > 120 && pg > 0.14 * pr && pg < 0.32 * pr &&
            pb > 0.15 * pr && pb < 0.35 * pr && Math.abs(pg - pb) < 0.09 * pr) {
          mask[pi] = 1;
        }
      }
      var seen = new Uint8Array(N);
      var stack = new Int32Array(N);
      var comp = new Int32Array(N);
      var frame = null;
      for (var start = 0; start < N; start++) {
        if (!mask[start] || seen[start]) continue;
        var sp = 0, cn = 0;
        stack[sp++] = start;
        seen[start] = 1;
        var l = w, r = -1, t = h, bt = -1;
        while (sp > 0) {
          var idx = stack[--sp];
          comp[cn++] = idx;
          var px = idx % w, py = (idx / w) | 0;
          if (px < l) l = px;
          if (px > r) r = px;
          if (py < t) t = py;
          if (py > bt) bt = py;
          var nb;
          if (px > 0) { nb = idx - 1; if (!seen[nb] && mask[nb]) { seen[nb] = 1; stack[sp++] = nb; } }
          if (px < w - 1) { nb = idx + 1; if (!seen[nb] && mask[nb]) { seen[nb] = 1; stack[sp++] = nb; } }
          if (py > 0) { nb = idx - w; if (!seen[nb] && mask[nb]) { seen[nb] = 1; stack[sp++] = nb; } }
          if (py < h - 1) { nb = idx + w; if (!seen[nb] && mask[nb]) { seen[nb] = 1; stack[sp++] = nb; } }
        }
        var bw = r - l + 1, bh = bt - t + 1;
        if (cn >= N * 0.015 && bw >= w * 0.85 && bh >= h * 0.85 &&
            cn / (bw * bh) <= 0.35) {
          if (!frame) frame = new Uint8Array(N);
          for (var ci = 0; ci < cn; ci++) frame[comp[ci]] = 1;
        }
      }
      if (!frame) return null;
      // Find the inner opening of the frame (top/bottom/right; left may be open).
      var cx0 = Math.floor(w * 0.2), cx1 = Math.ceil(w * 0.8);
      var cy0 = Math.floor(h * 0.2), cy1 = Math.ceil(h * 0.8);
      var spanX = Math.max(1, cx1 - cx0), spanY = Math.max(1, cy1 - cy0);
      function rowHeavy(y) {
        var count = 0;
        for (var xx = cx0; xx < cx1; xx++) if (frame[y * w + xx]) count++;
        return count > spanX * 0.5;
      }
      function colHeavy(x) {
        var count = 0;
        for (var yy = cy0; yy < cy1; yy++) if (frame[yy * w + x]) count++;
        return count > spanY * 0.5;
      }
      var top = null, bottom = null, right = null, left = null, y, x;
      var started = false;
      for (y = 0; y < h; y++) {
        var rh = rowHeavy(y);
        if (rh) started = true;
        else if (started) { top = y; break; }
      }
      started = false;
      for (y = h - 1; y >= 0; y--) {
        var rb = rowHeavy(y);
        if (rb) started = true;
        else if (started) { bottom = y + 1; break; }
      }
      started = false;
      for (x = w - 1; x >= 0; x--) {
        var cr = colHeavy(x);
        if (cr) started = true;
        else if (started) { right = x + 1; break; }
      }
      started = false;
      for (x = 0; x < w; x++) {
        var cl = colHeavy(x);
        if (cl) started = true;
        else if (started) { left = x; break; }
      }
      return { mask: frame, top: top, bottom: bottom, left: left, right: right };
    })();

    /* Strong red pixels mark the Nintendo Switch corner logo/banner. Its
     * top-left corner sits on the printed artwork's top-left corner. */
    var switchAnchor = !opts.switchRedLogoAnchor ? null : (function () {
      var mask = new Uint8Array(N);
      for (var ai = 0; ai < N; ai++) {
        var ar = R[ai], ag = G[ai], ab = B[ai];
        if (ar > 85 && ar > ag * 1.6 + 8 && ar > ab * 1.35 + 5 && ag < 130) mask[ai] = 1;
      }
      var seen = new Uint8Array(N);
      var stack = new Int32Array(N);
      var minArea = Math.max(24, Math.floor(N * 0.0015));
      var best = null, bestRank = Infinity;
      for (var start = 0; start < N; start++) {
        if (!mask[start] || seen[start]) continue;
        var sp = 0;
        stack[sp++] = start;
        seen[start] = 1;
        var area = 0, l = w, r = -1, t = h, bt = -1;
        while (sp > 0) {
          var idx = stack[--sp];
          var px = idx % w, py = (idx / w) | 0;
          area++;
          if (px < l) l = px;
          if (px > r) r = px;
          if (py < t) t = py;
          if (py > bt) bt = py;
          var nb;
          if (px > 0) { nb = idx - 1; if (!seen[nb] && mask[nb]) { seen[nb] = 1; stack[sp++] = nb; } }
          if (px < w - 1) { nb = idx + 1; if (!seen[nb] && mask[nb]) { seen[nb] = 1; stack[sp++] = nb; } }
          if (py > 0) { nb = idx - w; if (!seen[nb] && mask[nb]) { seen[nb] = 1; stack[sp++] = nb; } }
          if (py < h - 1) { nb = idx + w; if (!seen[nb] && mask[nb]) { seen[nb] = 1; stack[sp++] = nb; } }
        }
        if (area < minArea || area > N * 0.25) continue;
        var bw = r - l + 1, bh = bt - t + 1;
        var fill = area / (bw * bh);
        var aspect = bw / bh;
        if (fill < 0.33 || aspect < 0.42 || aspect > 9) continue;
        if (l > w * 0.4 || t > h * 0.35) continue;
        var rank = (t / h) * 1.6 + (l / w) + Math.abs(Math.log(aspect)) * 0.06;
        if (rank < bestRank) {
          bestRank = rank;
          best = { x0: l, y0: t, x1: r + 1, y1: bt + 1, area: area, fill: fill, aspect: aspect };
        }
      }
      return best;
    })();

    /* The Switch 2 top banner is a wide, solid, pure-red band across the full
     * width of the printed label. It is much more saturated than the red
     * plastic case, so its bounding box gives the label's top and side edges. */
    var switchBanner = !opts.switch2RedBanner ? null : (function () {
      var mask = new Uint8Array(N);
      for (var bi = 0; bi < N; bi++) {
        var br = R[bi], bg = G[bi], bb = B[bi];
        if (br > 150 && bg < 0.15 * br && bb < 0.28 * br) mask[bi] = 1;
      }
      var seen = new Uint8Array(N);
      var stack = new Int32Array(N);
      var minArea = Math.max(24, Math.floor(N * 0.008));
      var best = null, bestArea = 0;
      for (var start = 0; start < N; start++) {
        if (!mask[start] || seen[start]) continue;
        var sp = 0;
        stack[sp++] = start;
        seen[start] = 1;
        var area = 0, l = w, r = -1, t = h, bt = -1;
        while (sp > 0) {
          var idx = stack[--sp];
          var px = idx % w, py = (idx / w) | 0;
          area++;
          if (px < l) l = px;
          if (px > r) r = px;
          if (py < t) t = py;
          if (py > bt) bt = py;
          var nb;
          if (px > 0) { nb = idx - 1; if (!seen[nb] && mask[nb]) { seen[nb] = 1; stack[sp++] = nb; } }
          if (px < w - 1) { nb = idx + 1; if (!seen[nb] && mask[nb]) { seen[nb] = 1; stack[sp++] = nb; } }
          if (py > 0) { nb = idx - w; if (!seen[nb] && mask[nb]) { seen[nb] = 1; stack[sp++] = nb; } }
          if (py < h - 1) { nb = idx + w; if (!seen[nb] && mask[nb]) { seen[nb] = 1; stack[sp++] = nb; } }
        }
        if (area < minArea) continue;
        var bw = r - l + 1, bh = bt - t + 1;
        var fill = area / (bw * bh);
        var aspect = bw / bh;
        if (fill < 0.45 || aspect < 1.8 || aspect > 12) continue;
        if (t > h * 0.35 || l > w * 0.45 || bw < w * 0.25) continue;
        if (area > bestArea) {
          bestArea = area;
          best = { x0: l, y0: t, x1: r + 1, y1: bt + 1, area: area, fill: fill, aspect: aspect };
        }
      }
      // Some Switch 2 print sheets use the same red for the label banner and
      // the plastic rim, so the regular pure-red mask merges them into one
      // border-spanning component. Fall back to a brighter-red component that
      // isolates the top banner, then find the label's bottom edge at the top
      // of the red plastic rim.
      if (!plasticFrame) {
        var brightMask = new Uint8Array(N);
        for (var bi = 0; bi < N; bi++) {
          if (R[bi] > 225 && G[bi] < 0.15 * R[bi] && B[bi] < 0.28 * R[bi]) brightMask[bi] = 1;
        }
        var seenBright = new Uint8Array(N);
        var stackBright = new Int32Array(N);
        var minBrightArea = Math.max(24, Math.floor(N * 0.008));
        var brightBest = null, brightBestArea = 0;
        for (var startB = 0; startB < N; startB++) {
          if (!brightMask[startB] || seenBright[startB]) continue;
          var spB = 0;
          stackBright[spB++] = startB;
          seenBright[startB] = 1;
          var areaB = 0, lB = w, rB = -1, tB = h, btB = -1;
          while (spB > 0) {
            var idxB = stackBright[--spB];
            var pxB = idxB % w, pyB = (idxB / w) | 0;
            areaB++;
            if (pxB < lB) lB = pxB;
            if (pxB > rB) rB = pxB;
            if (pyB < tB) tB = pyB;
            if (pyB > btB) btB = pyB;
            var nbB;
            if (pxB > 0) { nbB = idxB - 1; if (!seenBright[nbB] && brightMask[nbB]) { seenBright[nbB] = 1; stackBright[spB++] = nbB; } }
            if (pxB < w - 1) { nbB = idxB + 1; if (!seenBright[nbB] && brightMask[nbB]) { seenBright[nbB] = 1; stackBright[spB++] = nbB; } }
            if (pyB > 0) { nbB = idxB - w; if (!seenBright[nbB] && brightMask[nbB]) { seenBright[nbB] = 1; stackBright[spB++] = nbB; } }
            if (pyB < h - 1) { nbB = idxB + w; if (!seenBright[nbB] && brightMask[nbB]) { seenBright[nbB] = 1; stackBright[spB++] = nbB; } }
          }
          if (areaB < minBrightArea) continue;
          var bwB = rB - lB + 1, bhB = btB - tB + 1;
          var fillB = areaB / (bwB * bhB);
          var aspectB = bwB / bhB;
          if (fillB < 0.45 || aspectB < 1.8 || aspectB > 12) continue;
          if (tB > h * 0.25 || lB > w * 0.45 || bwB < w * 0.3) continue;
          if (areaB > brightBestArea) {
            brightBestArea = areaB;
            brightBest = { x0: lB, y0: tB, x1: rB + 1, y1: btB + 1, area: areaB, fill: fillB, aspect: aspectB };
          }
        }
        if (brightBest) {
          var scanY = h - 1;
          var spanB = brightBest.x1 - brightBest.x0;
          while (scanY >= 0) {
            var redCount = 0;
            var rowBase = scanY * w;
            for (var sxB = brightBest.x0; sxB < brightBest.x1; sxB++) {
              var idxR = rowBase + sxB;
              if (R[idxR] > 110 && R[idxR] > G[idxR] * 1.45 && R[idxR] > B[idxR] * 1.3) redCount++;
            }
            if (redCount / spanB >= 0.5) scanY--;
            else break;
          }
          var bottomB = scanY + 1;
          var rimThickness = h - bottomB;
          var fwB = brightBest.x1 - brightBest.x0;
          var fhB = bottomB - brightBest.y0;
          if (rimThickness >= Math.max(2, Math.round(h * 0.01)) &&
              fhB > h * 0.35 && fwB > w * 0.35) {
            var ratioB = fwB / fhB;
            if (ratioB >= opts.minRatio && ratioB <= opts.maxRatio) {
              brightBest.y1 = bottomB;
              brightBest.fullLabel = true;
              return brightBest;
            }
          }
        }
      }
      if (best && best.x0 <= w * 0.015 && best.x1 >= w * 0.985 &&
          best.y0 <= h * 0.015 && best.y1 >= h * 0.04 && best.y1 <= h * 0.35 &&
          best.aspect >= 4) {
        best.fullLabelSheet = true;
      }
      return best;
    })();

    // Content = colourful and/or detailed: used to locate boundaries.
    var content = new Float32Array(N);
    // Art score = mainly chroma: used to compare whole rectangles. Clear
    // plastic and neutral backdrops score low even when they have highlights.
    var artMap = new Float32Array(N);
    for (i = 0; i < N; i++) {
      if ((plasticFrame && plasticFrame.mask[i]) || (backdropMask && backdropMask.mask[i])) {
        meanSat[i] = 0;
        content[i] = 0;
        artMap[i] = 0;
        continue;
      }
      var cSat = clamp01(meanSat[i] / 0.24);
      var cTex = clamp01(localStd[i] / 0.085);
      var cGrad = clamp01(meanGrad[i] / 0.06);
      content[i] = clamp01(0.60 * cSat + 0.22 * cTex + 0.18 * cGrad);
      artMap[i] = clamp01((meanSat[i] - 0.065) / 0.27);
    }

    // Images that already are printed cover art usually have colourful,
    // varied artwork along all four borders rather than a neutral plastic rim
    // or a hue-coherent tabletop. Preserve them whole even when a pale band at
    // one edge would otherwise make a tighter inner rectangle score higher.
    var fullBleedCover = null;
    if (opts.fullBleedBorder) {
      var artRing = Math.max(2, Math.round(Math.min(w, h) * 0.02));
      var ringN = 0, ringArt = 0, ringLow = 0;
      var sideArt = [0, 0, 0, 0];
      var hueW = 0, hueX = 0, hueY = 0;
      var ry, rx, ri;
      function addRingPixel(ix, side) {
        ringN++;
        var av = artMap[ix];
        ringArt += av;
        if (av < 0.1) ringLow++;
        sideArt[side] += av;
        var rr = R[ix], gg = G[ix], bb = B[ix];
        var hx = rr - 0.5 * (gg + bb);
        var hy = 0.8660254 * (gg - bb);
        var mag = Math.sqrt(hx * hx + hy * hy);
        if (sat[ix] >= 0.12 && mag > 1e-6) {
          var ww = sat[ix];
          hueW += ww;
          hueX += (hx / mag) * ww;
          hueY += (hy / mag) * ww;
        }
      }
      for (ry = 0; ry < h; ry++) {
        var inTopBottom = ry < artRing || ry >= h - artRing;
        for (rx = 0; rx < w; rx++) {
          if (inTopBottom) {
            addRingPixel(ry * w + rx, ry < artRing ? 0 : 1);
          } else if (rx < artRing) {
            addRingPixel(ry * w + rx, 2);
          } else if (rx >= w - artRing) {
            addRingPixel(ry * w + rx, 3);
          }
        }
      }
      if (ringN > 0 && hueW > 0) {
        var borderArt = ringArt / ringN;
        var lowArtFrac = ringLow / ringN;
        var hueCoherence = Math.sqrt(hueX * hueX + hueY * hueY) / hueW;
        var topMean = sideArt[0] / (w * artRing);
        var bottomMean = sideArt[1] / (w * artRing);
        var leftMean = sideArt[2] / (h * artRing);
        var rightMean = sideArt[3] / (h * artRing);
        var minSide = Math.min(topMean, bottomMean, leftMean, rightMean);
        var imgRatio = w / h;
        if (borderArt >= 0.35 && lowArtFrac <= 0.35 && hueCoherence <= 0.75 &&
            minSide >= 0.2 && imgRatio >= opts.targetRatio * 0.7 &&
            imgRatio <= opts.targetRatio * 1.5) {
          fullBleedCover = {
            borderArt: round4(borderArt),
            lowArtFraction: round4(lowArtFrac),
            hueCoherence: round4(hueCoherence),
            minSide: round4(minSide),
            aspect: round4(imgRatio)
          };
        }
      }
    }

    var stride = w + 1;
    var cInt = buildIntegral(content, w, h);
    var artInt = buildIntegral(artMap, w, h);
    var satInt = buildIntegral(meanSat, w, h);
    var lumaInt = buildIntegral(luma, w, h);
    var rInt = buildIntegral(R, w, h);
    var gInt = buildIntegral(G, w, h);
    var bInt = buildIntegral(B, w, h);
    var totalArt = artInt[h * stride + w];

    var bandTop = Math.round(h * 0.12), bandBottom = Math.round(h * 0.88);
    var bandLeft = Math.round(w * 0.12), bandRight = Math.round(w * 0.88);
    var bandH = Math.max(1, bandBottom - bandTop);
    var bandW = Math.max(1, bandRight - bandLeft);

    /* ---------- 2. Colour edges between adjacent pixels ------------------- */
    // edgeX[k, y]: boundary between columns k-1 and k; edgeY[k, x]: rows k-1/k.
    var edgeX = new Float32Array((w + 1) * h);
    for (x = 1; x < w; x++) {
      var baseX = x * h;
      for (y = 0; y < h; y++) {
        var li = y * w + x - 1, ri = li + 1;
        edgeX[baseX + y] = (Math.abs(R[ri] - R[li]) + Math.abs(G[ri] - G[li]) +
                            Math.abs(B[ri] - B[li])) / 765;
      }
    }
    var edgeY = new Float32Array((h + 1) * w);
    for (y = 1; y < h; y++) {
      var baseY = y * w;
      for (x = 0; x < w; x++) {
        var ui = (y - 1) * w + x, di = ui + w;
        edgeY[baseY + x] = (Math.abs(R[di] - R[ui]) + Math.abs(G[di] - G[ui]) +
                            Math.abs(B[di] - B[ui])) / 765;
      }
    }

    // Prefix sums along every boundary line -> O(1) edge support for any span.
    var edgeXPref = new Float32Array((w + 1) * (h + 1));
    for (x = 1; x < w; x++) {
      var runX = 0, srcX = x * h, dstX = x * (h + 1);
      for (y = 0; y < h; y++) {
        runX += edgeX[srcX + y];
        edgeXPref[dstX + y + 1] = runX;
      }
    }
    var edgeYPref = new Float32Array((h + 1) * (w + 1));
    for (y = 1; y < h; y++) {
      var runY = 0, srcY = y * w, dstY = y * (w + 1);
      for (x = 0; x < w; x++) {
        runY += edgeY[srcY + x];
        edgeYPref[dstY + x + 1] = runY;
      }
    }

    // Prefix counts of strong edge pixels along each candidate boundary line.
    // Printed label borders are continuous lines; internal artwork edges are
    // usually shorter or intermittent. Used as a separate continuity prior.
    var edgeLineThreshold = 0.05;
    var edgeLineXPref = new Float32Array((w + 1) * (h + 1));
    var edgeLineYPref = new Float32Array((h + 1) * (w + 1));
    for (x = 1; x < w; x++) {
      var runLX = 0, srcLX = x * h, dstLX = x * (h + 1);
      for (y = 0; y < h; y++) {
        if (edgeX[srcLX + y] > edgeLineThreshold) runLX++;
        edgeLineXPref[dstLX + y + 1] = runLX;
      }
    }
    for (y = 1; y < h; y++) {
      var runLY = 0, srcLY = y * w, dstLY = y * (w + 1);
      for (x = 0; x < w; x++) {
        if (edgeY[srcLY + x] > edgeLineThreshold) runLY++;
        edgeLineYPref[dstLY + x + 1] = runLY;
      }
    }

    var edgeProfileX = new Float32Array(w + 1);
    for (x = 1; x < w; x++) {
      var pxb = x * (h + 1);
      edgeProfileX[x] = (edgeXPref[pxb + bandBottom] - edgeXPref[pxb + bandTop]) / bandH;
    }
    var edgeProfileY = new Float32Array(h + 1);
    for (y = 1; y < h; y++) {
      var pyb = y * (w + 1);
      edgeProfileY[y] = (edgeYPref[pyb + bandRight] - edgeYPref[pyb + bandLeft]) / bandW;
    }

    /* ---------- 3. Averaged content profiles ------------------------------ */
    var colContent = new Float32Array(w), rowContent = new Float32Array(h);
    for (x = 0; x < w; x++) {
      var cs = 0;
      for (y = bandTop; y < bandBottom; y++) cs += content[y * w + x];
      colContent[x] = cs / bandH;
    }
    for (y = 0; y < h; y++) {
      var rs = 0, rBase = y * w;
      for (x = bandLeft; x < bandRight; x++) rs += content[rBase + x];
      rowContent[y] = rs / bandW;
    }

    /* ---------- 4. Boundary evidence for every position ------------------- */
    // For each possible line position, compare a thin band just inside with a
    // thin band just outside: artwork should start inside, while the outside
    // should be plastic / backdrop. Chroma inside the band gates the evidence
    // so glossy outer-case rims do not win over the real printed edge.
    function buildSide(which) {
      var horiz = which === 'left' || which === 'right';
      var isLow = which === 'left' || which === 'top';
      var axisLen = horiz ? w : h;
      var b0 = horiz ? bandTop : bandLeft;
      var b1 = horiz ? bandBottom : bandRight;
      var bl = Math.max(1, b1 - b0);
      var t = Math.max(2, Math.round(0.03 * axisLen));
      var inBand = Math.max(2, Math.round(0.012 * axisLen));
      var inGap = Math.max(1, Math.round(0.004 * axisLen));
      var evidence = new Float32Array(axisLen + 1);

      function bandColorContrast(ax0, ay0, ax1, ay1, bx0, by0, bx1, by1) {
        if (ax1 <= ax0 || ay1 <= ay0 || bx1 <= bx0 || by1 <= by0) return 0;
        var r1 = rectMean(rInt, stride, ax0, ay0, ax1, ay1);
        var g1 = rectMean(gInt, stride, ax0, ay0, ax1, ay1);
        var b1v = rectMean(bInt, stride, ax0, ay0, ax1, ay1);
        var r2 = rectMean(rInt, stride, bx0, by0, bx1, by1);
        var g2 = rectMean(gInt, stride, bx0, by0, bx1, by1);
        var b2v = rectMean(bInt, stride, bx0, by0, bx1, by1);
        return (Math.abs(r1 - r2) + Math.abs(g1 - g2) + Math.abs(b1v - b2v)) / 765;
      }

      for (var pos = 1; pos < axisLen; pos++) {
        var inA = isLow ? pos + inGap : pos - inGap - inBand;
        var inB = isLow ? pos + inGap + inBand : pos - inGap;
        inA = clamp(inA, 0, axisLen);
        inB = clamp(inB, 0, axisLen);
        if (inB <= inA) {
          if (isLow) { inA = pos; inB = Math.min(axisLen, pos + inBand); }
          else { inA = Math.max(0, pos - inBand); inB = pos; }
        }
        var outA = isLow ? pos - inGap - inBand : pos + inGap;
        var outB = isLow ? pos - inGap : pos + inGap + inBand;
        outA = clamp(outA, 0, axisLen);
        outB = clamp(outB, 0, axisLen);
        if (outB <= outA) {
          if (isLow) { outA = Math.max(0, pos - inBand); outB = pos; }
          else { outA = pos; outB = Math.min(axisLen, pos + inBand); }
        }

        var innerC, outerC, edgeMean, insideC, iSat, colorDiff;
        if (horiz) {
          if (isLow) {
            innerC = rectMean(cInt, stride, pos, b0, Math.min(axisLen, pos + t), b1);
            outerC = rectMean(cInt, stride, Math.max(0, pos - t), b0, pos, b1);
          } else {
            innerC = rectMean(cInt, stride, Math.max(0, pos - t), b0, pos, b1);
            outerC = rectMean(cInt, stride, pos, b0, Math.min(axisLen, pos + t), b1);
          }
          var xb = pos * (h + 1);
          edgeMean = (edgeXPref[xb + b1] - edgeXPref[xb + b0]) / bl;
          insideC = rectMean(cInt, stride, inA, b0, inB, b1);
          iSat = rectMean(satInt, stride, inA, b0, inB, b1);
          colorDiff = bandColorContrast(inA, b0, inB, b1, outA, b0, outB, b1);
        } else {
          if (isLow) {
            innerC = rectMean(cInt, stride, b0, pos, b1, Math.min(axisLen, pos + t));
            outerC = rectMean(cInt, stride, b0, Math.max(0, pos - t), b1, pos);
          } else {
            innerC = rectMean(cInt, stride, b0, Math.max(0, pos - t), b1, pos);
            outerC = rectMean(cInt, stride, b0, pos, b1, Math.min(axisLen, pos + t));
          }
          var yb = pos * (w + 1);
          edgeMean = (edgeYPref[yb + b1] - edgeYPref[yb + b0]) / bl;
          insideC = rectMean(cInt, stride, b0, inA, b1, inB);
          iSat = rectMean(satInt, stride, b0, inA, b1, inB);
          colorDiff = bandColorContrast(b0, inA, b1, inB, b0, outA, b1, outB);
        }

        var insideLuma = horiz
          ? rectMean(lumaInt, stride, inA, b0, inB, b1)
          : rectMean(lumaInt, stride, b0, inA, b1, inB);
        var diff = clamp01(((innerC - outerC) - 0.055) / 0.2);
        var en = clamp01((edgeMean - 0.012) / 0.11);
        var cn = clamp01((colorDiff - 0.02) / 0.13);
        var rawContent = diff * (0.55 + 0.45 * Math.max(cn, en));
        var edgeEvidence = 0.52 * (0.35 * en + 0.65 * cn);
        var contentGate = clamp01((insideC - 0.42) / 0.32);
        var satGate = clamp01((iSat - 0.11) / 0.12);
        var artGate = 0.35 * contentGate + 0.65 * satGate;
        // A content step far inside the band only counts when the boundary
        // itself has a real edge. This stops clear plastic rims, dark gradients
        // and backdrop edges from inheriting an inner artwork edge.
        var edgePresence = clamp01((edgeMean - 0.01) / 0.65);
        var contentEvidence = rawContent * (0.32 + 0.68 * edgePresence);
        // Clear plastic rims and outer case edges usually have BOTH a sharp
        // colour edge and a content step, while their inner side is neutral
        // (low artGate). Dark or pale artwork edges often lack one of those
        // two cues, so only strongly-gated boundaries pay the full penalty.
        var bothStrong = clamp01((rawContent - 0.3) / 0.3) * clamp01((edgeEvidence - 0.22) / 0.2);
        // A dark inner side is more likely near-black artwork than a bright
        // clear-plastic rim; don't suppress its edge as a plastic boundary.
        var darkGate = clamp01((0.45 - insideLuma) / 0.22);
        bothStrong *= (1 - 0.85 * darkGate);
        evidence[pos] = Math.max(contentEvidence, edgeEvidence) * (1 - (1 - artGate) * bothStrong);
      }
      return evidence;
    }

    var sideEvidence = {
      left: buildSide('left'),
      right: buildSide('right'),
      top: buildSide('top'),
      bottom: buildSide('bottom')
    };

    function boundarySupport(which, pos, from, to) {
      if (to <= from) return 0;
      if (which === 'left' || which === 'right') {
        var xb = pos * (h + 1);
        return clamp01(((edgeXPref[xb + to] - edgeXPref[xb + from]) / (to - from) - 0.012) / 0.1);
      }
      var yb = pos * (w + 1);
      return clamp01(((edgeYPref[yb + to] - edgeYPref[yb + from]) / (to - from) - 0.012) / 0.1);
    }

    function lineSupport(which, pos, from, to) {
      if (to <= from) return 0;
      var frac;
      if (which === 'left' || which === 'right') {
        var xb = pos * (h + 1);
        frac = (edgeLineXPref[xb + to] - edgeLineXPref[xb + from]) / (to - from);
      } else {
        var yb = pos * (w + 1);
        frac = (edgeLineYPref[yb + to] - edgeLineYPref[yb + from]) / (to - from);
      }
      return clamp01((frac - 0.2) / 0.6);
    }

    /* ---------- 5. Rectangle scoring -------------------------------------- */
    var fullMean = totalArt / N;
    var fullScore = fullMean + opts.areaWeight + opts.fullPrior;

    function scoreRect(x0, y0, x1, y1) {
      var rw = x1 - x0, rh = y1 - y0;
      if (rw <= 0 || rh <= 0) return null;

      var lInset = x0 > 0, rInset = x1 < w, tInset = y0 > 0, bInset = y1 < h;
      if (!lInset && !rInset && !tInset && !bInset) {
        return {
          score: fullScore, x0: 0, x1: w, y0: 0, y1: h, isFull: true,
          innerC: fullMean, outsideC: 0, ev: 0, ratio: w / h
        };
      }
      if (rw < w * opts.minSideFraction || rh < h * opts.minSideFraction) return null;

      var ratio = rw / rh;
      var aspectFit = Math.exp(-Math.pow((ratio - opts.targetRatio) / opts.aspectSigma, 2));
      var rectArea = rw * rh;
      var outsideArea = N - rectArea;
      var outsideFrac = outsideArea / N;
      var insideArt = rectSum(artInt, stride, x0, y0, x1, y1);
      var outsideC = outsideArea > 0 ? Math.max(0, totalArt - insideArt) / outsideArea : 0;

      // Mean art score over almost the whole crop. Keeping the inset tiny is
      // what makes a crop that still contains a strip of plastic or backdrop
      // score lower than the tight artwork rectangle.
      var mx = Math.min(2, Math.max(1, Math.round(rw * 0.012)));
      var my = Math.min(2, Math.max(1, Math.round(rh * 0.012)));
      var innerC = rectMean(artInt, stride,
        x0 + Math.min(mx, rw >> 2), y0 + Math.min(my, rh >> 2),
        x1 - Math.min(mx, rw >> 2), y1 - Math.min(my, rh >> 2));

      var sumEv = 0, sumSup = 0, sumLine = 0, count = 0, weak = 0, val;
      if (lInset) {
        val = sideEvidence.left[x0]; sumEv += val; count++; if (val < 0.3) weak++;
        sumSup += boundarySupport('left', x0, y0, y1);
        sumLine += lineSupport('left', x0, y0, y1);
      }
      if (rInset) {
        val = sideEvidence.right[x1]; sumEv += val; count++; if (val < 0.3) weak++;
        sumSup += boundarySupport('right', x1, y0, y1);
        sumLine += lineSupport('right', x1, y0, y1);
      }
      if (tInset) {
        val = sideEvidence.top[y0]; sumEv += val; count++; if (val < 0.3) weak++;
        sumSup += boundarySupport('top', y0, x0, x1);
        sumLine += lineSupport('top', y0, x0, x1);
      }
      if (bInset) {
        val = sideEvidence.bottom[y1]; sumEv += val; count++; if (val < 0.3) weak++;
        sumSup += boundarySupport('bottom', y1, x0, x1);
        sumLine += lineSupport('bottom', y1, x0, x1);
      }

      // Evidence is summed over four slots, so leaving one side uncropped
      // cannot inflate the average of the sides that were cropped.
      var avgEv = sumEv / 4;
      var supportAvg = count ? sumSup / count : 0;
      var lineAvg = sumLine / 4;
      var ev = 0.8 * avgEv + 0.2 * supportAvg;

      var anchorBonus = 0;
      if (switchAnchor) {
        // Soft prior only: a false red patch in the artwork cannot force a
        // crop, but a logo corner near the best rectangle wins close calls.
        var adx = (x0 - switchAnchor.x0) / w;
        var ady = (y0 - switchAnchor.y0) / h;
        anchorBonus = 0.025 * Math.exp(-(adx * adx + ady * ady) / (2 * 0.015 * 0.015));
      }
      var score = innerC +
                  opts.evidenceWeight * ev +
                  opts.lineWeight * lineAvg * clamp01((0.35 - outsideC) / 0.2) +
                  opts.aspectWeight * aspectFit +
                  opts.areaWeight * (rectArea / N) -
                  opts.cutPenalty * outsideC * outsideFrac -
                  0.012 * weak +
                  anchorBonus;

      return {
        score: score, x0: x0, x1: x1, y0: y0, y1: y1, isFull: false,
        innerC: innerC, outsideC: outsideC, ev: ev, ratio: ratio
      };
    }

    /* ---------- 6. Candidate positions ------------------------------------ */
    var baseL = buildCoarsePositions(w, 'low');
    var baseR = buildCoarsePositions(w, 'high');
    var baseT = buildCoarsePositions(h, 'low');
    var baseB = buildCoarsePositions(h, 'high');

    var posL = addEvidencePositions(baseL.positions, edgeProfileX, colContent, w, 'low');
    var posR = addEvidencePositions(baseR.positions, edgeProfileX, colContent, w, 'high');
    var posT = addEvidencePositions(baseT.positions, edgeProfileY, rowContent, h, 'low');
    var posB = addEvidencePositions(baseB.positions, edgeProfileY, rowContent, h, 'high');
    if (switchAnchor) {
      posL = uniqueSorted(posL.concat([switchAnchor.x0]));
      posT = uniqueSorted(posT.concat([switchAnchor.y0]));
    }

    /* ---------- 7. Saturation-blob seed ----------------------------------- */
    // Large saturated blobs usually belong to the cover art. Their union
    // bounding box is a great extra seed for covers on dark/speckled/neutral
    // backdrops where edge profiles alone are noisy.
    var satSeed = (function () {
      var threshold = 0.26;
      var visited = new Uint8Array(N);
      var stack = new Int32Array(N);
      var minArea = Math.max(16, Math.floor(N * 0.025));
      var uL = N, uR = 0, uT = N, uB = 0, kept = 0;
      for (var start = 0; start < N; start++) {
        if (visited[start] || meanSat[start] <= threshold) continue;
        var sp = 0;
        stack[sp++] = start;
        visited[start] = 1;
        var area = 0, l = N, r = 0, t = N, bt = 0;
        while (sp > 0) {
          var idx = stack[--sp];
          var px = idx % w, py = (idx / w) | 0;
          area++;
          if (px < l) l = px;
          if (px > r) r = px;
          if (py < t) t = py;
          if (py > bt) bt = py;
          var nb;
          if (px > 0) { nb = idx - 1; if (!visited[nb] && meanSat[nb] > threshold) { visited[nb] = 1; stack[sp++] = nb; } }
          if (px < w - 1) { nb = idx + 1; if (!visited[nb] && meanSat[nb] > threshold) { visited[nb] = 1; stack[sp++] = nb; } }
          if (py > 0) { nb = idx - w; if (!visited[nb] && meanSat[nb] > threshold) { visited[nb] = 1; stack[sp++] = nb; } }
          if (py < h - 1) { nb = idx + w; if (!visited[nb] && meanSat[nb] > threshold) { visited[nb] = 1; stack[sp++] = nb; } }
        }
        if (area >= minArea) {
          kept++;
          if (l < uL) uL = l;
          if (r > uR) uR = r;
          if (t < uT) uT = t;
          if (bt > uB) uB = bt;
        }
      }
      if (!kept || uR <= uL || uB <= uT) return null;
      return { x0: uL, y0: uT, x1: uR + 1, y1: uB + 1 };
    })();

    /* ---------- 8. Coarse-to-fine search ---------------------------------- */
    var best = null;
    var evaluated = 0;
    for (var il = 0; il < posL.length; il++) {
      var cx0 = posL[il];
      for (var ir = 0; ir < posR.length; ir++) {
        var cx1 = posR[ir];
        var cw = cx1 - cx0;
        if (cw < Math.max(8, w * opts.minSideFraction)) continue;
        for (var it = 0; it < posT.length; it++) {
          var cy0 = posT[it];
          for (var ib = 0; ib < posB.length; ib++) {
            var cy1 = posB[ib];
            var ch = cy1 - cy0;
            if (ch < Math.max(8, h * opts.minSideFraction)) continue;
            var cIsFull = cx0 === 0 && cx1 === w && cy0 === 0 && cy1 === h;
            if (!cIsFull) {
              var cRatio = cw / ch;
              if (cRatio < opts.minRatio || cRatio > opts.maxRatio) continue;
            }
            var cand = scoreRect(cx0, cy0, cx1, cy1);
            if (!cand) continue;
            evaluated++;
            if (!best || cand.score > best.score) best = cand;
          }
        }
      }
    }

    var usedSeed = 'grid';
    var satScore = null;
    if (satSeed) {
      var sRatio = (satSeed.x1 - satSeed.x0) / (satSeed.y1 - satSeed.y0);
      var sArea = (satSeed.x1 - satSeed.x0) * (satSeed.y1 - satSeed.y0) / N;
      if (sRatio >= 0.48 && sRatio <= 0.82 && sArea >= 0.2) {
        var satCand = scoreRect(satSeed.x0, satSeed.y0, satSeed.x1, satSeed.y1);
        if (satCand) {
          satScore = round4(satCand.score);
          if (satCand.score > best.score) {
            best = satCand;
            usedSeed = 'saturation';
          }
        }
      }
    }

    // Coordinate descent: scan each side at working-pixel resolution around
    // the coarse winner, holding the other three sides fixed.
    for (var pass = 0; pass < 3; pass++) {
      for (var sideIdx = 0; sideIdx < 4; sideIdx++) {
        var axisLen = sideIdx < 2 ? w : h;
        var cur = sideIdx === 0 ? best.x0 : sideIdx === 1 ? best.x1 : sideIdx === 2 ? best.y0 : best.y1;
        var win = pass === 0
          ? (sideIdx < 2 ? baseL.gridStep : baseT.gridStep) + 1
          : Math.max(4, Math.round(0.008 * axisLen));
        var lo = Math.max(0, cur - win);
        var hi = Math.min(axisLen, cur + win);
        var localBest = best;
        for (var p = lo; p <= hi; p++) {
          if (p === cur) continue;
          var rx0 = sideIdx === 0 ? p : best.x0;
          var rx1 = sideIdx === 1 ? p : best.x1;
          var ry0 = sideIdx === 2 ? p : best.y0;
          var ry1 = sideIdx === 3 ? p : best.y1;
          if (rx1 - rx0 < Math.max(8, w * opts.minSideFraction)) continue;
          if (ry1 - ry0 < Math.max(8, h * opts.minSideFraction)) continue;
          var refined = scoreRect(rx0, ry0, rx1, ry1);
          if (refined && refined.score > localBest.score + 1e-9) localBest = refined;
        }
        best = localBest;
      }
    }

    // Outward edge snap: if a clearly stronger boundary lies just outside the
    // chosen edge (within 3% of the image), include the plain strip up to it.
    // This recovers dark artwork margins that carry little chroma and would
    // otherwise be shaved off in favour of a brighter inner detail line.
    (function () {
      var sides = [
        ['left', 'x0', w], ['right', 'x1', w], ['top', 'y0', h], ['bottom', 'y1', h]
      ];
      for (var s = 0; s < sides.length; s++) {
        var which = sides[s][0], prop = sides[s][1], axisLen = sides[s][2];
        var cur = which === 'left' ? best.x0 : which === 'right' ? best.x1 : which === 'top' ? best.y0 : best.y1;
        if (cur <= 0 || cur >= axisLen) continue;
        var arr = sideEvidence[which];
        var curEv = arr[cur];
        var maxOut = Math.max(2, Math.round(0.03 * axisLen));
        var isLow = which === 'left' || which === 'top';
        var bestPos = cur, bestEv = curEv;
        for (var d = 1; d <= maxOut; d++) {
          var p = isLow ? cur - d : cur + d;
          if (p < 0 || p > axisLen) break;
          if (!(arr[p] > curEv + 0.04 && arr[p] > bestEv)) continue;
          // Only recover strips of very dark artwork (e.g. a black lower
          // margin). Bright plastic rims and backdrops are left outside.
          var stripLuma;
          if (which === 'left' || which === 'right') {
            stripLuma = rectMean(lumaInt, stride, Math.min(cur, p), bandTop, Math.max(cur, p), bandBottom);
          } else {
            stripLuma = rectMean(lumaInt, stride, bandLeft, Math.min(cur, p), bandRight, Math.max(cur, p));
          }
          if (stripLuma > 0.14) continue;
          bestEv = arr[p];
          bestPos = p;
        }
        if (bestPos !== cur && bestEv >= 0.25) {
          var cand = {
            score: best.score, x0: best.x0, x1: best.x1, y0: best.y0, y1: best.y1
          };
          cand[prop] = bestPos;
          var sc = scoreRect(cand.x0, cand.y0, cand.x1, cand.y1);
          if (sc) best = sc;
        }
      }
    })();

    if (switchBanner && plasticFrame) {
      // The Switch 2 banner spans the full label width, so it supplies the
      // left edge when the red rim is open/transparent on that side.
      var pfLeft = plasticFrame.left != null ? plasticFrame.left : switchBanner.x0;
      var pfTop = plasticFrame.top, pfRight = plasticFrame.right, pfBottom = plasticFrame.bottom;
      if (pfTop != null && pfBottom != null && pfRight != null &&
          pfRight - pfLeft >= w * 0.3 && pfBottom - pfTop >= h * 0.4) {
        var pfRatio = (pfRight - pfLeft) / (pfBottom - pfTop);
        if (pfRatio >= 0.45 && pfRatio <= 0.85) {
          var pfCand = scoreRect(pfLeft, pfTop, pfRight, pfBottom);
          if (pfCand) { best = pfCand; usedSeed = 'banner'; }
        }
      }
    } else if (switchBanner && switchBanner.fullLabel) {
      // Same-colour red rim fallback: the banner component and scanned bottom
      // rim already describe the printed label bounds.
      var redBannerCand = scoreRect(switchBanner.x0, switchBanner.y0, switchBanner.x1, switchBanner.y1);
      if (redBannerCand) { best = redBannerCand; usedSeed = 'red-banner'; }
    }

    if (fullBleedCover) {
      best = { score: fullScore, x0: 0, y0: 0, x1: w, y1: h, isFull: true };
      usedSeed = 'full-bleed-border';
    } else if (switchBanner && switchBanner.fullLabelSheet) {
      best = { score: fullScore, x0: 0, y0: 0, x1: w, y1: h, isFull: true };
      usedSeed = 'full-label';
    }

    var bx0 = best.x0, bx1 = best.x1, by0 = best.y0, by1 = best.y1;

    // If the detected top-left sits right on the switch logo corner, use the
    // logo corner itself so the crop starts on the printed artwork edge.
    if (switchAnchor && !(bx0 === 0 && bx1 === w && by0 === 0 && by1 === h)) {
      var snapX = Math.max(2, Math.round(w * 0.006));
      var snapY = Math.max(2, Math.round(h * 0.006));
      if (Math.abs(bx0 - switchAnchor.x0) <= snapX) bx0 = switchAnchor.x0;
      if (Math.abs(by0 - switchAnchor.y0) <= snapY) by0 = switchAnchor.y0;
    }

    // Post-processing: avoid hairline shaves of flat covers, and extend to a
    // border-touching image edge when the opposite side is already flush.
    if (!(bx0 === 0 && bx1 === w && by0 === 0 && by1 === h)) {
      var tl = bx0 / w, tr = (w - bx1) / w, tt = by0 / h, tb = (h - by1) / h;
      var trims = [tl, tr, tt, tb];
      var anyTrim = false, allTiny = true, flushSides = 0;
      for (var ti = 0; ti < 4; ti++) {
        if (trims[ti] > 0.0005) anyTrim = true; else flushSides++;
        if (trims[ti] >= opts.tinyTrim) allTiny = false;
      }
      if (!anyTrim || allTiny || (flushSides >= 3 && Math.max(tl, tr, tt, tb) <= 0.05)) {
        bx0 = 0; bx1 = w; by0 = 0; by1 = h;
      } else {
        if (by0 === 0 && tb > 0 && tb <= opts.edgeSnap) by1 = h;
        if (by1 === h && tt > 0 && tt <= opts.edgeSnap) by0 = 0;
        if (bx0 === 0 && tr > 0 && tr <= opts.edgeSnap) bx1 = w;
        if (bx1 === w && tl > 0 && tl <= opts.edgeSnap) bx0 = 0;
      }
    }

    var crop = {
      x: bx0 / w,
      y: by0 / h,
      width: (bx1 - bx0) / w,
      height: (by1 - by0) / h
    };
    var isFull = bx0 === 0 && bx1 === w && by0 === 0 && by1 === h;
    if (isFull) crop = { x: 0, y: 0, width: 1, height: 1 };

    return {
      crop: crop,
      trimmed: {
        left: bx0 / w,
        top: by0 / h,
        right: (w - bx1) / w,
        bottom: (h - by1) / h
      },
      isFull: isFull,
      score: round4(best.score),
      fullScore: round4(fullScore),
      work: { width: w, height: h },
      debug: {
        evaluated: evaluated,
        seed: usedSeed,
        satSeed: satSeed,
        satScore: satScore,
        satCandidateAccepted: usedSeed === 'saturation',
        profileId: opts.profileId,
        fullBleedCover: fullBleedCover,
        anchor: switchAnchor,
        banner: switchBanner,
        plasticFrame: plasticFrame ? { top: plasticFrame.top, bottom: plasticFrame.bottom, left: plasticFrame.left, right: plasticFrame.right } : null,
        backdropMask: backdropMask ? {
          pixels: backdropMask.pixels,
          fraction: backdropMask.fraction,
          coherence: backdropMask.coherence,
          borderSat: backdropMask.borderSat
        } : null
      }
    };
  }

  return {
    detectCover: detectCover,
    defaults: DEFAULTS
  };
});
