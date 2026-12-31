/* CaseCrop — app logic (plain JS, no build step) */
(function () {
  'use strict';

  var Detector = window.CoverDetector;
  var ProfileCatalog = window.CaseCropProfiles;
  var DEFAULT_PROFILE_ID = (ProfileCatalog && ProfileCatalog.defaultProfileId) || 'switch';
  var MIME = {
    'image/png':  { mime: 'image/png',  ext: 'png',  kind: 'PNG'  },
    'image/jpeg': { mime: 'image/jpeg', ext: 'jpg',  kind: 'JPG'  },
    'image/webp': { mime: 'image/webp', ext: 'webp', kind: 'WEBP' }
  };
  var MAX_PIXELS = 100000000;
  var MAX_SIDE = 16384;
  var MAX_CACHED_SOURCES = 3;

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
    profileSelect: $('profileSelect'),
    profileEyebrow: $('profileEyebrow'),
    profileLede: $('profileLede'),
    profileFeatureRatio: $('profileFeatureRatio'),
    ratioLockTitle: $('ratioLockTitle'),
    ratioLockHint: $('ratioLockHint'),
    landingView: $('landingView'),
    editorView: $('editorView'),
    dropZone: $('dropZone'),
    fileInput: $('fileInput'),
    dropOverlay: $('dropOverlay'),
    toastRegion: $('toastRegion'),
    tabList: $('tabList'),
    queueStatus: $('queueStatus'),
    queueText: $('queueText'),
    addImagesBtn: $('addImagesBtn'),
    stage: $('stage'),
    stageCanvas: $('stageCanvas'),
    cropLayer: $('cropLayer'),
    cropBox: $('cropBox'),
    cropGrid: $('cropGrid'),
    cropBadge: $('cropBadge'),
    stageHint: $('stageHint'),
    stageLoading: $('stageLoading'),
    stageLoadingText: $('stageLoadingText'),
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
    profileId: DEFAULT_PROFILE_ID,
    docs: [],               // all open image tabs, in tab order
    activeId: null,
    nextDocId: 1,
    generation: 0,          // bump to cancel in-flight batch work
    queue: [],
    queueRunning: false,
    currentDoc: null,
    batchTotal: 0,
    batchDone: 0,
    batchReady: 0,
    batchUnsupported: 0,
    batchFailures: [],
    batchDocs: [],
    sourceOrder: [],        // ids with cached decoded sources, least-recent first
    drag: null,
    geo: null,
    dragCounter: 0,
    lastStatusKey: '',
    lastSizeText: ''
  };

  /* ───────────────────────────── Helpers ───────────────────────────────── */
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  function activeProfile() {
    if (!ProfileCatalog) return null;
    return ProfileCatalog.get(state.profileId) || ProfileCatalog.getDefault();
  }

  function profileLabel() {
    var profile = activeProfile();
    return profile ? profile.label : 'CaseCrop';
  }

  function ratioLockSpec() {
    var profile = activeProfile();
    return (profile && profile.ratioLock) || { width: 5, height: 8 };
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

  function activeDoc() {
    return getDoc(state.activeId);
  }

  function getDoc(id) {
    for (var i = 0; i < state.docs.length; i++) {
      if (state.docs[i].id === id) return state.docs[i];
    }
    return null;
  }

  function cloneCrop(c) {
    return { x: c.x, y: c.y, width: c.width, height: c.height };
  }

  /* ───────────────────────────── Crop math ─────────────────────────────── */
  function toPx(crop, doc) {
    doc = doc || activeDoc();
    var W = doc ? doc.width : 1, H = doc ? doc.height : 1;
    var x0 = clamp(Math.round(crop.x * W), 0, W);
    var y0 = clamp(Math.round(crop.y * H), 0, H);
    var x1 = clamp(Math.round((crop.x + crop.width) * W), 0, W);
    var y1 = clamp(Math.round((crop.y + crop.height) * H), 0, H);
    if (x1 <= x0) x1 = Math.min(W, x0 + 1);
    if (y1 <= y0) y1 = Math.min(H, y0 + 1);
    return { x0: x0, y0: y0, x1: x1, y1: y1 };
  }

  function pxFromNorm(x0, y0, x1, y1, doc) {
    var W = doc.width, H = doc.height;
    return {
      x0: clamp(Math.round(x0), 0, W), y0: clamp(Math.round(y0), 0, H),
      x1: clamp(Math.round(x1), 0, W), y1: clamp(Math.round(y1), 0, H)
    };
  }

  function normFromPx(p, W, H) {
    return { x: p.x0 / W, y: p.y0 / H, width: (p.x1 - p.x0) / W, height: (p.y1 - p.y0) / H };
  }

  function cropToPx(crop, W, H) {
    var x0 = clamp(Math.round(crop.x * W), 0, W);
    var y0 = clamp(Math.round(crop.y * H), 0, H);
    var x1 = clamp(Math.round((crop.x + crop.width) * W), 0, W);
    var y1 = clamp(Math.round((crop.y + crop.height) * H), 0, H);
    return { x0: x0, y0: y0, x1: Math.max(x0 + 1, x1), y1: Math.max(y0 + 1, y1) };
  }

  function setCropPx(x0, y0, x1, y1, doc) {
    var p = pxFromNorm(Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1), doc);
    doc.crop = normFromPx(p, doc.width, doc.height);
  }

  function pxEqual(a, b) {
    return a.x0 === b.x0 && a.y0 === b.y0 && a.x1 === b.x1 && a.y1 === b.y1;
  }

  function isFullPx(p, doc) {
    return p.x0 === 0 && p.y0 === 0 && p.x1 === doc.width && p.y1 === doc.height;
  }

  function minDim(doc) {
    return Math.max(8, Math.round(Math.min(doc.width, doc.height) * 0.02));
  }

  /* ───────────────────────────── Toasts ────────────────────────────────── */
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

  /* ───────────────────────────── Decoding / caching ─────────────────────── */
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

  function makeThumbnail(source, W, H) {
    try {
      var scale = Math.min(1, 72 / Math.max(W, H));
      var tw = Math.max(1, Math.round(W * scale));
      var th = Math.max(1, Math.round(H * scale));
      var c = document.createElement('canvas');
      c.width = tw;
      c.height = th;
      var x = c.getContext('2d');
      x.fillStyle = '#e9e6df';
      x.fillRect(0, 0, tw, th);
      x.imageSmoothingEnabled = true;
      x.imageSmoothingQuality = 'high';
      x.drawImage(source, 0, 0, tw, th);
      return c.toDataURL('image/jpeg', 0.72);
    } catch (err) {
      return '';
    }
  }

  function touchSource(doc) {
    var i = state.sourceOrder.indexOf(doc.id);
    if (i >= 0) state.sourceOrder.splice(i, 1);
    state.sourceOrder.push(doc.id);
  }

  function adoptSource(doc, handle) {
    doc.source = handle.source;
    doc.closeSource = handle.close;
    touchSource(doc);
    evictSources();
  }

  function evictSources() {
    while (state.sourceOrder.length > MAX_CACHED_SOURCES) {
      var victimIdx = -1;
      for (var i = 0; i < state.sourceOrder.length; i++) {
        if (state.sourceOrder[i] !== state.activeId) { victimIdx = i; break; }
      }
      if (victimIdx < 0) break;
      var victimId = state.sourceOrder.splice(victimIdx, 1)[0];
      var d = getDoc(victimId);
      if (d && d.source) {
        if (d.closeSource) { try { d.closeSource(); } catch (e) { /* ignore */ } }
        d.source = null;
        d.closeSource = null;
      }
    }
  }

  function releaseDoc(doc) {
    doc.closed = true;
    if (doc.closeSource) {
      try { doc.closeSource(); } catch (e) { /* ignore */ }
    }
    doc.source = null;
    doc.closeSource = null;
    var i = state.sourceOrder.indexOf(doc.id);
    if (i >= 0) state.sourceOrder.splice(i, 1);
  }

  function ensureSource(doc) {
    if (doc.source) {
      touchSource(doc);
      return Promise.resolve(doc.source);
    }
    if (doc.pendingSource) return doc.pendingSource;
    var promise = decodeImage(doc.file).then(function (handle) {
      if (doc.pendingSource === promise) doc.pendingSource = null;
      if (doc.closed || state.docs.indexOf(doc) < 0) {
        if (handle.close) { try { handle.close(); } catch (e) { /* ignore */ } }
        throw userError('closed');
      }
      adoptSource(doc, handle);
      return doc.source;
    }, function (err) {
      if (doc.pendingSource === promise) doc.pendingSource = null;
      throw err;
    });
    doc.pendingSource = promise;
    return promise;
  }

  function populateProfileSelector() {
    if (!ProfileCatalog || !els.profileSelect) return;
    els.profileSelect.innerHTML = '';
    ProfileCatalog.list().forEach(function (item) {
      var option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.label;
      els.profileSelect.appendChild(option);
    });
    var profile = activeProfile();
    if (profile) els.profileSelect.value = profile.id;
  }

  function applyProfileUI() {
    var profile = activeProfile();
    if (!profile) return;
    document.body.dataset.profile = profile.id;
    if (els.profileSelect) els.profileSelect.value = profile.id;
    var copy = profile.copy || {};
    if (els.profileEyebrow && copy.landingEyebrow) els.profileEyebrow.textContent = copy.landingEyebrow;
    if (els.profileLede && copy.landingLede) els.profileLede.textContent = copy.landingLede;
    if (els.profileFeatureRatio && copy.featureRatioHtml) els.profileFeatureRatio.innerHTML = copy.featureRatioHtml;
    if (els.ratioLockTitle && copy.ratioLockTitle) els.ratioLockTitle.textContent = copy.ratioLockTitle;
    if (els.ratioLockHint && copy.ratioLockHint) els.ratioLockHint.textContent = copy.ratioLockHint;
    updateDocumentTitle(state.view === 'editor' ? activeDoc() : null);
  }

  function changeProfile(id) {
    if (!ProfileCatalog) return;
    var next = ProfileCatalog.get(id);
    if (!next) {
      var current = activeProfile();
      if (els.profileSelect && current) els.profileSelect.value = current.id;
      return;
    }
    if (next.id === state.profileId) return;
    var hadDocs = state.docs.length > 0;
    state.profileId = next.id;
    if (hadDocs) {
      startOver();
      showToast('Profile changed to ' + next.label + '. Current images were cleared.', 'info');
    }
    applyProfileUI();
  }

  /* ───────────────────────────── Views ─────────────────────────────────── */
  function updateDocumentTitle(doc) {
    if (state.view === 'editor' && doc && doc.status === 'ready') {
      var base = splitExt(doc.displayName).base || doc.displayName || 'Cover';
      document.title = base + ' — ' + profileLabel();
    } else {
      document.title = profileLabel() + ' — cover image cropper';
    }
  }

  function showLanding(focusDrop) {
    state.view = 'landing';
    state.drag = null;
    document.body.dataset.view = 'landing';
    els.editorView.hidden = true;
    els.landingView.hidden = false;
    els.headerNewBtn.hidden = true;
    document.title = profileLabel() + ' — cover image cropper';
    window.scrollTo(0, 0);
    if (focusDrop) {
      setTimeout(function () {
        try { els.dropZone.focus({ preventScroll: true }); } catch (e) { els.dropZone.focus(); }
      }, 30);
    }
  }

  function showEditor(focusStage) {
    state.view = 'editor';
    document.body.dataset.view = 'editor';
    els.landingView.hidden = true;
    els.editorView.hidden = false;
    els.headerNewBtn.hidden = false;
    updateDocumentTitle(activeDoc());
    window.scrollTo(0, 0);
    if (focusStage) {
      setTimeout(function () {
        try { els.stage.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
      }, 0);
    }
  }

  function startOver() {
    state.generation++;
    var docs = state.docs.slice();
    state.docs = [];
    state.queue = [];
    state.queueRunning = false;
    state.currentDoc = null;
    state.activeId = null;
    docs.forEach(function (d) { releaseDoc(d); });
    state.batchTotal = 0;
    state.batchDone = 0;
    state.batchReady = 0;
    state.batchUnsupported = 0;
    state.batchFailures = [];
    state.batchDocs = [];
    els.tabList.innerHTML = '';
    els.queueStatus.hidden = true;
    els.stageLoading.hidden = true;
    els.stageCanvas.style.opacity = '1';
    els.cropLayer.hidden = false;
    els.cropBadge.hidden = false;
    els.ratioLock.checked = false;
    els.ratioLock.disabled = false;
    els.stage.classList.remove('is-adjusting');
    showLanding(true);
  }

  /* ───────────────────────────── Batch intake ──────────────────────────── */
  function makeDoc(file, mime) {
    var id = state.nextDocId++;
    var hasName = !!(file.name && file.name.trim());
    return {
      id: id,
      file: file,
      fileSize: file.size || 0,
      displayName: hasName ? file.name : 'Pasted image',
      mime: mime,
      outName: makeOutputName(hasName ? file.name : '', mime),
      width: 0,
      height: 0,
      status: 'loading',
      crop: { x: 0, y: 0, width: 1, height: 1 },
      auto: null,
      ratioLocked: false,
      hintHidden: false,
      source: null,
      closeSource: null,
      pendingSource: null,
      sourceLoading: false,
      thumb: '',
      saving: false,
      processing: false,
      closed: false,
      batchFinished: false,
      batchOutcome: null
    };
  }

  function handleFiles(inputFiles, options) {
    options = options || {};
    var files = Array.prototype.slice.call(inputFiles || []);
    if (!files.length) return;

    var accepted = [];
    var unsupported = 0;
    for (var i = 0; i < files.length; i++) {
      var mime = resolveMime(files[i]);
      if (mime) accepted.push({ file: files[i], mime: mime });
      else unsupported++;
    }
    if (!accepted.length) {
      showToast("Those files aren't supported. Use PNG, JPG or WebP images.", 'error');
      return;
    }

    if (!state.queueRunning) {
      state.batchTotal = 0;
      state.batchDone = 0;
      state.batchReady = 0;
      state.batchUnsupported = 0;
      state.batchFailures = [];
      state.batchDocs = [];
    }
    state.batchUnsupported += unsupported;

    var wasLanding = state.view !== 'editor' || !state.docs.length;
    var newDocs = [];
    for (var j = 0; j < accepted.length; j++) {
      var doc = makeDoc(accepted[j].file, accepted[j].mime);
      state.docs.push(doc);
      state.queue.push(doc);
      state.batchDocs.push(doc);
      state.batchTotal++;
      newDocs.push(doc);
    }

    if (wasLanding) {
      state.activeId = newDocs[0].id;
      showEditor(true);
    }

    renderTabs();
    if (wasLanding) syncActiveDocUI(activeDoc());
    else if (options.activateNew) selectDoc(newDocs[0].id);
    else updateQueueUI();

    if (!state.queueRunning) {
      state.queueRunning = true;
      processQueue(state.generation);
    }
  }

  function updateQueueUI() {
    if (!state.queueRunning) {
      els.queueStatus.hidden = true;
      return;
    }
    els.queueStatus.hidden = false;
    var total = Math.max(1, state.batchTotal);
    var current = Math.min(total, state.batchDone + 1);
    els.queueText.textContent = total > 1 ? ('Analyzing ' + current + ' of ' + total + '…') : 'Analyzing…';
  }

  async function processQueue(generation) {
    updateQueueUI();
    try {
      while (generation === state.generation && state.queue.length) {
        var doc = state.queue.shift();
        if (!doc) { continue; }
        state.currentDoc = doc;
        if (doc.closed) {
          if (!doc.batchFinished) {
            doc.batchFinished = true;
            doc.batchOutcome = 'removed';
          }
          updateQueueUI();
          continue;
        }

        doc.processing = true;
        if (doc.id === state.activeId) syncActiveDocUI(doc);
        updateQueueUI();
        await nextPaint();
        if (generation !== state.generation) return;

        var handle = null;
        var error = null;
        var outcome = 'skip';
        try {
          handle = await decodeImage(doc.file);
          if (generation !== state.generation) {
            if (handle.close) { try { handle.close(); } catch (e) { /* ignore */ } }
            return;
          }
          if (doc.closed || state.docs.indexOf(doc) < 0) {
            outcome = 'skip';
          } else {
            var W = handle.width, H = handle.height;
            if (!W || !H) throw userError("We couldn't read that image. Try exporting it as PNG, JPG or WebP.");
            if (W < 24 || H < 24) throw userError('That image is too small to crop. Use one at least 24 × 24 pixels.');
            if (W > MAX_SIDE || H > MAX_SIDE || W * H > MAX_PIXELS) {
              throw userError('That image is too large to process here (limit: 100 megapixels and 16384 px per side).');
            }
            var imageData = makeWorkImage(handle.source, W, H);
            var result = Detector.detectCover(imageData, activeProfile() ? activeProfile().detector : undefined);
            if (generation !== state.generation) {
              if (handle.close) { try { handle.close(); } catch (e) { /* ignore */ } }
              return;
            }
            if (doc.closed || state.docs.indexOf(doc) < 0) {
              outcome = 'skip';
            } else {
              var autoPx = cropToPx(result.crop, W, H);
              if (result.isFull) autoPx = { x0: 0, y0: 0, x1: W, y1: H };
              doc.width = W;
              doc.height = H;
              doc.auto = { px: autoPx, crop: normFromPx(autoPx, W, H), isFull: result.isFull };
              doc.crop = cloneCrop(doc.auto.crop);
              doc.ratioLocked = false;
              doc.hintHidden = false;
              doc.thumb = makeThumbnail(handle.source, W, H);
              adoptSource(doc, handle);
              handle = null;
              doc.status = 'ready';
              outcome = 'success';
            }
          }
        } catch (err) {
          error = err || userError("We couldn't read that image. Try exporting it as PNG, JPG or WebP.");
          outcome = 'error';
        }
        if (handle && handle.close) {
          try { handle.close(); } catch (e) { /* ignore */ }
          handle = null;
        }
        if (generation !== state.generation) return;

        doc.processing = false;
        state.currentDoc = null;

        if (!doc.batchFinished) {
          doc.batchFinished = true;
          doc.batchOutcome = outcome;
          state.batchDone++;
          if (outcome === 'success') {
            state.batchReady++;
            updateTabStatus(doc);
            if (doc.id === state.activeId) syncActiveDocUI(doc);
          } else if (outcome === 'error') {
            if (!doc.closed) {
              state.batchFailures.push({
                name: doc.displayName,
                message: (error && error.userMessage) || "We couldn't read that image. Try exporting it as PNG, JPG or WebP."
              });
              removeDoc(doc, {});
            }
          }
        }
        updateQueueUI();
      }
    } finally {
      if (generation === state.generation) {
        state.queueRunning = false;
        state.currentDoc = null;
        updateQueueUI();
        finalizeBatch();
      }
    }
  }

  function finalizeBatch() {
    var ready = state.batchReady;
    var fails = state.batchFailures.length;
    var skipped = state.batchUnsupported;
    var total = state.batchTotal;
    if (!total && !fails && !skipped) return;

    var skipText = skipped ? (skipped + (skipped === 1 ? ' file skipped' : ' files skipped') + ' (not PNG, JPG or WebP)') : '';
    if (ready === 0) {
      var msg = fails === 1 ? state.batchFailures[0].message : (fails ? (fails + " images couldn't be read.") : "Those files aren't supported. Use PNG, JPG or WebP images.");
      if (skipped) msg += ' ' + skipText + '.';
      showToast(msg, 'error');
      return;
    }
    if (total === 1 && fails === 0 && skipped === 0) {
      var doc = state.batchDocs[0];
      if (doc && state.docs.indexOf(doc) >= 0 && doc.status === 'ready') {
        var p = toPx(doc.crop, doc);
        var full = isFullPx(p, doc);
        if (full) showToast('Full image kept — no clear case border found.', 'info');
        else showToast('Cover detected · ' + (p.x1 - p.x0) + ' × ' + (p.y1 - p.y0) + ' px', 'success');
      }
      return;
    }
    var parts = [ready + (ready === 1 ? ' image ready' : ' images ready')];
    if (fails) parts.push(fails + " couldn't be read");
    if (skipped) parts.push(skipText);
    showToast(parts.join(' · '), fails || skipped ? 'info' : 'success');
  }

  /* ───────────────────────────── Removing docs ─────────────────────────── */
  function removeDoc(doc, opts) {
    opts = opts || {};
    var idx = state.docs.indexOf(doc);
    if (idx < 0) return false;
    var wasActive = state.activeId === doc.id;
    var hadTabFocus = !!opts.focusTab || els.tabList.contains(document.activeElement);

    if (state.batchDocs.indexOf(doc) >= 0) {
      if (!doc.batchFinished) {
        doc.batchFinished = true;
        doc.batchOutcome = 'removed';
        state.batchTotal = Math.max(state.batchDone, state.batchTotal - 1);
      } else if (state.queueRunning && doc.batchOutcome === 'success') {
        doc.batchOutcome = 'removed';
        state.batchReady = Math.max(0, state.batchReady - 1);
        state.batchDone = Math.max(0, state.batchDone - 1);
        state.batchTotal = Math.max(state.batchDone, state.batchTotal - 1);
      }
    }
    var qi = state.queue.indexOf(doc);
    if (qi >= 0) state.queue.splice(qi, 1);
    releaseDoc(doc);
    state.docs.splice(idx, 1);

    if (!state.docs.length) {
      if (opts.cancelQueue) {
        state.generation++;
        state.queue = [];
        state.queueRunning = false;
        state.currentDoc = null;
      }
      state.activeId = null;
      state.drag = null;
      state.lastStatusKey = '';
      state.lastSizeText = '';
      els.stage.classList.remove('is-adjusting');
      els.tabList.innerHTML = '';
      updateQueueUI();
      showLanding(!!opts.focusTab);
      return true;
    }

    var next = state.docs[idx] || state.docs[idx - 1];
    if (wasActive) {
      state.activeId = next.id;
      state.lastStatusKey = '';
      state.lastSizeText = '';
      renderTabs({ focusTabId: hadTabFocus ? next.id : undefined });
      activateCurrentDoc();
    } else {
      renderTabs({ focusTabId: hadTabFocus ? state.activeId : undefined });
    }
    return true;
  }

  function closeDoc(id) {
    var doc = getDoc(id);
    if (!doc) return;
    removeDoc(doc, { focusTab: true, cancelQueue: true });
  }

  /* ───────────────────────────── Tabs ──────────────────────────────────── */
  function tabKeyFor(doc) {
    if (!doc || doc.status !== 'ready') return 'loading';
    return statusKeyFor(doc, toPx(doc.crop, doc));
  }

  function tabLabelForKey(key) {
    return key === 'auto' ? 'Auto crop'
      : key === 'full' ? 'Full image'
      : key === 'manual' ? 'Manual crop'
      : 'Analyzing…';
  }

  function updateTabStatus(doc) {
    if (!doc) return;
    var tab = els.tabList.querySelector('.doc-tab[data-tab-id="' + doc.id + '"]');
    if (!tab) return;
    var key = tabKeyFor(doc);
    tab.dataset.state = key;
    var stateEl = tab.querySelector('.tab-state');
    if (stateEl) stateEl.textContent = tabLabelForKey(key);
    var main = tab.querySelector('.tab-main');
    if (main) main.setAttribute('aria-label', doc.displayName + ' — ' + tabLabelForKey(key));
    var thumb = tab.querySelector('.tab-thumb');
    if (thumb && doc.status === 'ready' && doc.thumb && !thumb.querySelector('img')) {
      thumb.innerHTML = '';
      var img = document.createElement('img');
      img.src = doc.thumb;
      img.alt = '';
      img.draggable = false;
      thumb.appendChild(img);
    }
  }

  function scrollActiveTabIntoView(id) {
    var tab = els.tabList.querySelector('.doc-tab[data-tab-id="' + id + '"]');
    if (!tab) return;
    var list = els.tabList;
    var left = tab.offsetLeft;
    var right = left + tab.offsetWidth;
    if (left < list.scrollLeft) {
      list.scrollLeft = Math.max(0, left - 8);
    } else if (right > list.scrollLeft + list.clientWidth) {
      list.scrollLeft = right - list.clientWidth + 8;
    }
  }

  function renderTabs(options) {
    options = options || {};
    var prevScroll = els.tabList.scrollLeft;
    var activeEl = document.activeElement;
    var focusTabId = options.focusTabId;
    var focusClose = false;
    if (!focusTabId && activeEl && els.tabList.contains(activeEl)) {
      var wrap = activeEl.closest ? activeEl.closest('.doc-tab') : null;
      if (wrap) {
        focusTabId = Number(wrap.dataset.tabId);
        focusClose = activeEl.classList.contains('tab-close');
      }
    }

    els.tabList.innerHTML = '';
    state.docs.forEach(function (doc) {
      var key = tabKeyFor(doc);
      var tab = document.createElement('div');
      tab.className = 'doc-tab';
      tab.dataset.tabId = String(doc.id);
      tab.dataset.state = key;
      tab.dataset.active = doc.id === state.activeId ? 'true' : 'false';
      tab.setAttribute('role', 'presentation');

      var main = document.createElement('button');
      main.type = 'button';
      main.className = 'tab-main';
      main.id = 'tab-' + doc.id;
      main.setAttribute('role', 'tab');
      main.setAttribute('aria-controls', 'editorView');
      main.setAttribute('aria-selected', doc.id === state.activeId ? 'true' : 'false');
      main.setAttribute('aria-label', doc.displayName + ' — ' + tabLabelForKey(key));
      main.title = doc.displayName;
      main.tabIndex = doc.id === state.activeId ? 0 : -1;

      var thumb = document.createElement('span');
      thumb.className = 'tab-thumb';
      if (doc.status === 'ready' && doc.thumb) {
        var img = document.createElement('img');
        img.src = doc.thumb;
        img.alt = '';
        img.draggable = false;
        thumb.appendChild(img);
      } else {
        var sp = document.createElement('span');
        sp.className = 'spinner spinner-dark';
        sp.setAttribute('aria-hidden', 'true');
        thumb.appendChild(sp);
      }

      var text = document.createElement('span');
      text.className = 'tab-text';
      var name = document.createElement('span');
      name.className = 'tab-name';
      name.textContent = doc.displayName;
      var stateEl = document.createElement('span');
      stateEl.className = 'tab-state';
      stateEl.textContent = tabLabelForKey(key);
      text.appendChild(name);
      text.appendChild(stateEl);
      main.appendChild(thumb);
      main.appendChild(text);
      main.addEventListener('click', function () { selectDoc(doc.id); });

      var close = document.createElement('button');
      close.type = 'button';
      close.className = 'tab-close';
      close.dataset.closeId = String(doc.id);
      close.setAttribute('aria-label', 'Close ' + doc.displayName);
      close.title = 'Close image';
      close.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      close.addEventListener('click', function (ev) {
        ev.stopPropagation();
        closeDoc(doc.id);
      });

      tab.appendChild(main);
      tab.appendChild(close);
      els.tabList.appendChild(tab);
    });

    els.tabList.scrollLeft = prevScroll;
    if (focusTabId != null) {
      var wanted = els.tabList.querySelector('.doc-tab[data-tab-id="' + focusTabId + '"]');
      if (wanted) {
        var target = focusClose ? wanted.querySelector('.tab-close') : wanted.querySelector('.tab-main');
        if (target) {
          try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
        }
      }
    }
    scrollActiveTabIntoView(state.activeId);
  }

  function onTabListKeyDown(e) {
    var main = e.target && e.target.closest ? e.target.closest('.tab-main') : null;
    if (!main) return;
    var wrap = main.closest('.doc-tab');
    if (!wrap) return;
    var id = Number(wrap.dataset.tabId);
    var idx = -1;
    for (var i = 0; i < state.docs.length; i++) {
      if (state.docs[i].id === id) { idx = i; break; }
    }
    if (idx < 0) return;
    var next = -1;
    if (e.key === 'ArrowRight') next = (idx + 1) % state.docs.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + state.docs.length) % state.docs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = state.docs.length - 1;
    else return;
    e.preventDefault();
    if (next !== idx) selectDoc(state.docs[next].id, { focusTab: true });
  }

  function selectDoc(id, opts) {
    opts = opts || {};
    var doc = getDoc(id);
    if (!doc) return;
    var changed = state.activeId !== id;
    if (!changed && !opts.force) {
      scrollActiveTabIntoView(id);
      return;
    }
    state.activeId = id;
    state.drag = null;
    els.stage.classList.remove('is-adjusting');
    state.lastStatusKey = '';
    state.lastSizeText = '';
    renderTabs({ focusTabId: opts.focusTab ? id : undefined });
    activateCurrentDoc();
  }

  function activateCurrentDoc() {
    var doc = activeDoc();
    if (!doc) return;
    if (doc.status === 'ready' && !doc.source) {
      loadActiveSource(doc);
      return;
    }
    syncActiveDocUI(doc);
  }

  function loadActiveSource(doc) {
    if (!doc || doc.closed || doc.sourceLoading) return;
    doc.sourceLoading = true;
    syncActiveDocUI(doc);
    ensureSource(doc).then(function () {
      doc.sourceLoading = false;
      if (doc.closed) return;
      if (state.activeId === doc.id) {
        state.lastStatusKey = '';
        state.lastSizeText = '';
        syncActiveDocUI(doc);
      }
    }).catch(function (err) {
      doc.sourceLoading = false;
      if (doc.closed || (err && err.userMessage === 'closed')) return;
      showToast("Couldn't reload " + doc.displayName + '. Try adding it again.', 'error');
      removeDoc(doc, {});
    });
  }

  /* ───────────────────────────── Inspector / UI sync ───────────────────── */
  function statusKeyFor(doc, p) {
    var auto = doc.auto;
    if (auto && pxEqual(p, auto.px)) return auto.isFull ? 'full' : 'auto';
    return 'manual';
  }

  function updateFileUI(doc) {
    doc = doc || activeDoc();
    if (!doc) return;
    var info = MIME[doc.mime] || MIME['image/jpeg'];
    els.fileKind.textContent = info.kind;
    els.fileKind.dataset.kind = info.kind;
    els.fileName.textContent = doc.displayName || 'cover';
    els.fileName.title = doc.displayName || 'cover';
    els.fileMeta.textContent = doc.status === 'ready'
      ? (doc.width + ' × ' + doc.height + ' px' + (doc.fileSize ? ' · ' + formatBytes(doc.fileSize) : ''))
      : (formatBytes(doc.fileSize || 0) + ' · ' + (doc.sourceLoading ? 'loading preview…' : 'analyzing…'));
    els.outName.textContent = doc.outName;
  }

  function updateActionControls(doc) {
    var ready = !!doc && doc.status === 'ready' && !!doc.source && !doc.sourceLoading;
    els.cropBtn.disabled = !ready || !!doc.saving;
    els.cropBtn.classList.toggle('is-busy', !!(doc && doc.saving));
    els.cropBtnLabel.textContent = doc && doc.saving ? 'Saving image…' : 'Crop & save image';
    els.chooseAnotherBtn.disabled = false;
    els.ratioLock.disabled = !ready;
    if (!ready || !doc.auto) {
      els.resetAutoBtn.disabled = true;
      els.fullImageBtn.disabled = true;
    }
  }

  function updateLoadingInspector(doc, text) {
    els.detectionPanel.dataset.state = 'loading';
    els.statusTitle.textContent = text;
    els.statusText.textContent = doc && doc.status === 'ready'
      ? 'Preparing the image preview.'
      : (doc && doc.processing ? 'Analyzing edges and the plastic border.' : 'Waiting in the queue.');
    els.statusIcon.innerHTML = '<span class="spinner spinner-dark" aria-hidden="true"></span>';
    els.autoBadge.dataset.state = 'loading';
    els.autoBadge.innerHTML = '<span class="spinner spinner-dark" aria-hidden="true"></span><span>' +
      (doc && doc.status === 'ready' ? 'Loading' : 'Analyzing') + '</span>';
    els.resetAutoBtn.disabled = true;
    els.fullImageBtn.disabled = true;
    els.widthOut.textContent = '—';
    els.heightOut.textContent = '—';
    els.ratioOut.textContent = 'Ratio —';
    els.areaOut.textContent = '—';
    state.lastStatusKey = 'loading';
    state.lastSizeText = '';
  }

  function syncActiveDocUI(doc) {
    doc = doc || activeDoc();
    if (!doc) return;
    updateDocumentTitle(doc);
    updateFileUI(doc);
    els.ratioLock.checked = !!doc.ratioLocked;

    var ready = doc.status === 'ready' && !!doc.source && !doc.sourceLoading;
    if (ready) {
      els.stageLoading.hidden = true;
      els.stageCanvas.style.opacity = '1';
      els.cropLayer.hidden = false;
      els.cropBadge.hidden = false;
      els.stageHint.hidden = !!doc.hintHidden;
      updateActionControls(doc);
      render();
    } else {
      els.cropLayer.hidden = true;
      els.cropBadge.hidden = true;
      els.stageCanvas.style.opacity = '0';
      els.stageHint.hidden = true;
      var text;
      if (doc.status === 'ready') text = 'Loading image…';
      else text = doc.processing ? 'Finding the cover…' : 'Queued…';
      els.stageLoading.hidden = false;
      els.stageLoadingText.textContent = text;
      updateLoadingInspector(doc, text);
      updateActionControls(doc);
      // Loading docs keep the ready-tab visuals for lazy reloads; update aria/status for queued ones.
      if (doc.status !== 'ready') updateTabStatus(doc);
    }
    scrollActiveTabIntoView(doc.id);
  }

  function syncDetectionUI(doc, p) {
    var key = statusKeyFor(doc, p);
    var auto = doc.auto;
    els.detectionPanel.dataset.state = key;
    els.resetAutoBtn.disabled = !auto || pxEqual(p, auto.px);
    els.fullImageBtn.disabled = isFullPx(p, doc);

    if (key !== state.lastStatusKey) {
      var info = STATUS[key];
      els.statusTitle.textContent = info.title;
      els.statusText.textContent = info.text;
      els.statusIcon.innerHTML = key === 'auto' ? ICONS.check : key === 'full' ? ICONS.frame : ICONS.manual;
      els.autoBadge.dataset.state = key;
      els.autoBadge.innerHTML = info.icon + '<span>' + info.badge + '</span>';
      state.lastStatusKey = key;
      updateTabStatus(doc);
    } else if (key === 'manual' && isFullPx(p, doc)) {
      els.statusText.textContent = 'Using the full image. Reset to auto restores the detected cover.';
    } else if (key === 'manual' && auto) {
      els.statusText.textContent = 'Using your hand-adjusted corners. Reset to auto brings back the detected cover.';
    }
  }

  function syncSizeUI(doc, p) {
    var w = p.x1 - p.x0, h = p.y1 - p.y0;
    var key = w + 'x' + h + (doc.ratioLocked ? 'L' : 'F');
    if (key === state.lastSizeText) return;
    state.lastSizeText = key;
    els.widthOut.textContent = String(w);
    els.heightOut.textContent = String(h);
    els.ratioOut.textContent = 'Ratio ' + (w / h).toFixed(3) + (doc.ratioLocked ? ' · locked' : '');
    els.areaOut.textContent = (w * h / 1000000).toFixed(2) + ' MP';
    els.cropBadge.textContent = w + ' × ' + h + ' px';
  }

  /* ───────────────────────────── Canvas rendering ──────────────────────── */
  function measureGeometry(W, H) {
    var sw = els.stage.clientWidth, sh = els.stage.clientHeight;
    if (!sw || !sh || !W || !H) return null;
    var pad = clamp(Math.round(Math.min(sw, sh) * 0.05), 16, 28);
    var availW = Math.max(1, sw - pad * 2);
    var availH = Math.max(1, sh - pad * 2);
    var scale = Math.min(availW / W, availH / H);
    var dw = W * scale, dh = H * scale;
    return { sw: sw, sh: sh, pad: pad, scale: scale, dw: dw, dh: dh, ox: (sw - dw) / 2, oy: (sh - dh) / 2 };
  }

  function render() {
    var doc = activeDoc();
    if (!doc || state.view !== 'editor' || doc.status !== 'ready' || !doc.source || doc.sourceLoading) return;
    var geo = measureGeometry(doc.width, doc.height);
    if (!geo) return;
    state.geo = geo;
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
    ctx.drawImage(doc.source, geo.ox, geo.oy, geo.dw, geo.dh);
    canvas.style.opacity = '1';
    els.cropLayer.hidden = false;
    els.cropBadge.hidden = false;

    ctx.strokeStyle = 'rgba(255,255,255,.13)';
    ctx.lineWidth = 1;
    ctx.strokeRect(geo.ox + 0.5, geo.oy + 0.5, Math.max(0, geo.dw - 1), Math.max(0, geo.dh - 1));

    var p = toPx(doc.crop, doc);
    var x = geo.ox + p.x0 * geo.scale;
    var y = geo.oy + p.y0 * geo.scale;
    var w = (p.x1 - p.x0) * geo.scale;
    var h = (p.y1 - p.y0) * geo.scale;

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

    syncSizeUI(doc, p);
    syncDetectionUI(doc, p);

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
    var doc = activeDoc();
    if (!doc || doc.status !== 'ready') return;
    var W = doc.width, H = doc.height;
    var p = toPx(doc.crop, doc);
    var m = cornerMeta(corner);
    var anchorX = p[m.ax], anchorY = p[m.ay];
    var maxW = m.dx > 0 ? W - anchorX : anchorX;
    var maxH = m.dy > 0 ? H - anchorY : anchorY;
    if (maxW < 1 || maxH < 1) return;
    var wantW = clamp(m.dx > 0 ? ix - anchorX : anchorX - ix, 0, maxW);
    var wantH = clamp(m.dy > 0 ? iy - anchorY : anchorY - iy, 0, maxH);
    var w, h;

    if (doc.ratioLocked) {
      var kMax = Math.max(1, Math.min(Math.floor(maxW / ratioLockSpec().width), Math.floor(maxH / ratioLockSpec().height)));
      var kMin = Math.min(kMax, Math.max(1, Math.ceil(minDim(doc) / ratioLockSpec().width)));
      var k = Math.round((wantW / ratioLockSpec().width + wantH / ratioLockSpec().height) / 2);
      k = clamp(k, kMin, kMax);
      w = ratioLockSpec().width * k;
      h = ratioLockSpec().height * k;
    } else {
      var loW = Math.min(Math.floor(maxW), minDim(doc));
      var loH = Math.min(Math.floor(maxH), minDim(doc));
      w = clamp(Math.round(wantW), loW, Math.max(loW, Math.floor(maxW)));
      h = clamp(Math.round(wantH), loH, Math.max(loH, Math.floor(maxH)));
    }

    var x0 = m.dx > 0 ? anchorX : anchorX - w;
    var y0 = m.dy > 0 ? anchorY : anchorY - h;
    setCropPx(x0, y0, x0 + w, y0 + h, doc);
  }

  function nudgeCorner(corner, ddx, ddy, big) {
    var doc = activeDoc();
    if (!doc || doc.status !== 'ready') return;
    var p = toPx(doc.crop, doc);
    var m = cornerMeta(corner);
    var step = big ? 10 : 1;
    if (!doc.ratioLocked) {
      var cx = (m.dx > 0 ? p.x1 : p.x0) + ddx * step;
      var cy = (m.dy > 0 ? p.y1 : p.y0) + ddy * step;
      applyCorner(corner, cx, cy);
    } else {
      var grow = (ddx * m.dx + ddy * m.dy) > 0;
      var kW = Math.round((p.x1 - p.x0) / ratioLockSpec().width);
      var kMax = Math.max(1, Math.min(Math.floor((m.dx > 0 ? doc.width - p[m.ax] : p[m.ax]) / ratioLockSpec().width),
                                     Math.floor((m.dy > 0 ? doc.height - p[m.ay] : p[m.ay]) / ratioLockSpec().height)));
      var kMin = Math.min(kMax, Math.max(1, Math.ceil(minDim(doc) / ratioLockSpec().width)));
      var stepK = big ? 5 : 1;
      var k = clamp(kW + (grow ? stepK : -stepK), kMin, kMax);
      var w = ratioLockSpec().width * k, h = ratioLockSpec().height * k;
      var x0 = m.dx > 0 ? p[m.ax] : p[m.ax] - w;
      var y0 = m.dy > 0 ? p[m.ay] : p[m.ay] - h;
      setCropPx(x0, y0, x0 + w, y0 + h, doc);
    }
    hideStageHint(doc);
    els.stage.classList.add('is-adjusting');
    render();
  }

  function applyRatioLock(doc) {
    if (!doc) return;
    var p = toPx(doc.crop, doc);
    var W = doc.width, H = doc.height;
    var cx = (p.x0 + p.x1) / 2, cy = (p.y0 + p.y1) / 2;
    var area = (p.x1 - p.x0) * (p.y1 - p.y0);
    var k = Math.max(1, Math.round(Math.sqrt(area / (ratioLockSpec().width * ratioLockSpec().height))));
    var maxW = 2 * Math.min(cx, W - cx);
    var maxH = 2 * Math.min(cy, H - cy);
    var kFit = Math.max(1, Math.min(Math.floor(maxW / ratioLockSpec().width), Math.floor(maxH / ratioLockSpec().height)));
    k = Math.min(k, kFit);
    var w = ratioLockSpec().width * k, h = ratioLockSpec().height * k;
    var x0 = Math.round(cx - w / 2), y0 = Math.round(cy - h / 2);
    x0 = clamp(x0, 0, W - w);
    y0 = clamp(y0, 0, H - h);
    setCropPx(x0, y0, x0 + w, y0 + h, doc);
  }

  function hideStageHint(doc) {
    if (doc) doc.hintHidden = true;
    els.stageHint.hidden = true;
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
      var doc = activeDoc();
      if (!doc || doc.status !== 'ready' || !doc.source || doc.sourceLoading) return;
      e.preventDefault();
      // Cancel default pointer behaviour (text selection) but keep the handle
      // keyboard-focusable: Firefox does not focus a button whose pointerdown
      // is cancelled, so do it explicitly for arrow-key nudging after a drag.
      try { btn.focus({ preventScroll: true }); } catch (err) { btn.focus(); }
      state.drag = { corner: corner, pointerId: e.pointerId, button: btn };
      btn.classList.add('is-dragging');
      els.stage.classList.add('is-adjusting');
      try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      hideStageHint(doc);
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
      var doc = activeDoc();
      if (doc && doc.status === 'ready' && doc.source && !state.drag) els.stage.classList.add('is-adjusting');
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
    var doc = activeDoc();
    if (!doc || doc.status !== 'ready' || doc.sourceLoading || doc.saving) return;
    if (!doc.source) {
      ensureSource(doc).then(function () {
        if (!doc.closed && doc.status === 'ready') startSave(doc);
      }).catch(function () { /* handled when preview reloads */ });
      return;
    }
    startSave(doc);
  }

  function startSave(doc) {
    if (doc.saving || !doc.source) return;
    var p = toPx(doc.crop, doc);
    var w = p.x1 - p.x0, h = p.y1 - p.y0;
    if (w < 1 || h < 1) return;
    doc.saving = true;
    if (doc.id === state.activeId) updateActionControls(doc);

    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d');
    var mime = MIME[doc.mime].mime;
    if (mime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(doc.source, p.x0, p.y0, w, h, 0, 0, w, h);

    var finish = function (blob) {
      if (!blob) {
        doc.saving = false;
        if (doc.id === state.activeId) updateActionControls(doc);
        showToast("Couldn't create the cropped image. Please try again.", 'error');
        return;
      }
      if (blob.type && blob.type !== mime && MIME[blob.type]) {
        var actual = MIME[blob.type];
        var parts = splitExt(doc.outName);
        doc.outName = parts.base + '.' + actual.ext;
        if (doc.id === state.activeId) updateFileUI(doc);
      }
      triggerDownload(blob, doc.outName);
      doc.saving = false;
      if (doc.id === state.activeId) updateActionControls(doc);
      showToast('Saved ' + doc.outName + ' · ' + w + ' × ' + h + ' px', 'success');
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
  function openFilePicker() {
    els.fileInput.click();
  }

  els.dropZone.addEventListener('click', openFilePicker);
  els.dropZone.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openFilePicker();
    }
  });
  els.addImagesBtn.addEventListener('click', openFilePicker);
  els.chooseAnotherBtn.addEventListener('click', openFilePicker);

  els.fileInput.addEventListener('change', function () {
    var files = Array.prototype.slice.call(els.fileInput.files || []);
    els.fileInput.value = '';
    if (files.length) handleFiles(files);
  });

  els.headerNewBtn.addEventListener('click', startOver);
  els.brandBtn.addEventListener('click', function () {
    if (state.view === 'editor') startOver();
  });

  els.resetAutoBtn.addEventListener('click', function () {
    var doc = activeDoc();
    if (!doc || doc.status !== 'ready' || !doc.auto) return;
    doc.crop = cloneCrop(doc.auto.crop);
    doc.ratioLocked = false;
    els.ratioLock.checked = false;
    render();
  });

  els.fullImageBtn.addEventListener('click', function () {
    var doc = activeDoc();
    if (!doc || doc.status !== 'ready') return;
    setCropPx(0, 0, doc.width, doc.height, doc);
    doc.ratioLocked = false;
    els.ratioLock.checked = false;
    render();
  });

  els.ratioLock.addEventListener('change', function () {
    var doc = activeDoc();
    if (!doc || doc.status !== 'ready') {
      els.ratioLock.checked = false;
      return;
    }
    doc.ratioLocked = !!els.ratioLock.checked;
    if (doc.ratioLocked) applyRatioLock(doc);
    render();
  });

  els.cropBtn.addEventListener('click', saveCroppedImage);
  els.tabList.addEventListener('keydown', onTabListKeyDown);
  if (els.profileSelect) {
    els.profileSelect.addEventListener('change', function () {
      changeProfile(els.profileSelect.value);
    });
  }

  /* Global drag & drop.
   * Native file drags are inconsistent across browsers and desktops: Chromium
   * exposes "Files", Firefox adds "application/x-moz-file", and Linux file
   * managers (Nautilus on Wayland in particular) may only advertise
   * "text/uri-list", "text/plain" or even an empty type list until drop.
   * Cancel every drag and validate the actual payload on drop. */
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
    var strong = els.dropOverlay.querySelector('strong');
    if (strong) strong.textContent = state.view === 'landing' ? 'Drop to crop' : 'Drop to add images';
    els.dropOverlay.hidden = false;
    document.body.classList.add('is-dragging');
  }
  function hideDropOverlay() {
    state.dragCounter = 0;
    els.dropOverlay.hidden = true;
    document.body.classList.remove('is-dragging');
  }

  // Capture phase on window: see drag/drop before any element-level handler can
  // stop propagation, and cancelling here is what enables the drop in Firefox.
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
    e.preventDefault();
    try { if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; } catch (err) { /* ignore */ }
  }, true);
  window.addEventListener('dragleave', function () {
    if (!state.dragCounter) return;
    state.dragCounter = Math.max(0, state.dragCounter - 1);
    if (state.dragCounter === 0) hideDropOverlay();
  }, true);
  window.addEventListener('drop', function (e) {
    e.preventDefault();
    hideDropOverlay();
    var files = collectDroppedFiles(e.dataTransfer);
    if (!files.length) {
      var info = classifyDrag(e);
      if (!info.textOnly || /file:\/\//i.test(readDroppedUris(e))) {
        showToast("The browser didn't expose the dropped file. Use Browse or paste it instead.", 'error');
      }
      return;
    }
    handleFiles(files);
  }, true);

  /* Paste from clipboard (one or several image items when available) */
  window.addEventListener('paste', function (e) {
    var target = e.target;
    if (target && target.tagName === 'INPUT' && target.type !== 'checkbox' && target.type !== 'file') return;
    var items = (e.clipboardData && e.clipboardData.items) || [];
    var files = [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].type && items[i].type.indexOf('image/') === 0) {
        var file = items[i].getAsFile();
        if (file) files.push(file);
      }
    }
    if (!files.length) return;
    e.preventDefault();
    handleFiles(files, { activateNew: true });
  });

  /* Keep the stage crisp when the layout changes */
  if (typeof ResizeObserver === 'function') {
    var ro = new ResizeObserver(function () {
      var doc = activeDoc();
      if (state.view === 'editor' && doc && doc.status === 'ready' && doc.source && !doc.sourceLoading) render();
    });
    ro.observe(els.stage);
  }
  window.addEventListener('resize', function () {
    var doc = activeDoc();
    if (state.view === 'editor' && doc && doc.status === 'ready' && doc.source && !doc.sourceLoading) render();
  });

  populateProfileSelector();
  applyProfileUI();

  // Expose a tiny handle for debugging and tests.
  window.CaseCrop = {
    state: state,
    render: render
  };
})();
