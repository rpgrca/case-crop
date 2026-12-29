/* CaseCrop — app logic (plain JS, no build step) */
(function () {
  'use strict';

  var Detector = window.CoverDetector;
  var MIME = {
    'image/png':  { mime: 'image/png',  ext: 'png',  kind: 'PNG'  },
    'image/jpeg': { mime: 'image/jpeg', ext: 'jpg',  kind: 'JPG'  },
    'image/webp': { mime: 'image/webp', ext: 'webp', kind: 'WEBP' }
  };
  var RATIO_W = 5;
  var RATIO_H = 8;
  var MAX_PIXELS = 100000000;
  var MAX_SIDE = 16384;

  var ICONS = {
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.3 4.3L19 7"/></svg>',
    frame: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M4 9.5h16M4 14.5h16"/></svg>',
    manual: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><circle cx="12" cy="12" r="2.2"/></svg>',
    sparkle: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4L12 3z"/><path d="M19 16l.7 2.1 2.1.7-2.1.8L19 21.5l-.8-1.9-2.1-.8 2.1-.7L19 16z"/></svg>',
    success: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.4l2.7 2.7L16.2 9.6"/></svg>',
    info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.6v.2"/></svg>',
    error: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l9.2 16H2.8L12 3.5z"/><path d="M12 9.5v4.5M12 17v.2"/></svg>'
  };

  var STATUS = {
    auto: {
      title: 'Cover detected',
      text: 'Plastic border left outside the crop. Drag a corner if you want it tighter.',
      badge: 'Auto crop',
      icon: ICONS.sparkle
    },
    full: {
      title: 'Full image selected',
      text: 'No clear case border was found, so nothing was cropped. Drag any corner to crop it by hand.',
      badge: 'Full image',
      icon: ICONS.frame
    },
    manual: {
      title: 'Custom crop',
      text: 'Using your hand-adjusted corners. Reset to auto brings back the detected cover.',
      badge: 'Manual crop',
      icon: ICONS.manual
    }
  };

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    brandBtn: $('brandBtn'),
    headerNewBtn: $('headerNewBtn'),
    landingView: $('landingView'),
    editorView: $('editorView'),
    dropZone: $('dropZone'),
    fileInput: $('fileInput'),
    dropOverlay: $('dropOverlay'),
    loadingOverlay: $('loadingOverlay'),
    loadingText: $('loadingText'),
    toastRegion: $('toastRegion'),
    stage: $('stage'),
    stageCanvas: $('stageCanvas'),
    cropLayer: $('cropLayer'),
    cropBox: $('cropBox'),
    cropGrid: $('cropGrid'),
    cropBadge: $('cropBadge'),
    stageHint: $('stageHint'),
    fileName: $('fileName'),
    fileMeta: $('fileMeta'),
    fileKind: $('fileKind'),
    autoBadge: $('autoBadge'),
    detectionPanel: $('detectionPanel'),
    statusIcon: $('statusIcon'),
    statusTitle: $('statusTitle'),
    statusText: $('statusText'),
    resetAutoBtn: $('resetAutoBtn'),
    fullImageBtn: $('fullImageBtn'),
    widthOut: $('widthOut'),
    heightOut: $('heightOut'),
    ratioOut: $('ratioOut'),
    areaOut: $('areaOut'),
    ratioLock: $('ratioLock'),
    cropBtn: $('cropBtn'),
    cropBtnLabel: $('cropBtnLabel'),
    outName: $('outName'),
    chooseAnotherBtn: $('chooseAnotherBtn')
  };
  var handles = Array.prototype.slice.call(document.querySelectorAll('.handle'));

  var state = {
    view: 'landing',
    source: null,
    closeSource: null,
    width: 0,
    height: 0,
    fileSize: 0,
    displayName: '',
    mime: '',
    outName: '',
    crop: { x: 0, y: 0, width: 1, height: 1 },
    auto: null,              // { px: {x0,y0,x1,y1}, crop, isFull }
    ratioLocked: false,
    busy: false,
    saving: false,
    drag: null,
    geo: null,
    lastStatusKey: '',
    dragCounter: 0,
    loadToken: 0,
    lastSizeText: ''
  };

  /* ───────────────────────────── Helpers ───────────────────────────────── */
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  function toPx(crop) {
    var W = state.width, H = state.height;
    var x0 = clamp(Math.round(crop.x * W), 0, W);
    var y0 = clamp(Math.round(crop.y * H), 0, H);
    var x1 = clamp(Math.round((crop.x + crop.width) * W), 0, W);
    var y1 = clamp(Math.round((crop.y + crop.height) * H), 0, H);
    if (x1 <= x0) x1 = Math.min(W, x0 + 1);
    if (y1 <= y0) y1 = Math.min(H, y0 + 1);
    return { x0: x0, y0: y0, x1: x1, y1: y1 };
  }

  function pxFromNorm(x0, y0, x1, y1) {
    var W = state.width, H = state.height;
    return {
      x0: clamp(Math.round(x0), 0, W), y0: clamp(Math.round(y0), 0, H),
      x1: clamp(Math.round(x1), 0, W), y1: clamp(Math.round(y1), 0, H)
    };
  }

  function normFromPx(p) {
    var W = state.width, H = state.height;
    return { x: p.x0 / W, y: p.y0 / H, width: (p.x1 - p.x0) / W, height: (p.y1 - p.y0) / H };
  }

  function cropToPx(crop, W, H) {
    var x0 = clamp(Math.round(crop.x * W), 0, W);
    var y0 = clamp(Math.round(crop.y * H), 0, H);
    var x1 = clamp(Math.round((crop.x + crop.width) * W), 0, W);
    var y1 = clamp(Math.round((crop.y + crop.height) * H), 0, H);
    return { x0: x0, y0: y0, x1: Math.max(x0 + 1, x1), y1: Math.max(y0 + 1, y1) };
  }

  function setCropPx(x0, y0, x1, y1) {
    var p = pxFromNorm(Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1));
    state.crop = normFromPx(p);
  }

  function pxEqual(a, b) {
    return a.x0 === b.x0 && a.y0 === b.y0 && a.x1 === b.x1 && a.y1 === b.y1;
  }

  function isFullPx(p) {
    return p.x0 === 0 && p.y0 === 0 && p.x1 === state.width && p.y1 === state.height;
  }

  function minDim() {
    return Math.max(8, Math.round(Math.min(state.width, state.height) * 0.02));
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 KB';
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(bytes >= 10485760 ? 0 : 1) + ' MB';
    if (bytes >= 1024) return Math.round(bytes / 1024) + ' KB';
    return bytes + ' B';
  }

  function userError(message) {
    var err = new Error(message);
    err.userMessage = message;
    return err;
  }

  function nextPaint() {
    return new Promise(function (resolve) {
      requestAnimationFrame(function () { setTimeout(resolve, 24); });
    });
  }

  function splitExt(name) {
    var m = /^(.*?)(\.[^./\\]+)?$/.exec(name || '');
    return { base: ((m && m[1]) || '').trim(), ext: ((m && m[2]) || '').slice(1).toLowerCase() };
  }

  function resolveMime(file) {
    var t = (file && file.type ? file.type : '').toLowerCase().trim();
    if (t === 'image/jpg') t = 'image/jpeg';
    if (MIME[t]) return t;
    var ext = splitExt(file && file.name).ext;
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'png') return 'image/png';
    if (ext === 'webp') return 'image/webp';
    return null;
  }

  function makeOutputName(name, mime) {
    var parts = splitExt(name);
    var base = parts.base || 'cover';
    if (!/-cropped$/i.test(base)) base += '-cropped';
    var ext = MIME[mime].ext;
    if (mime === 'image/jpeg' && parts.ext === 'jpeg') ext = 'jpeg';
    return base + '.' + ext;
  }

  /* ───────────────────────────── Toasts / loading ──────────────────────── */
  function showToast(message, type) {
    type = type || 'success';
    var icon = type === 'error' ? ICONS.error : type === 'info' ? ICONS.info : ICONS.success;
    var toast = document.createElement('div');
    toast.className = 'toast';
    toast.dataset.type = type;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    toast.innerHTML = icon;
    var span = document.createElement('span');
    span.textContent = message;
    toast.appendChild(span);
    els.toastRegion.appendChild(toast);
    while (els.toastRegion.children.length > 3) {
      els.toastRegion.removeChild(els.toastRegion.firstChild);
    }
    setTimeout(function () {
      toast.classList.add('is-leaving');
      setTimeout(function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 260);
    }, type === 'error' ? 5600 : 4200);
  }

  function setLoading(text) {
    if (text) {
      els.loadingText.textContent = text;
      els.loadingOverlay.hidden = false;
    } else {
      els.loadingOverlay.hidden = true;
    }
  }

  /* ───────────────────────────── Views ─────────────────────────────────── */
  function releaseSource() {
    if (state.closeSource) {
      try { state.closeSource(); } catch (e) { /* ignore */ }
    }
    state.source = null;
    state.closeSource = null;
    state.auto = null;
    state.geo = null;
    state.lastStatusKey = '';
  }

  function showLanding(focusDrop) {
    state.view = 'landing';
    state.drag = null;
    document.body.dataset.view = 'landing';
    els.editorView.hidden = true;
    els.landingView.hidden = false;
    els.headerNewBtn.hidden = true;
    document.title = 'CaseCrop — Switch cover cropper';
    window.scrollTo(0, 0);
    if (focusDrop) {
      setTimeout(function () { try { els.dropZone.focus({ preventScroll: true }); } catch (e) { els.dropZone.focus(); } }, 30);
    }
  }

  function startOver() {
    if (state.busy) return;
    releaseSource();
    state.fileSize = 0;
    state.displayName = '';
    state.mime = '';
    state.outName = '';
    state.crop = { x: 0, y: 0, width: 1, height: 1 };
    state.ratioLocked = false;
    els.ratioLock.checked = false;
    els.stage.classList.remove('is-adjusting');
    showLanding(true);
  }

  function showEditor() {
    state.view = 'editor';
    document.body.dataset.view = 'editor';
    els.landingView.hidden = true;
    els.editorView.hidden = false;
    els.headerNewBtn.hidden = false;
    document.title = state.outName.replace(/-cropped(?=\.[^.]+$)/i, '') + ' — CaseCrop';
    window.scrollTo(0, 0);
    try { els.stage.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }

  /* ───────────────────────────── Loading a file ────────────────────────── */
  function decodeImage(file) {
    if (typeof createImageBitmap === 'function') {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).then(function (bmp) {
        return {
          source: bmp, width: bmp.width, height: bmp.height,
          close: function () { try { bmp.close(); } catch (e) { /* ignore */ } }
        };
      }).catch(function () {
        return decodeWithImageElement(file);
      });
    }
    return decodeWithImageElement(file);
  }

  function decodeWithImageElement(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        resolve({
          source: img, width: img.naturalWidth, height: img.naturalHeight,
          close: function () { URL.revokeObjectURL(url); }
        });
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(userError("We couldn't read that image. Try exporting it as PNG, JPG or WebP."));
      };
      img.src = url;
    });
  }

  function makeWorkImage(source, W, H) {
    var maxDim = (Detector.defaults && Detector.defaults.maxDim) || 840;
    var scale = Math.min(1, maxDim / Math.max(W, H));
    var ww = Math.max(16, Math.round(W * scale));
    var wh = Math.max(16, Math.round(H * scale));
    var canvas = document.createElement('canvas');
    canvas.width = ww;
    canvas.height = wh;
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    // Keep default (bilinear) resampling here: the detector was tuned on this
    // exact working resolution, and Lanczos-style smoothing changes its edges.
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(source, 0, 0, ww, wh);
    return ctx.getImageData(0, 0, ww, wh);
  }

  function loadFile(file) {
    if (!file || state.busy || state.saving) return;
    var token = ++state.loadToken;
    state.busy = true;
    setLoading('Reading image…');

    var mime = resolveMime(file);
    if (!mime) {
      state.busy = false;
      setLoading(false);
      showToast("That file type isn't supported. Use a PNG, JPG or WebP image.", 'error');
      els.fileInput.value = '';
      return;
    }

    var pending = null;
    decodeImage(file).then(function (handle) {
      pending = handle;
      if (token !== state.loadToken) {
        if (handle.close) handle.close();
        return null;
      }
      if (!handle.width || !handle.height) {
        throw userError("We couldn't read that image. Try exporting it as PNG, JPG or WebP.");
      }
      if (handle.width < 24 || handle.height < 24) {
        throw userError('That image is too small to crop. Use one at least 24 × 24 pixels.');
      }
      if (handle.width > MAX_SIDE || handle.height > MAX_SIDE || handle.width * handle.height > MAX_PIXELS) {
        throw userError('That image is too large to process here (limit: 100 megapixels and 16384 px per side).');
      }
      return nextPaint().then(function () {
        setLoading('Finding the cover…');
        return nextPaint();
      }).then(function () {
        if (token !== state.loadToken) return null;
        var imageData = makeWorkImage(handle.source, handle.width, handle.height);
        var result = Detector.detectCover(imageData);
        var W = handle.width, H = handle.height;
        var autoPx = cropToPx(result.crop, W, H);
        if (result.isFull) autoPx = { x0: 0, y0: 0, x1: W, y1: H };

        // Commit the new image only after detection succeeded.
        releaseSource();
        state.source = handle.source;
        state.closeSource = handle.close;
        state.width = W;
        state.height = H;
        state.fileSize = file.size || 0;
        state.displayName = file.name || 'cover';
        state.mime = mime;
        state.outName = makeOutputName(file.name, mime);
        state.auto = { px: autoPx, crop: normFromPx(autoPx), isFull: result.isFull };
        state.crop = { x: state.auto.crop.x, y: state.auto.crop.y, width: state.auto.crop.width, height: state.auto.crop.height };
        state.ratioLocked = false;
        state.lastStatusKey = '';
        state.lastSizeText = '';
        pending = null;
        els.ratioLock.checked = false;
        els.stageHint.hidden = false;
        els.stage.classList.remove('is-adjusting');

        updateFileUI();
        showEditor();
        render();

        var full = autoPx.x0 === 0 && autoPx.y0 === 0 && autoPx.x1 === W && autoPx.y1 === H;
        var nx = autoPx.x1 - autoPx.x0, ny = autoPx.y1 - autoPx.y0;
        if (full) {
          showToast('Full image kept — no clear case border found.', 'info');
        } else {
          showToast('Cover detected · ' + nx + ' × ' + ny + ' px', 'success');
        }
        return null;
      });
    }).catch(function (err) {
      if (pending && pending.close) { try { pending.close(); } catch (e) { /* ignore */ } }
      pending = null;
      if (token !== state.loadToken) return;
      if (!err || !err.userMessage) console.error(err);
      showToast((err && err.userMessage) || "We couldn't read that image. Try exporting it as PNG, JPG or WebP.", 'error');
    }).then(function () {
      if (token === state.loadToken) {
        state.busy = false;
        setLoading(false);
        els.fileInput.value = '';
      }
    });
  }

  /* ───────────────────────────── Inspector / UI sync ───────────────────── */
  function updateFileUI() {
    var info = MIME[state.mime] || MIME['image/jpeg'];
    els.fileKind.textContent = info.kind;
    els.fileKind.dataset.kind = info.kind;
    els.fileName.textContent = state.displayName || 'cover';
    els.fileName.title = els.fileName.textContent;
    els.fileMeta.textContent = state.width + ' × ' + state.height + ' px' + (state.fileSize ? ' · ' + formatBytes(state.fileSize) : '');
    els.outName.textContent = state.outName;
  }

  function statusKeyFor(p) {
    var auto = state.auto;
    if (auto && pxEqual(p, auto.px)) return auto.isFull ? 'full' : 'auto';
    return 'manual';
  }

  function syncDetectionUI(p) {
    var key = statusKeyFor(p);
    var auto = state.auto;
    var autoPx = auto ? auto.px : null;
    els.detectionPanel.dataset.state = key;
    els.resetAutoBtn.disabled = !auto || pxEqual(p, autoPx);
    els.fullImageBtn.disabled = isFullPx(p);

    if (key !== state.lastStatusKey) {
      var info = STATUS[key];
      els.statusTitle.textContent = info.title;
      els.statusText.textContent = info.text;
      els.statusIcon.innerHTML = key === 'auto' ? ICONS.check : key === 'full' ? ICONS.frame : ICONS.manual;
      els.autoBadge.dataset.state = key;
      els.autoBadge.innerHTML = info.icon + '<span>' + info.badge + '</span>';
      state.lastStatusKey = key;
    } else if (key === 'manual' && isFullPx(p)) {
      els.statusText.textContent = 'Using the full image. Reset to auto restores the detected cover.';
    } else if (key === 'manual' && auto && autoPx) {
      els.statusText.textContent = 'Using your hand-adjusted corners. Reset to auto brings back the detected cover.';
    }
  }

  function syncSizeUI(p) {
    var w = p.x1 - p.x0, h = p.y1 - p.y0;
    var key = w + 'x' + h + (state.ratioLocked ? 'L' : 'F');
    if (key === state.lastSizeText) return;
    state.lastSizeText = key;
    els.widthOut.textContent = String(w);
    els.heightOut.textContent = String(h);
    els.ratioOut.textContent = 'Ratio ' + (w / h).toFixed(3) + (state.ratioLocked ? ' · locked' : '');
    els.areaOut.textContent = (w * h / 1000000).toFixed(2) + ' MP';
    els.cropBadge.textContent = w + ' × ' + h + ' px';
  }

  /* ───────────────────────────── Canvas rendering ──────────────────────── */
  function measureGeometry() {
    var sw = els.stage.clientWidth, sh = els.stage.clientHeight;
    if (!sw || !sh || !state.width || !state.height) return null;
    var W = state.width, H = state.height;
    var pad = clamp(Math.round(Math.min(sw, sh) * 0.05), 16, 28);
    var availW = Math.max(1, sw - pad * 2);
    var availH = Math.max(1, sh - pad * 2);
    var scale = Math.min(availW / W, availH / H);
    var dw = W * scale, dh = H * scale;
    var ox = (sw - dw) / 2, oy = (sh - dh) / 2;
    return { sw: sw, sh: sh, pad: pad, scale: scale, dw: dw, dh: dh, ox: ox, oy: oy };
  }

  function render() {
    if (!state.source || state.view !== 'editor') return;
    var geo = measureGeometry();
    if (!geo) return;
    state.geo = geo;
    var W = state.width, H = state.height;
    var canvas = els.stageCanvas;
    var dpr = Math.min(2.5, window.devicePixelRatio || 1);
    var bw = Math.max(1, Math.round(geo.sw * dpr));
    var bh = Math.max(1, Math.round(geo.sh * dpr));
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, geo.sw, geo.sh);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.source, geo.ox, geo.oy, geo.dw, geo.dh);

    // Hairline around the source image so white-edged covers stay readable on the dark stage.
    ctx.strokeStyle = 'rgba(255,255,255,.13)';
    ctx.lineWidth = 1;
    ctx.strokeRect(geo.ox + 0.5, geo.oy + 0.5, Math.max(0, geo.dw - 1), Math.max(0, geo.dh - 1));

    var p = toPx(state.crop);
    var x = geo.ox + p.x0 * geo.scale;
    var y = geo.oy + p.y0 * geo.scale;
    var w = (p.x1 - p.x0) * geo.scale;
    var h = (p.y1 - p.y0) * geo.scale;

    // Dim everything outside the crop inside the image.
    ctx.save();
    ctx.fillStyle = 'rgba(6, 8, 12, .67)';
    ctx.beginPath();
    ctx.rect(geo.ox, geo.oy, geo.dw, geo.dh);
    ctx.rect(x, y, w, h);
    ctx.fill('evenodd');
    ctx.restore();

    els.cropBox.style.left = x + 'px';
    els.cropBox.style.top = y + 'px';
    els.cropBox.style.width = Math.max(1, w) + 'px';
    els.cropBox.style.height = Math.max(1, h) + 'px';

    syncSizeUI(p);
    syncDetectionUI(p);

    // Floating size label: above the top-left corner when there is room, else just inside it.
    var bwPx = els.cropBadge.offsetWidth || 96;
    var bhPx = 28;
    var badgeLeft, badgeTop;
    if (y >= bhPx + 20) {
      badgeTop = y - 42;
      badgeLeft = x;
    } else {
      badgeTop = y + 17;
      badgeLeft = x + 10;
    }
    badgeLeft = clamp(badgeLeft, 8, Math.max(8, geo.sw - bwPx - 8));
    badgeTop = clamp(badgeTop, 8, Math.max(8, geo.sh - bhPx - 8));
    els.cropBadge.style.left = badgeLeft + 'px';
    els.cropBadge.style.top = badgeTop + 'px';
  }

  /* ───────────────────────────── Corner math ───────────────────────────── */
  function cornerMeta(corner) {
    switch (corner) {
      case 'nw': return { ax: 'x1', ay: 'y1', dx: -1, dy: -1 };
      case 'ne': return { ax: 'x0', ay: 'y1', dx: 1, dy: -1 };
      case 'sw': return { ax: 'x1', ay: 'y0', dx: -1, dy: 1 };
      default:   return { ax: 'x0', ay: 'y0', dx: 1, dy: 1 };
    }
  }

  function applyCorner(corner, ix, iy) {
    if (!state.source) return;
    var W = state.width, H = state.height;
    var p = toPx(state.crop);
    var m = cornerMeta(corner);
    var anchorX = p[m.ax], anchorY = p[m.ay];
    var maxW = m.dx > 0 ? W - anchorX : anchorX;
    var maxH = m.dy > 0 ? H - anchorY : anchorY;
    if (maxW < 1 || maxH < 1) return;
    var wantW = clamp(m.dx > 0 ? ix - anchorX : anchorX - ix, 0, maxW);
    var wantH = clamp(m.dy > 0 ? iy - anchorY : anchorY - iy, 0, maxH);
    var w, h;

    if (state.ratioLocked) {
      var kMax = Math.max(1, Math.min(Math.floor(maxW / RATIO_W), Math.floor(maxH / RATIO_H)));
      var kMin = Math.min(kMax, Math.max(1, Math.ceil(minDim() / RATIO_W)));
      var k = Math.round((wantW / RATIO_W + wantH / RATIO_H) / 2);
      k = clamp(k, kMin, kMax);
      w = RATIO_W * k;
      h = RATIO_H * k;
    } else {
      var loW = Math.min(Math.floor(maxW), minDim());
      var loH = Math.min(Math.floor(maxH), minDim());
      w = clamp(Math.round(wantW), loW, Math.max(loW, Math.floor(maxW)));
      h = clamp(Math.round(wantH), loH, Math.max(loH, Math.floor(maxH)));
    }

    var x0 = m.dx > 0 ? anchorX : anchorX - w;
    var y0 = m.dy > 0 ? anchorY : anchorY - h;
    setCropPx(x0, y0, x0 + w, y0 + h);
  }

  function nudgeCorner(corner, ddx, ddy, big) {
    if (!state.source || state.busy) return;
    var p = toPx(state.crop);
    var m = cornerMeta(corner);
    var step = big ? 10 : 1;
    if (!state.ratioLocked) {
      var cx = (m.dx > 0 ? p.x1 : p.x0) + ddx * step;
      var cy = (m.dy > 0 ? p.y1 : p.y0) + ddy * step;
      applyCorner(corner, cx, cy);
    } else {
      var grow = (ddx * m.dx + ddy * m.dy) > 0;
      var kW = Math.round((p.x1 - p.x0) / RATIO_W);
      var kMax = Math.max(1, Math.min(Math.floor((m.dx > 0 ? state.width - p[m.ax] : p[m.ax]) / RATIO_W),
                                     Math.floor((m.dy > 0 ? state.height - p[m.ay] : p[m.ay]) / RATIO_H)));
      var kMin = Math.min(kMax, Math.max(1, Math.ceil(minDim() / RATIO_W)));
      var stepK = big ? 5 : 1;
      var k = clamp(kW + (grow ? stepK : -stepK), kMin, kMax);
      var w = RATIO_W * k, h = RATIO_H * k;
      var x0 = m.dx > 0 ? p[m.ax] : p[m.ax] - w;
      var y0 = m.dy > 0 ? p[m.ay] : p[m.ay] - h;
      setCropPx(x0, y0, x0 + w, y0 + h);
    }
    hideStageHint();
    els.stage.classList.add('is-adjusting');
    render();
  }

  function applyRatioLock() {
    if (!state.source) return;
    var p = toPx(state.crop);
    var W = state.width, H = state.height;
    var cx = (p.x0 + p.x1) / 2, cy = (p.y0 + p.y1) / 2;
    var area = (p.x1 - p.x0) * (p.y1 - p.y0);
    var k = Math.max(1, Math.round(Math.sqrt(area / (RATIO_W * RATIO_H))));
    var maxW = 2 * Math.min(cx, W - cx);
    var maxH = 2 * Math.min(cy, H - cy);
    var kFit = Math.max(1, Math.min(Math.floor(maxW / RATIO_W), Math.floor(maxH / RATIO_H)));
    k = Math.min(k, kFit);
    var w = RATIO_W * k, h = RATIO_H * k;
    var x0 = Math.round(cx - w / 2), y0 = Math.round(cy - h / 2);
    x0 = clamp(x0, 0, W - w);
    y0 = clamp(y0, 0, H - h);
    setCropPx(x0, y0, x0 + w, y0 + h);
    render();
  }

  function hideStageHint() {
    if (!els.stageHint.hidden) els.stageHint.hidden = true;
  }

  function pointerToImage(clientX, clientY) {
    var geo = state.geo;
    var rect = els.stage.getBoundingClientRect();
    if (!geo) return null;
    return {
      x: (clientX - rect.left - geo.ox) / geo.scale,
      y: (clientY - rect.top - geo.oy) / geo.scale
    };
  }

  /* ───────────────────────────── Handle events ─────────────────────────── */
  handles.forEach(function (btn) {
    var corner = btn.dataset.corner;

    btn.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!state.source || state.busy || state.saving) return;
      e.preventDefault();
      state.drag = { corner: corner, pointerId: e.pointerId, button: btn };
      btn.classList.add('is-dragging');
      els.stage.classList.add('is-adjusting');
      try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      hideStageHint();
    });

    btn.addEventListener('pointermove', function (e) {
      if (!state.drag || state.drag.pointerId !== e.pointerId) return;
      var pt = pointerToImage(e.clientX, e.clientY);
      if (!pt) return;
      e.preventDefault();
      applyCorner(corner, pt.x, pt.y);
      render();
    });

    function endDrag(e) {
      if (!state.drag || state.drag.pointerId !== e.pointerId) return;
      var b = state.drag.button;
      state.drag = null;
      b.classList.remove('is-dragging');
      try { b.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      els.stage.classList.remove('is-adjusting');
      render();
    }
    btn.addEventListener('pointerup', endDrag);
    btn.addEventListener('pointercancel', endDrag);
    btn.addEventListener('lostpointercapture', function (e) {
      if (state.drag && state.drag.pointerId === e.pointerId) endDrag(e);
    });

    btn.addEventListener('focus', function () {
      if (state.source && !state.drag) els.stage.classList.add('is-adjusting');
    });
    btn.addEventListener('blur', function () {
      if (!state.drag) els.stage.classList.remove('is-adjusting');
    });

    btn.addEventListener('keydown', function (e) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      var ddx = 0, ddy = 0;
      if (e.key === 'ArrowLeft') ddx = -1;
      else if (e.key === 'ArrowRight') ddx = 1;
      else if (e.key === 'ArrowUp') ddy = -1;
      else if (e.key === 'ArrowDown') ddy = 1;
      else return;
      e.preventDefault();
      nudgeCorner(corner, ddx, ddy, e.shiftKey);
    });
  });

  /* ───────────────────────────── Saving ────────────────────────────────── */
  function setCropBusy(busy) {
    els.cropBtn.disabled = busy;
    els.cropBtn.classList.toggle('is-busy', busy);
    els.cropBtnLabel.textContent = busy ? 'Saving image…' : 'Crop & save image';
    els.chooseAnotherBtn.disabled = busy;
  }

  function triggerDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 30000);
  }

  function saveCroppedImage() {
    if (!state.source || state.saving || state.busy) return;
    var p = toPx(state.crop);
    var w = p.x1 - p.x0, h = p.y1 - p.y0;
    if (w < 1 || h < 1) return;
    state.saving = true;
    setCropBusy(true);

    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d');
    var mime = MIME[state.mime].mime;
    if (mime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.source, p.x0, p.y0, w, h, 0, 0, w, h);

    var finish = function (blob) {
      if (!blob) {
        state.saving = false;
        setCropBusy(false);
        showToast("Couldn't create the cropped image. Please try again.", 'error');
        return;
      }
      // Some browsers silently fall back to PNG for unsupported encoders.
      if (blob.type && blob.type !== mime && MIME[blob.type]) {
        var actual = MIME[blob.type];
        var parts = splitExt(state.outName);
        state.outName = parts.base + '.' + actual.ext;
        updateFileUI();
      }
      triggerDownload(blob, state.outName);
      state.saving = false;
      setCropBusy(false);
      showToast('Saved ' + state.outName + ' · ' + w + ' × ' + h + ' px', 'success');
    };

    try {
      if (typeof canvas.toBlob === 'function') {
        canvas.toBlob(function (blob) { finish(blob); }, mime, mime === 'image/png' ? undefined : 0.94);
      } else {
        finish(null);
      }
    } catch (err) {
      console.error(err);
      finish(null);
    }
  }

  /* ───────────────────────────── Wire up controls ──────────────────────── */
  els.dropZone.addEventListener('click', function () {
    if (!state.busy) els.fileInput.click();
  });
  els.dropZone.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!state.busy) els.fileInput.click();
    }
  });

  els.fileInput.addEventListener('change', function () {
    var file = els.fileInput.files && els.fileInput.files[0];
    if (file) loadFile(file);
  });

  els.chooseAnotherBtn.addEventListener('click', function () {
    if (!state.busy && !state.saving) els.fileInput.click();
  });

  els.headerNewBtn.addEventListener('click', startOver);
  els.brandBtn.addEventListener('click', function () {
    if (state.busy) return;
    if (state.view === 'editor') startOver();
  });

  els.resetAutoBtn.addEventListener('click', function () {
    if (!state.auto || state.busy) return;
    state.crop = { x: state.auto.crop.x, y: state.auto.crop.y, width: state.auto.crop.width, height: state.auto.crop.height };
    // Reset means reset: release the ratio lock so the detected crop returns exactly.
    state.ratioLocked = false;
    els.ratioLock.checked = false;
    render();
  });

  els.fullImageBtn.addEventListener('click', function () {
    if (!state.source) return;
    setCropPx(0, 0, state.width, state.height);
    if (state.ratioLocked) {
      state.ratioLocked = false;
      els.ratioLock.checked = false;
    }
    render();
  });

  els.ratioLock.addEventListener('change', function () {
    state.ratioLocked = !!els.ratioLock.checked;
    if (state.ratioLocked) applyRatioLock();
    render();
  });

  els.cropBtn.addEventListener('click', saveCroppedImage);

  /* Global drag & drop.
   * Native file drags are inconsistent across browsers and desktops: Chromium
   * exposes "Files", Firefox adds "application/x-moz-file", and Linux file
   * managers (Nautilus on Wayland in particular) may only advertise
   * "text/uri-list", "text/plain" or even an empty type list until drop.
   * We therefore cancel every drag in dragenter/dragover/drop and validate the
   * real payload on drop. Firefox only delivers "drop" if dragover was
   * cancelled, so this works regardless of which type list it shows. The drop
   * overlay is shown only when the drag does not look like plain text. */
  function classifyDrag(e) {
    var dt = e && e.dataTransfer;
    var info = { files: 0, fileLike: false, textOnly: false };
    if (!dt) return info;
    try {
      if (dt.files && dt.files.length > 0) {
        info.files = dt.files.length;
        info.fileLike = true;
      }
    } catch (err) { /* protected mode */ }
    try {
      var items = dt.items;
      if (items && items.length) {
        for (var j = 0; j < items.length; j++) {
          var item = items[j];
          if (item && (item.kind === 'file' || item.type === 'application/x-moz-file')) {
            info.fileLike = true;
          }
        }
      }
    } catch (err2) { /* protected mode */ }
    try {
      var types = dt.types || [];
      var hasText = false;
      for (var i = 0; i < types.length; i++) {
        var type = String(types[i]).toLowerCase();
        if (type === 'files' || type === 'application/x-moz-file' || type === 'text/uri-list') {
          info.fileLike = true;
        }
        if (type === 'text/plain' || type === 'text/html' || type === 'text/plain;charset=utf-8') {
          hasText = true;
        }
      }
      info.textOnly = hasText && !info.fileLike && info.files === 0;
    } catch (err3) { /* ignore */ }
    return info;
  }

  function readDroppedUris(e) {
    var dt = e && e.dataTransfer;
    if (!dt || typeof dt.getData !== 'function') return '';
    try {
      return dt.getData('text/uri-list') || dt.getData('text/plain') || '';
    } catch (err) {
      return '';
    }
  }

  function collectDroppedFiles(dt) {
    var out = [];
    if (!dt) return out;
    try {
      var files = dt.files;
      if (files) {
        for (var i = 0; i < files.length; i++) out.push(files[i]);
      }
    } catch (err) { /* ignore */ }
    if (!out.length) {
      // Some Firefox/Linux drags expose file items but leave .files empty.
      try {
        var items = dt.items;
        if (items) {
          for (var j = 0; j < items.length; j++) {
            var item = items[j];
            if (item && item.kind === 'file' && typeof item.getAsFile === 'function') {
              var file = item.getAsFile();
              if (file) out.push(file);
            }
          }
        }
      } catch (err2) { /* ignore */ }
    }
    return out;
  }

  function showDropOverlay() {
    if (state.view === 'landing') {
      var t = els.dropOverlay.querySelector('strong');
      if (t) t.textContent = 'Drop to crop it';
    } else {
      var t2 = els.dropOverlay.querySelector('strong');
      if (t2) t2.textContent = 'Drop to replace the image';
    }
    els.dropOverlay.hidden = false;
    document.body.classList.add('is-dragging');
  }
  function hideDropOverlay() {
    state.dragCounter = 0;
    els.dropOverlay.hidden = true;
    document.body.classList.remove('is-dragging');
  }

  // Capture phase on window: we see drag/drop before any element-level handler
  // can stop propagation, and cancelling here is what enables the drop in Firefox.
  window.addEventListener('dragenter', function (e) {
    var info = classifyDrag(e);
    e.preventDefault();
    if (!info.textOnly) {
      try { if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; } catch (err) { /* ignore */ }
      state.dragCounter++;
      if (state.dragCounter === 1) showDropOverlay();
    }
  }, true);
  window.addEventListener('dragover', function (e) {
    // Always cancel here, even if types/items are empty or unfamiliar; the
    // payload is checked on drop. This is what makes Nautilus -> Firefox work.
    e.preventDefault();
    try { if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; } catch (err) { /* ignore */ }
  }, true);
  window.addEventListener('dragleave', function () {
    if (!state.dragCounter) return;
    state.dragCounter = Math.max(0, state.dragCounter - 1);
    if (state.dragCounter === 0) hideDropOverlay();
  }, true);
  window.addEventListener('drop', function (e) {
    // Never let Firefox navigate to a dropped local file.
    e.preventDefault();
    hideDropOverlay();
    var files = collectDroppedFiles(e.dataTransfer);
    var count = files.length;
    if (!count) {
      var info = classifyDrag(e);
      if (!info.textOnly || /file:\/\//i.test(readDroppedUris(e))) {
        showToast("The browser didn't expose the dropped file. Use Browse or paste it instead.", 'error');
      }
      return;
    }
    if (state.busy || state.saving) return;
    if (count > 1) showToast('Using the first dropped image.', 'info');
    loadFile(files[0]);
  }, true);

  /* Paste from clipboard */
  window.addEventListener('paste', function (e) {
    if (state.busy || state.saving) return;
    var target = e.target;
    if (target && target.tagName === 'INPUT' && target.type !== 'checkbox' && target.type !== 'file') return;
    var items = (e.clipboardData && e.clipboardData.items) || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].type && items[i].type.indexOf('image/') === 0) {
        var file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          if (!resolveMime(file)) {
            showToast("That clipboard image type isn't supported. Use PNG, JPG or WebP.", 'error');
          } else {
            loadFile(file);
          }
        }
        break;
      }
    }
  });

  /* Keep the stage crisp when the layout changes */
  if (typeof ResizeObserver === 'function') {
    var ro = new ResizeObserver(function () {
      if (state.source && state.view === 'editor') render();
    });
    ro.observe(els.stage);
  }
  window.addEventListener('resize', function () {
    if (state.source && state.view === 'editor') render();
  });

  // Expose a tiny handle for debugging in the console.
  window.CaseCrop = {
    state: state,
    render: render
  };
})();
