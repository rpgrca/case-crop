#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const require = createRequire(import.meta.url);
const { detectCover } = require('../detector.js');
const { decodePng } = require('../tests/png.js');
const {
  list: listProfiles,
  get: getProfile
} = require('../profiles.js');

const SAMPLES_ROOT = process.env.SAMPLES_DIR
  ? path.resolve(process.env.SAMPLES_DIR)
  : path.join(ROOT, 'tests', 'samples');
const FIXTURES_DIR = process.env.FIXTURES_DIR
  ? path.resolve(process.env.FIXTURES_DIR)
  : path.join(ROOT, 'tests', 'fixtures');
const MANIFEST_FILE = path.join(FIXTURES_DIR, 'manifest.json');
const REVIEW_HTML = path.join(ROOT, 'tests', 'review.html');
const REVIEW_JS = path.join(ROOT, 'tests', 'review.js');
const DETECTOR_JS = path.join(ROOT, 'detector.js');
const PROFILES_JS = path.join(ROOT, 'profiles.js');

const IMAGE_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
};

function profileDirFor(profileId) {
  return path.join(SAMPLES_ROOT, profileId);
}

function cacheDirFor(profileId) {
  return path.join(profileDirFor(profileId), '.cache');
}

function expectedFileFor(profileId) {
  return path.join(profileDirFor(profileId), 'expected.json');
}

function cacheNameFor(name) {
  return crypto.createHash('sha1').update(name).digest('hex').slice(0, 16) + '.png';
}

function cachePathFor(profileId, name) {
  return path.join(cacheDirFor(profileId), cacheNameFor(name));
}

function listProfileImages(profileId) {
  const dir = profileDirFor(profileId);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && IMAGE_TYPES[path.extname(entry.name).toLowerCase()])
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}

function readExpectedFor(profileId) {
  const file = expectedFileFor(profileId);
  if (!fs.existsSync(file)) {
    return { version: 1, tolerancePx: 4, samples: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object') throw new Error('bad file');
    if (!parsed.samples || typeof parsed.samples !== 'object') parsed.samples = {};
    if (typeof parsed.tolerancePx !== 'number') parsed.tolerancePx = 4;
    parsed.version = 1;
    return parsed;
  } catch (err) {
    console.warn(`Warning: could not read ${file}; starting fresh.`);
    return { version: 1, tolerancePx: 4, samples: {} };
  }
}

function readManifest() {
  if (!fs.existsSync(MANIFEST_FILE)) return { version: 1, fixtures: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(MANIFEST_FILE, 'utf8'));
    if (!Array.isArray(parsed.fixtures)) parsed.fixtures = [];
    return parsed;
  } catch (err) {
    throw new Error('Could not parse tests/fixtures/manifest.json: ' + err.message);
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

function clampTolerance(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 4;
  return Math.max(0, Math.min(50, Math.round(n)));
}

function parsePngDataUrl(value) {
  let text = String(value || '');
  const match = /^data:image\/png;base64,(.*)$/is.exec(text);
  if (match) text = match[1];
  else if (text.startsWith('data:')) throw new Error('Uploaded cache must be PNG');
  const buf = Buffer.from(text, 'base64');
  if (buf.length < 24 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
    throw new Error('Invalid PNG cache data');
  }
  return buf;
}

function cropPx(crop, width, height) {
  return {
    x0: Math.round(crop.x * width),
    y0: Math.round(crop.y * height),
    x1: Math.round((crop.x + crop.width) * width),
    y1: Math.round((crop.y + crop.height) * height)
  };
}

function validateCrop(crop) {
  if (!crop || typeof crop !== 'object') throw new Error('Missing crop');
  for (const key of ['x', 'y', 'width', 'height']) {
    if (!Number.isFinite(Number(crop[key]))) throw new Error('Invalid crop.' + key);
  }
  const x = Number(crop.x), y = Number(crop.y), width = Number(crop.width), height = Number(crop.height);
  if (x < -1e-6 || y < -1e-6 || width <= 0 || height <= 0 ||
      x + width > 1.000001 || y + height > 1.000001) {
    throw new Error('Crop is outside the image bounds');
  }
  return { x, y, width, height };
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req, maxBytes = 120 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request too large'));
        req.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function serveFile(res, file, contentType) {
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store'
    });
    res.end(data);
  });
}

