#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const require = createRequire(import.meta.url);
const { detectCover } = require('../detector.js');
const { decodePng } = require('../tests/png.js');

const SAMPLES_DIR = process.env.SAMPLES_DIR
  ? path.resolve(process.env.SAMPLES_DIR)
  : path.join(ROOT, 'tests', 'samples');
const EXPECTED_FILE = path.join(SAMPLES_DIR, 'expected.json');

function cropPx(crop, width, height) {
  return {
    x0: Math.round(crop.x * width),
    y0: Math.round(crop.y * height),
    x1: Math.round((crop.x + crop.width) * width),
    y1: Math.round((crop.y + crop.height) * height)
  };
}

if (!fs.existsSync(EXPECTED_FILE)) {
  console.log('No tests/samples/expected.json yet — drop cover images in tests/samples and run "npm run samples:review".');
  process.exit(0);
}

let expected;
try {
  expected = JSON.parse(fs.readFileSync(EXPECTED_FILE, 'utf8'));
} catch (err) {
  console.error('Could not parse tests/samples/expected.json: ' + err.message);
  process.exit(1);
}

const toleranceDefault = Number.isFinite(Number(expected.tolerancePx)) ? Number(expected.tolerancePx) : 4;
const samples = expected.samples && typeof expected.samples === 'object' ? expected.samples : {};
const names = Object.keys(samples).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

if (!names.length) {
  console.log('No sample baselines saved yet — run "npm run samples:review" and accept/save crops.');
  process.exit(0);
}

let failures = 0;
console.log(`Checking ${names.length} sample(s) in ${SAMPLES_DIR} (tolerance ±${toleranceDefault} px)`);
for (const name of names) {
  const entry = samples[name];
  const sourcePath = path.join(SAMPLES_DIR, name);
  const cachePath = path.join(SAMPLES_DIR, '.cache', entry.cache || '');
  if (!fs.existsSync(sourcePath)) {
    console.log(`✗ ${name} — source image is missing (remove its baseline or restore the file)`);
    failures++;
    continue;
  }
  if (!entry.cache || !fs.existsSync(cachePath)) {
    console.log(`✗ ${name} — normalized cache is missing; run "npm run samples:review" and Save baselines`);
    failures++;
    continue;
  }
  if (Number.isFinite(Number(entry.sourceMtimeMs))) {
    const stat = fs.statSync(sourcePath);
    if (Math.abs(stat.mtimeMs - Number(entry.sourceMtimeMs)) > 1) {
      console.log(`✗ ${name} — source image changed since baseline; run "npm run samples:review" and Save baselines`);
      failures++;
      continue;
    }
  }
  try {
    const img = decodePng(cachePath);
    if (entry.width !== img.width || entry.height !== img.height) {
      console.log(`✗ ${name} — cached dimensions changed (${entry.width}x${entry.height} vs ${img.width}x${img.height}); run "npm run samples:review" and Save baselines`);
      failures++;
      continue;
    }
    const result = detectCover(img);
    const actual = cropPx(result.crop, img.width, img.height);
    const expectedBox = cropPx(entry.crop, entry.width, entry.height);
    const tolerance = Number.isFinite(Number(entry.tolerancePx)) ? Number(entry.tolerancePx) : toleranceDefault;
    const keys = ['x0', 'y0', 'x1', 'y1'];
    let maxDiff = 0;
    for (const key of keys) {
      maxDiff = Math.max(maxDiff, Math.abs(actual[key] - expectedBox[key]));
    }
    if (maxDiff <= tolerance) {
      console.log(`✓ ${name} — ${actual.x0},${actual.y0} → ${actual.x1},${actual.y1} (max Δ ${maxDiff} px)`);
    } else {
      failures++;
      console.log(`✗ ${name} — expected ${expectedBox.x0},${expectedBox.y0} → ${expectedBox.x1},${expectedBox.y1}, got ${actual.x0},${actual.y0} → ${actual.x1},${actual.y1} (max Δ ${maxDiff} px, tolerance ±${tolerance})`);
    }
  } catch (err) {
    failures++;
    console.log(`✗ ${name} — ${err.message}`);
  }
}

console.log('');
if (failures) {
  console.log(`${failures} of ${names.length} sample(s) failed.`);
  process.exit(1);
}
console.log(`All ${names.length} sample(s) matched.`);
