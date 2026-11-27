import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST_DIR = join(process.cwd(), 'dist');
const MAX_GZIP_BYTES = 1_572_864; // 1.5 MiB

function fail(message) {
  console.error(`PWA build verification failed: ${message}`);
  process.exit(1);
}

const swPath = join(DIST_DIR, 'sw.js');
if (!existsSync(swPath)) {
  fail('dist/sw.js was not generated.');
}
const swSource = readFileSync(swPath, 'utf8');

// Verify AI Web Worker bundle is in the precache manifest
const precacheMatch = swSource.match(/precacheAndRoute\(\s*(\[[\s\S]*?\])\s*[,)]/);
if (!precacheMatch) {
  fail('Could not locate precacheAndRoute([...]) manifest in dist/sw.js.');
}

const urls = [];
const urlRegex = /(?:"url"|url)\s*:\s*"([^"]+)"/g;
let m;
while ((m = urlRegex.exec(precacheMatch[1])) !== null) {
  urls.push(m[1]);
}

const hasAiWorker = urls.some((u) => /^assets\/ai\.worker-.*\.js$/.test(u));
if (!hasAiWorker) {
  fail(`AI worker bundle missing from dist/sw.js precache list: ${urls.join(', ')}`);
}

// Verify no unconditional skipWaiting() call (only inside SKIP_WAITING message handler)
if (!swSource.includes('SKIP_WAITING')) {
  fail('dist/sw.js is missing the SKIP_WAITING message handler.');
}
const withoutGuardedSkip = swSource.replace(
  /["']SKIP_WAITING["']\s*===\s*[^&]+\s*&&\s*self\.skipWaiting\(\)/g,
  '',
);
if (/skipWaiting\s*\(/.test(withoutGuardedSkip)) {
  fail('dist/sw.js contains an unexpected or unconditional skipWaiting() call.');
}

// Verify manifest.webmanifest
const manifestPath = join(DIST_DIR, 'manifest.webmanifest');
if (!existsSync(manifestPath)) {
  fail('dist/manifest.webmanifest was not generated.');
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
if (manifest.id !== '/' || manifest.display !== 'standalone') {
  fail(`Invalid manifest metadata: id=${manifest.id}, display=${manifest.display}`);
}
if (!Array.isArray(manifest.icons) || manifest.icons.length < 3) {
  fail('manifest.webmanifest must declare at least 3 PNG icons (192, 512, 512 maskable).');
}

// Verify real PNG dimensions on dist/icons/*
const expectedPngs = [
  { rel: 'icons/icon-192.png', w: 192, h: 192 },
  { rel: 'icons/icon-512.png', w: 512, h: 512 },
  { rel: 'icons/icon-512-maskable.png', w: 512, h: 512 },
  { rel: 'icons/apple-touch-icon.png', w: 180, h: 180 },
];

for (const item of expectedPngs) {
  const full = join(DIST_DIR, item.rel);
  if (!existsSync(full)) {
    fail(`Missing ${item.rel} in dist/`);
  }
  const buf = readFileSync(full);
  if (buf.readUInt32BE(0) !== 0x89504e47) {
    fail(`${item.rel} is not a valid PNG file.`);
  }
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  if (w !== item.w || h !== item.h) {
    fail(`${item.rel} dimensions mismatch: expected ${item.w}x${item.h}, got ${w}x${h}`);
  }
}

// Measure total gzipped precache budget
let totalRaw = 0;
let totalGzip = 0;
const uniqueFiles = new Set(urls);
for (const rel of uniqueFiles) {
  const full = join(DIST_DIR, rel);
  if (!existsSync(full)) {
    fail(`Precache entry ${rel} does not exist in dist/`);
  }
  const buf = readFileSync(full);
  totalRaw += buf.length;
  totalGzip += gzipSync(buf).length;
}

if (totalGzip > MAX_GZIP_BYTES) {
  fail(`Total gzipped precache ${totalGzip} bytes exceeds budget ${MAX_GZIP_BYTES} bytes.`);
}

console.log(
  `PWA build verified (${uniqueFiles.size} precached assets, ${(totalRaw / 1024).toFixed(1)} KB raw, ${(totalGzip / 1024).toFixed(1)} KB gzip <= 1536 KB). AI worker precached: ${urls.find((u) => /ai\.worker/.test(u))}`,
);