async function handleSave(req, res) {
  const raw = await readBody(req);
  let payload;
  try {
    payload = JSON.parse(raw.toString('utf8'));
  } catch (err) {
    return sendJson(res, 400, { error: 'Invalid JSON body' });
  }
  if (!payload || typeof payload !== 'object') {
    return sendJson(res, 400, { error: 'Invalid save payload' });
  }
  const profilePayloads = payload.profiles && typeof payload.profiles === 'object' ? payload.profiles : {};
  const cachePayloads = payload.caches && typeof payload.caches === 'object' ? payload.caches : {};
  const responseProfiles = {};

  for (const profileId of Object.keys(profilePayloads)) {
    const profile = getProfile(profileId);
    if (!profile) throw new Error('Unknown profile: ' + profileId);
    const incoming = profilePayloads[profileId];
    if (!incoming || typeof incoming !== 'object') continue;
    const currentFiles = new Set(listProfileImages(profileId));
    const entries = incoming.entries && typeof incoming.entries === 'object' ? incoming.entries : {};
    const profileCaches = cachePayloads[profileId] && typeof cachePayloads[profileId] === 'object'
      ? cachePayloads[profileId]
      : {};
    const cacheDir = cacheDirFor(profileId);
    fs.mkdirSync(cacheDir, { recursive: true });

    const output = {
      version: 1,
      tolerancePx: clampTolerance(incoming.tolerancePx),
      samples: {}
    };

    for (const name of Object.keys(entries)) {
      if (!currentFiles.has(name)) continue;
      const source = entries[name];
      const crop = validateCrop(source.crop);
      const cachePath = cachePathFor(profileId, name);
      let image;
      if (Object.prototype.hasOwnProperty.call(profileCaches, name)) {
        const png = parsePngDataUrl(profileCaches[name]);
        image = decodePng(png);
        fs.writeFileSync(cachePath, png);
      } else {
        if (!fs.existsSync(cachePath)) {
          throw new Error(`Missing normalized cache for ${profileId}/${name}. Accept/save from the review page.`);
        }
        image = decodePng(cachePath);
      }
      output.samples[name] = {
        width: image.width,
        height: image.height,
        sourceWidth: Number.isFinite(Number(source.sourceWidth)) ? Math.round(Number(source.sourceWidth)) : null,
        sourceHeight: Number.isFinite(Number(source.sourceHeight)) ? Math.round(Number(source.sourceHeight)) : null,
        sourceMtimeMs: Number.isFinite(Number(source.sourceMtimeMs)) ? Number(source.sourceMtimeMs) : null,
        crop,
        cache: path.basename(cachePath)
      };
    }

    writeJson(expectedFileFor(profileId), output);
    const keepCaches = new Set(Object.values(output.samples).map((entry) => entry.cache));
    for (const file of fs.readdirSync(cacheDir)) {
      if (!keepCaches.has(file)) {
        try { fs.unlinkSync(path.join(cacheDir, file)); } catch (err) { /* ignore */ }
      }
    }
    responseProfiles[profileId] = output;
  }

  sendJson(res, 200, { ok: true, profiles: responseProfiles });
}

async function handlePromote(req, res) {
  const raw = await readBody(req);
  let payload;
  try {
    payload = JSON.parse(raw.toString('utf8'));
  } catch (err) {
    return sendJson(res, 400, { error: 'Invalid JSON body' });
  }
  const profileId = String(payload && payload.profile || '');
  const profile = getProfile(profileId);
  if (!profile) return sendJson(res, 400, { error: 'Unknown profile: ' + profileId });
  const name = String(payload && payload.name || '');
  if (!listProfileImages(profileId).includes(name)) {
    return sendJson(res, 400, { error: `Sample not found in tests/samples/${profileId}/: ` + name });
  }
  const png = parsePngDataUrl(payload.cacheData);
  const image = decodePng(png);
  const detection = detectCover(image, profile.detector);
  const box = cropPx(detection.crop, image.width, image.height);

  const manifest = readManifest();
  let manifestEntry = manifest.fixtures.find(
    (entry) => entry.source === name && (entry.profile || 'switch') === profile.id
  ) || null;
  let fixtureName;
  if (manifestEntry) {
    fixtureName = manifestEntry.fixture;
  } else {
    const ext = path.extname(name);
    let slug = path.basename(name, ext).toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'sample';
    if (profile.id !== 'switch') slug = profile.id + '-' + slug;
    const used = new Set(manifest.fixtures.map((entry) => entry.fixture));
    fixtureName = slug + '.png';
    let suffix = 2;
    while (used.has(fixtureName) || fs.existsSync(path.join(FIXTURES_DIR, fixtureName))) {
      fixtureName = slug + '-' + suffix + '.png';
      suffix++;
    }
  }

  fs.mkdirSync(FIXTURES_DIR, { recursive: true });
  fs.writeFileSync(path.join(FIXTURES_DIR, fixtureName), png);

  const title = (typeof payload.title === 'string' && payload.title.trim())
    ? payload.title.trim().slice(0, 180)
    : `promoted sample (${profile.label}): ` + name;
  const entry = {
    fixture: fixtureName,
    source: name,
    profile: profile.id,
    title
  };
  if (detection.isFull) {
    entry.full = true;
  } else {
    entry.box = [box.x0, box.y0, box.x1, box.y1];
    entry.tolerancePx = clampTolerance(payload.tolerancePx);
  }
  if (manifestEntry) {
    Object.assign(manifestEntry, entry);
  } else {
    manifest.fixtures.push(entry);
    manifestEntry = entry;
  }
  writeJson(MANIFEST_FILE, manifest);
  sendJson(res, 200, { ok: true, entry: manifestEntry });
}

