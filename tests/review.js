(() => {
  'use strict';

  const MAX_DIM = 840;
  const state = {
    samples: [],
    saving: false
  };

  const els = {
    cards: document.getElementById('cards'),
    summary: document.getElementById('summary'),
    saveBtn: document.getElementById('saveBtn'),
    acceptAll: document.getElementById('acceptAll'),
    reloadBtn: document.getElementById('reloadBtn'),
    toast: document.getElementById('toast')
  };

  let toastTimer = null;

  function showToast(message, type) {
    els.toast.textContent = message;
    els.toast.className = 'toast' + (type === 'error' ? ' error' : '');
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, type === 'error' ? 6500 : 4600);
  }

  async function api(url, options) {
    const response = await fetch(url, options);
    let data = null;
    try { data = await response.json(); } catch (err) { /* ignore */ }
    if (!response.ok) {
      throw new Error((data && data.error) || ('Request failed: HTTP ' + response.status));
    }
    return data;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return '';
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' MB';
    if (bytes >= 1024) return Math.round(bytes / 1024) + ' KB';
    return bytes + ' B';
  }

  function cropPx(crop, width, height) {
    return {
      x0: Math.round(crop.x * width),
      y0: Math.round(crop.y * height),
      x1: Math.round((crop.x + crop.width) * width),
      y1: Math.round((crop.y + crop.height) * height)
    };
  }

  function cropText(crop, width, height) {
    const box = cropPx(crop, width, height);
    return `${box.x0},${box.y0} → ${box.x1},${box.y1} (${box.x1 - box.x0} × ${box.y1 - box.y0} px)`;
  }

  function compareCrops(current, baseline, tolerancePx) {
    if (current.width !== baseline.width || current.height !== baseline.height) {
      return { matches: false, diff: Infinity };
    }
    const a = cropPx(current.crop, current.width, current.height);
    const b = cropPx(baseline.crop, baseline.width, baseline.height);
    let maxDiff = 0;
    for (const key of ['x0', 'y0', 'x1', 'y1']) {
      maxDiff = Math.max(maxDiff, Math.abs(a[key] - b[key]));
    }
    return { matches: maxDiff <= tolerancePx, diff: maxDiff };
  }

  function cloneBaseline(entry) {
    if (!entry) return null;
    return {
      width: entry.width,
      height: entry.height,
      sourceWidth: entry.sourceWidth,
      sourceHeight: entry.sourceHeight,
      sourceMtimeMs: entry.sourceMtimeMs,
      crop: { ...entry.crop }
    };
  }

  function defaultAccepted(sample) {
    return !!(sample.baseline && sample.matches);
  }

  function refreshDerived(sample) {
    sample.matches = false;
    sample.diff = Infinity;
    if (sample.baseline) {
      const cmp = compareCrops(sample.current, sample.baseline, sample.tolerancePx);
      sample.matches = cmp.matches;
      sample.diff = cmp.diff;
    }
    sample.cacheFresh = !!(
      sample.baseline &&
      sample.cacheExists &&
      Number(sample.baseline.sourceMtimeMs) === Number(sample.mtimeMs) &&
      sample.baseline.width === sample.current.width &&
      sample.baseline.height === sample.current.height
    );
    sample.accepted = defaultAccepted(sample);
  }

  function sampleStatus(sample) {
    if (!sample.baseline) {
      if (sample.accepted) {
        return { cls: 'accepted', label: 'Accepted · unsaved', detail: 'New sample — click Save baselines to freeze this crop.' };
      }
      return { cls: 'new', label: 'No baseline', detail: 'Review the detected crop, then accept it.' };
    }
    if (sample.matches) {
      if (!sample.cacheFresh) {
        return { cls: 'stale', label: 'Matches baseline', detail: 'Normalized cache is missing or stale — Save baselines will refresh it.' };
      }
      return { cls: 'match', label: 'Matches baseline', detail: 'Current crop matches the saved baseline.' };
    }
    if (sample.accepted) {
      return { cls: 'accepted', label: 'Accepted · unsaved', detail: `Accepted new crop (max Δ ${sample.diff} px vs saved baseline).` };
    }
    const diffText = Number.isFinite(sample.diff) ? `max Δ ${sample.diff} px` : 'dimensions changed';
    return { cls: 'changed', label: 'Changed', detail: `Current crop differs from saved baseline (${diffText}).` };
  }

  function needsSave(sample) {
    if (!sample.accepted) return false;
    if (!sample.baseline) return true;
    if (!sample.matches) return true;
    if (!sample.cacheFresh) return true;
    return false;
  }

  function drawOverlay(sample, canvas) {
    const width = sample.current.width;
    const height = sample.current.height;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(sample.canvas, 0, 0);
    const box = cropPx(sample.current.crop, width, height);
    ctx.save();
    ctx.fillStyle = 'rgba(8, 10, 14, 0.6)';
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.rect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
    ctx.fill('evenodd');
    ctx.restore();
    ctx.strokeStyle = '#ff4b58';
    ctx.lineWidth = Math.max(2, Math.round(width * 0.008));
    ctx.strokeRect(box.x0 + 0.5, box.y0 + 0.5,
      Math.max(0, box.x1 - box.x0 - 1), Math.max(0, box.y1 - box.y0 - 1));
  }

  function drawPreview(sample, canvas) {
    const box = cropPx(sample.current.crop, sample.current.width, sample.current.height);
    const cw = Math.max(1, box.x1 - box.x0);
    const ch = Math.max(1, box.y1 - box.y0);
    const scale = Math.min(1, 260 / Math.max(cw, ch));
    const pw = Math.max(1, Math.round(cw * scale));
    const ph = Math.max(1, Math.round(ch * scale));
    canvas.width = pw;
    canvas.height = ph;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sample.canvas, box.x0, box.y0, cw, ch, 0, 0, pw, ph);
  }

  function makeEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function makeCard(sample) {
    if (sample.error) {
      const card = makeEl('div', 'card');
      const head = makeEl('div', 'card-head');
      const wrap = makeEl('div');
      wrap.append(makeEl('div', 'name', sample.name), makeEl('div', 'meta', sample.url || ''));
      head.append(wrap, makeEl('span', 'badge changed', 'Could not read'));
      card.append(head, makeEl('div', 'detail', sample.error));
      return card;
    }

    const card = makeEl('div', 'card');
    const head = makeEl('div', 'card-head');
    const titleWrap = makeEl('div');
    titleWrap.append(
      makeEl('div', 'name', sample.name),
      makeEl('div', 'meta', `${sample.profileLabel || sample.profile} · ${sample.current.sourceWidth} × ${sample.current.sourceHeight} source · work ${sample.current.width} × ${sample.current.height} · ${formatBytes(sample.size)}`)
    );
    const badge = makeEl('span', 'badge');
    head.append(titleWrap, badge);

    const body = makeEl('div', 'body');
    const overlayPane = makeEl('div', 'pane');
    const overlayLabel = makeEl('div', 'pane-label', 'Detected crop');
    const overlayShot = makeEl('div', 'shot');
    const overlayCanvas = document.createElement('canvas');
    overlayShot.appendChild(overlayCanvas);
    overlayPane.append(overlayLabel, overlayShot);

    const previewPane = makeEl('div', 'pane');
    const previewLabel = makeEl('div', 'pane-label', 'Result');
    const previewShot = makeEl('div', 'shot');
    const previewCanvas = document.createElement('canvas');
    previewShot.appendChild(previewCanvas);
    previewPane.append(previewLabel, previewShot);

    const info = makeEl('div', 'info');
    const cropLine = makeEl('div');
    cropLine.append(makeEl('strong', '', 'Crop: '), document.createTextNode(cropText(sample.current.crop, sample.current.width, sample.current.height)));
    const baselineLine = makeEl('div');
    info.append(cropLine, baselineLine);

    body.append(overlayPane, previewPane, info);

    const foot = makeEl('div', 'card-foot');
    const detail = makeEl('div', 'detail');
    const actions = makeEl('div', 'card-actions');
    const acceptBtn = makeEl('button', 'btn small', 'Accept');
    acceptBtn.type = 'button';
    const promoteBtn = makeEl('button', 'btn small', 'Promote to fixture');
    promoteBtn.type = 'button';
    actions.append(acceptBtn, promoteBtn);
    foot.append(detail, actions);
    card.append(head, body, foot);

    sample.ui = {
      card,
      badge,
      baselineLine,
      detail,
      acceptBtn,
      promoteBtn
    };

    drawOverlay(sample, overlayCanvas);
    drawPreview(sample, previewCanvas);

    acceptBtn.addEventListener('click', () => {
      if (!sample.accepted) {
        sample.accepted = true;
      } else if (!(sample.baseline && sample.matches)) {
        sample.accepted = false;
      }
      refreshCard(sample);
    });

    promoteBtn.addEventListener('click', async () => {
      const title = window.prompt(
        'Test title for committed fixture:',
        `real cover ${sample.name}: crop regression`
      );
      if (title === null) return;
      const oldLabel = promoteBtn.textContent;
      promoteBtn.disabled = true;
      promoteBtn.textContent = 'Promoting…';
      try {
        const result = await api('/api/promote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profile: sample.profile,
            name: sample.name,
            title,
            tolerancePx: sample.tolerancePx,
            cacheData: sample.canvas.toDataURL('image/png')
          })
        });
        showToast(`Promoted to tests/fixtures/${result.entry.fixture}. Commit it with tests/fixtures/manifest.json.`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        promoteBtn.disabled = false;
        promoteBtn.textContent = oldLabel;
      }
    });

    return card;
  }

  function refreshCard(sample) {
    if (!sample.ui) return;
    const status = sampleStatus(sample);
    sample.ui.badge.className = 'badge ' + status.cls;
    sample.ui.badge.textContent = status.label;
    sample.ui.detail.textContent = status.detail;
    if (sample.baseline) {
      sample.ui.baselineLine.textContent = 'Baseline: ' +
        cropText(sample.baseline.crop, sample.baseline.width, sample.baseline.height) +
        (sample.matches ? ' · matches' : ' · differs');
    } else {
      sample.ui.baselineLine.textContent = 'Baseline: none yet';
    }
    if (!sample.accepted) {
      sample.ui.acceptBtn.textContent = sample.baseline ? 'Accept new crop' : 'Accept current crop';
      sample.ui.acceptBtn.disabled = false;
    } else if (sample.baseline && sample.matches) {
      sample.ui.acceptBtn.textContent = 'Accepted ✓';
      sample.ui.acceptBtn.disabled = true;
    } else {
      sample.ui.acceptBtn.textContent = 'Undo';
      sample.ui.acceptBtn.disabled = false;
    }
    updateToolbar();
  }

  function updateToolbar() {
    const active = state.samples.filter((sample) => sample.current);
    const total = active.length;
    const errors = state.samples.length - total;
    const newOrChanged = active.filter((sample) => !sample.baseline || !sample.matches).length;
    const pending = active.filter((sample) => needsSave(sample)).length;
    const canAccept = !state.saving && active.some((sample) => (!sample.baseline || !sample.matches) && !sample.accepted);
    const labels = Array.from(new Set(active.map((sample) => sample.profileLabel || sample.profile))).sort();
    const tolerances = Array.from(new Set(active.map((sample) => sample.tolerancePx))).sort((a, b) => a - b);
    const parts = [];
    if (labels.length) parts.push(labels.join(', '));
    parts.push(`${total} sample${total === 1 ? '' : 's'}`);
    if (errors) parts.push(`${errors} unreadable`);
    parts.push(`${newOrChanged} new/changed`);
    parts.push(`${pending} pending save`);
    if (tolerances.length) parts.push(`tolerance ±${tolerances.join('/')} px`);
    els.summary.textContent = parts.join(' · ');
    els.saveBtn.disabled = state.saving || pending === 0;
    els.saveBtn.textContent = state.saving ? 'Saving…' : (pending ? `Save baselines (${pending})` : 'Save baselines');
    els.acceptAll.disabled = state.saving || !canAccept;
    els.reloadBtn.disabled = state.saving;
  }

  function render() {
    els.cards.innerHTML = '';
    if (!state.samples.length) {
      const empty = makeEl('div', 'empty');
      const strong = makeEl('strong', '', 'No images in tests/samples/<profile>');
      empty.append(strong, document.createTextNode('Drop PNG, JPG or WebP cover images into tests/samples/<profile>/ (for example tests/samples/switch/), then click Reload.'));
      els.cards.appendChild(empty);
      updateToolbar();
      return;
    }
    for (const sample of state.samples) {
      const card = makeCard(sample);
      els.cards.appendChild(card);
      if (sample.current) refreshCard(sample);
    }
    updateToolbar();
  }

  async function loadImage(url) {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  }

  async function createSample(meta) {
    const profile = window.CaseCropProfiles ? window.CaseCropProfiles.get(meta.profile) : null;
    if (!profile) throw new Error('Unknown profile: ' + meta.profile);
    const img = await loadImage(meta.url);
    const sourceWidth = img.naturalWidth;
    const sourceHeight = img.naturalHeight;
    if (!sourceWidth || !sourceHeight) throw new Error('Image has no dimensions');
    const scale = Math.min(1, MAX_DIM / Math.max(sourceWidth, sourceHeight));
    const ww = Math.max(16, Math.round(sourceWidth * scale));
    const wh = Math.max(16, Math.round(sourceHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = ww;
    canvas.height = wh;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    // Keep default resampling here to match the app's detector input.
    ctx.drawImage(img, 0, 0, ww, wh);
    const detection = window.CoverDetector.detectCover(ctx.getImageData(0, 0, ww, wh), profile.detector);
    const sample = {
      profile: meta.profile,
      profileLabel: meta.profileLabel || profile.label,
      tolerancePx: Number.isFinite(Number(meta.tolerancePx)) ? Number(meta.tolerancePx) : 4,
      name: meta.name,
      url: meta.url,
      size: meta.size,
      mtimeMs: meta.mtimeMs,
      cacheExists: !!meta.cacheExists,
      canvas,
      current: {
        width: ww,
        height: wh,
        sourceWidth,
        sourceHeight,
        crop: {
          x: detection.crop.x,
          y: detection.crop.y,
          width: detection.crop.width,
          height: detection.crop.height
        }
      },
      baseline: cloneBaseline(meta.baseline)
    };
    refreshDerived(sample);
    return sample;
  }

  async function load() {
    els.saveBtn.disabled = true;
    els.acceptAll.disabled = true;
    els.reloadBtn.disabled = true;
    els.summary.textContent = 'Loading samples…';
    try {
      const data = await api('/api/samples');
      state.samples = [];
      for (const meta of data.samples) {
        try {
          const sample = await createSample(meta);
          state.samples.push(sample);
        } catch (err) {
          state.samples.push({
            profile: meta.profile,
            profileLabel: meta.profileLabel,
            name: meta.name,
            url: meta.url,
            error: err.message || String(err)
          });
        }
      }
      render();
    } catch (err) {
      els.summary.textContent = 'Could not load samples.';
      showToast(err.message, 'error');
    }
  }

  function acceptAllNewOrChanged() {
    for (const sample of state.samples) {
      if (!sample.current) continue;
      if ((!sample.baseline || !sample.matches) && !sample.accepted) {
        sample.accepted = true;
      }
      refreshCard(sample);
    }
  }

  async function save() {
    if (state.saving) return;
    const profiles = {};
    const caches = {};
    for (const sample of state.samples) {
      if (!sample.current) continue;
      let entry = null;
      if (sample.accepted) {
        entry = {
          width: sample.current.width,
          height: sample.current.height,
          sourceWidth: sample.current.sourceWidth,
          sourceHeight: sample.current.sourceHeight,
          sourceMtimeMs: sample.mtimeMs,
          crop: sample.baseline && sample.matches
            ? { ...sample.baseline.crop }
            : { ...sample.current.crop }
        };
      } else if (sample.baseline) {
        entry = {
          width: sample.baseline.width,
          height: sample.baseline.height,
          sourceWidth: sample.baseline.sourceWidth,
          sourceHeight: sample.baseline.sourceHeight,
          sourceMtimeMs: sample.baseline.sourceMtimeMs,
          crop: { ...sample.baseline.crop }
        };
      }
      if (!entry) continue;
      if (!profiles[sample.profile]) {
        profiles[sample.profile] = { tolerancePx: sample.tolerancePx, entries: {} };
      }
      profiles[sample.profile].entries[sample.name] = entry;
      const uploadCache = !sample.cacheFresh && (sample.accepted || !sample.cacheExists);
      if (uploadCache) {
        if (!caches[sample.profile]) caches[sample.profile] = {};
        caches[sample.profile][sample.name] = sample.canvas.toDataURL('image/png');
      }
    }

    state.saving = true;
    updateToolbar();
    try {
      const result = await api('/api/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profiles, caches })
      });
      let savedCount = 0;
      for (const sample of state.samples) {
        if (!sample.current) continue;
        const profileResult = result.profiles && result.profiles[sample.profile];
        const saved = profileResult && profileResult.samples && profileResult.samples[sample.name];
        sample.baseline = saved ? cloneBaseline(saved) : null;
        sample.cacheExists = !!saved;
        if (profileResult && Number.isFinite(Number(profileResult.tolerancePx))) {
          sample.tolerancePx = Number(profileResult.tolerancePx);
        }
        if (saved) savedCount++;
        refreshDerived(sample);
        refreshCard(sample);
      }
      showToast(`Saved baselines for ${savedCount} sample(s).`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      state.saving = false;
      updateToolbar();
    }
  }

  els.saveBtn.addEventListener('click', save);
  els.acceptAll.addEventListener('click', acceptAllNewOrChanged);
  els.reloadBtn.addEventListener('click', load);

  load();
})();
