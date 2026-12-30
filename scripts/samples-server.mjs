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

const SAMPLES_DIR = process.env.SAMPLES_DIR
  ? path.resolve(process.env.SAMPLES_DIR)
  : path.join(ROOT, 'tests', 'samples');
const CACHE_DIR = path.join(SAMPLES_DIR, '.cache');
const EXPECTED_FILE = path.join(SAMPLES_DIR, 'expected.json');
const FIXTURES_DIR = process.env.FIXTURES_DIR
  ? path.resolve(process.env.FIXTURES_DIR)
  : path.join(ROOT, 'tests', 'fixtures');
const MANIFEST_FILE = path.join(FIXTURES_DIR, 'manifest.json');
const REVIEW_HTML = path.join(ROOT, 'tests', 'review.html');
const REVIEW_JS = path.join(ROOT, 'tests', 'review.js');
const DETECTOR_JS = path.join(ROOT, 'detector.js');

const IMAGE_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
};

function cacheNameFor(name) {
  return crypto.createHash('sha1').update(name).digest('hex').slice(0, 16) + '.png';
}

function cachePathFor(name) {
  return path.join(CACHE_DIR, cacheNameFor(name));
}

function listSampleFiles() {
  if (!fs.existsSync(SAMPLES_DIR)) return [];
  return fs.readdirSync(SAMPLES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && IMAGE_TYPES[path.extname(entry.name).toLowerCase()])
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}

function readExpected() {
  if (!fs.existsSync(EXPECTED_FILE)) {
    return { version: 1, tolerancePx: 4, samples: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(EXPECTED_FILE, 'utf8'));
    if (!parsed || typeof parsed !== 'object') throw new Error('bad file');
    if (!parsed.samples || typeof parsed.samples !== 'object') parsed.samples = {};
    if (typeof parsed.tolerancePx !== 'number') parsed.tolerancePx = 4;
    parsed.version = 1;
    return parsed;
  } catch (err) {
    console.warn('Warning: could not read expected.json; starting fresh.');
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
  const keys = ['x', 'y', 'width', 'height'];
  for (const key of keys) {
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
  const currentFiles = new Set(listSampleFiles());
  const entries = payload.entries && typeof payload.entries === 'object' ? payload.entries : {};
  const caches = payload.caches && typeof payload.caches === 'object' ? payload.caches : {};
  fs.mkdirSync(CACHE_DIR, { recursive: true });

  const output = {
    version: 1,
    tolerancePx: clampTolerance(payload.tolerancePx),
    samples: {}
  };

  for (const name of Object.keys(entries)) {
    if (!currentFiles.has(name)) continue;
    const source = entries[name];
    const crop = validateCrop(source.crop);
    const cachePath = cachePathFor(name);
    let image;
    if (Object.prototype.hasOwnProperty.call(caches, name)) {
      const png = parsePngDataUrl(caches[name]);
      image = decodePng(png);
      fs.writeFileSync(cachePath, png);
    } else {
      if (!fs.existsSync(cachePath)) {
        throw new Error('Missing normalized cache for ' + name + '. Accept/save from the review page.');
      }
      image = decodePng(cachePath);
    }
    const entry = {
      width: image.width,
      height: image.height,
      sourceWidth: Number.isFinite(Number(source.sourceWidth)) ? Math.round(Number(source.sourceWidth)) : null,
      sourceHeight: Number.isFinite(Number(source.sourceHeight)) ? Math.round(Number(source.sourceHeight)) : null,
      sourceMtimeMs: Number.isFinite(Number(source.sourceMtimeMs)) ? Number(source.sourceMtimeMs) : null,
      crop,
      cache: path.basename(cachePath)
    };
    output.samples[name] = entry;
  }

  writeJson(EXPECTED_FILE, output);

  const keepCaches = new Set(Object.values(output.samples).map((entry) => entry.cache));
  for (const file of fs.readdirSync(CACHE_DIR)) {
    if (!keepCaches.has(file)) {
      try { fs.unlinkSync(path.join(CACHE_DIR, file)); } catch (err) { /* ignore */ }
    }
  }
  sendJson(res, 200, { ok: true, expected: output });
}

async function handlePromote(req, res) {
  const raw = await readBody(req);
  let payload;
  try {
    payload = JSON.parse(raw.toString('utf8'));
  } catch (err) {
    return sendJson(res, 400, { error: 'Invalid JSON body' });
  }
  const name = String(payload && payload.name || '');
  if (!listSampleFiles().includes(name)) {
    return sendJson(res, 400, { error: 'Sample not found in tests/samples: ' + name });
  }
  const png = parsePngDataUrl(payload.cacheData);
  const image = decodePng(png);
  const detection = detectCover(image);
  const box = cropPx(detection.crop, image.width, image.height);

  const manifest = readManifest();
  let manifestEntry = manifest.fixtures.find((entry) => entry.source === name) || null;
  let fixtureName;
  if (manifestEntry) {
    fixtureName = manifestEntry.fixture;
  } else {
    const ext = path.extname(name);
    const slug = path.basename(name, ext).toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'sample';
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
    : 'promoted sample: ' + name;
  const entry = {
    fixture: fixtureName,
    source: name,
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
    if (req.method === 'GET' && pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'GET' && pathname === '/api/samples') {
      const expected = readExpected();
      const samples = listSampleFiles().map((name) => {
        const stat = fs.statSync(path.join(SAMPLES_DIR, name));
        return {
          name,
          url: '/samples/' + encodeURIComponent(name),
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          cacheExists: fs.existsSync(cachePathFor(name))
        };
      });
      return sendJson(res, 200, { samples, expected });
    }
    if (req.method === 'GET' && pathname.startsWith('/samples/')) {
      let name;
      try {
        name = decodeURIComponent(pathname.slice('/samples/'.length));
      } catch (err) {
        res.writeHead(400);
        res.end('Bad filename');
        return;
      }
      if (!name || name !== path.basename(name) || name.includes('\\') || name === '.' || name === '..' ||
          !IMAGE_TYPES[path.extname(name).toLowerCase()]) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const file = path.join(SAMPLES_DIR, name);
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
    console.log('  Samples: ' + SAMPLES_DIR);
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