async function handleRequest(req, res) {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = url.pathname;

    if (req.method === 'GET' && (pathname === '/' || pathname === '/review.html')) {
      return serveFile(res, REVIEW_HTML, 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && pathname === '/review.js') {
      return serveFile(res, REVIEW_JS, 'text/javascript; charset=utf-8');
    }
    if (req.method === 'GET' && pathname === '/detector.js') {
      return serveFile(res, DETECTOR_JS, 'text/javascript; charset=utf-8');
    }
    if (req.method === 'GET' && pathname === '/profiles.js') {
      return serveFile(res, PROFILES_JS, 'text/javascript; charset=utf-8');
    }
    if (req.method === 'GET' && pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'GET' && pathname === '/api/samples') {
      const samples = [];
      for (const profile of listProfiles()) {
        const expected = readExpectedFor(profile.id);
        for (const name of listProfileImages(profile.id)) {
          const stat = fs.statSync(path.join(profileDirFor(profile.id), name));
          samples.push({
            profile: profile.id,
            profileLabel: profile.label,
            name,
            url: '/samples/' + encodeURIComponent(profile.id) + '/' + encodeURIComponent(name),
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            cacheExists: fs.existsSync(cachePathFor(profile.id, name)),
            tolerancePx: expected.tolerancePx,
            baseline: expected.samples[name] || null
          });
        }
      }
      return sendJson(res, 200, { profiles: listProfiles(), samples });
    }
    if (req.method === 'GET' && pathname.startsWith('/samples/')) {
      const parts = pathname.slice('/samples/'.length).split('/');
      if (parts.length !== 2) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      let profileId, name;
      try {
        profileId = decodeURIComponent(parts[0]);
        name = decodeURIComponent(parts[1]);
      } catch (err) {
        res.writeHead(400);
        res.end('Bad filename');
        return;
      }
      if (!getProfile(profileId) ||
          !name || name !== path.basename(name) || name.includes('\\') || name === '.' || name === '..' ||
          !IMAGE_TYPES[path.extname(name).toLowerCase()]) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const file = path.join(profileDirFor(profileId), name);
      if (!fs.existsSync(file)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      return serveFile(res, file, IMAGE_TYPES[path.extname(name).toLowerCase()]);
    }
    if (req.method === 'POST' && pathname === '/api/save') {
      return await handleSave(req, res);
    }
    if (req.method === 'POST' && pathname === '/api/promote') {
      return await handlePromote(req, res);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (err) {
    sendJson(res, 500, { error: err && err.message ? err.message : 'Server error' });
  }
}

function openBrowser(url) {
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return;
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  } catch (err) { /* ignore */ }
}

function listen(port, attempt = 0) {
  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      if (!res.headersSent) sendJson(res, 500, { error: err.message });
      else res.end();
    });
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && attempt < 10) {
      listen(port + 1, attempt + 1);
      return;
    }
    console.error(err.message);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${port}/`;
    console.log('');
    console.log('CaseCrop sample review');
    console.log('  URL:     ' + url);
    console.log('  Samples: ' + SAMPLES_ROOT + ' (one folder per profile)');
    console.log('  Fixtures:' + FIXTURES_DIR);
    console.log('');
    console.log('Review crops, accept the ones that look right, then click "Save baselines".');
    console.log('Press Ctrl+C to stop. Run "npm run test:samples" for the offline check.');
    console.log('');
    if (!process.env.SAMPLES_NO_OPEN) openBrowser(url);
  });
}

const port = Number(process.env.PORT || 8788);
listen(Number.isFinite(port) ? port : 8788);
