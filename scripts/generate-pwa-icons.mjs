import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const ICONS_DIR = join(process.cwd(), 'public', 'icons');
mkdirSync(ICONS_DIR, { recursive: true });

function buildIconSvg(size, maskable = false) {
  // Maskable keeps all foreground artwork strictly inside centered 80% safe zone (scale 0.72)
  const scale = maskable ? 0.72 : 0.88;
  const offset = (size * (1 - scale)) / 2;
  const rx = maskable ? 0 : Math.round(size * 0.18);
  const borderRx = maskable ? 0 : Math.round(size * 0.145);

  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <defs>
        <radialGradient id="felt" cx="50%" cy="38%" r="72%">
          <stop offset="0%" stop-color="#154d38" />
          <stop offset="100%" stop-color="#081f17" />
        </radialGradient>
        <linearGradient id="blade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#256eb8" />
          <stop offset="100%" stop-color="#123d6b" />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="${size}" height="${size}" rx="${rx}" fill="url(#felt)" />
      ${
        maskable
          ? ''
          : `<rect x="${size * 0.04}" y="${size * 0.04}" width="${size * 0.92}" height="${size * 0.92}" rx="${borderRx}" fill="none" stroke="#f2c95c" stroke-opacity="0.55" stroke-width="${Math.max(2, size * 0.02)}" />`
      }
      <g transform="translate(${offset}, ${offset}) scale(${(size * scale) / 100})">
        <!-- Back card shadow -->
        <rect x="19" y="13" width="52" height="76" rx="7" fill="#06120e" fill-opacity="0.45" transform="rotate(-7 45 51)" />
        <!-- Secondary criollo card -->
        <rect x="19" y="11" width="52" height="76" rx="7" fill="#efe9d6" stroke="#c9941a" stroke-width="2" transform="rotate(-7 45 49)" />
        <!-- Main Ancho de Espadas card -->
        <rect x="27" y="11" width="52" height="76" rx="7" fill="#fcfbf7" stroke="#c9941a" stroke-width="2.6" />
        <rect x="31.5" y="15.5" width="43" height="67" rx="4.5" fill="none" stroke="#16241d" stroke-opacity="0.16" stroke-width="1.4" />
        <!-- Top-left index 1 -->
        <text x="36" y="27" font-family="system-ui, sans-serif" font-size="11" font-weight="800" fill="#1d5b9b">1</text>
        <!-- Minimalist Sword (Espada) -->
        <path d="M53 23 L58.5 40 L55.8 55 L63.5 55 L63.5 59.5 L55.8 59.5 L55.8 68.5 L50.2 68.5 L50.2 59.5 L42.5 59.5 L42.5 55 L50.2 55 L47.5 40 Z" fill="url(#blade)" />
        <rect x="49.2" y="68.5" width="7.6" height="3.2" rx="1.2" fill="#c9941a" />
        <circle cx="53" cy="74.5" r="3" fill="#c9941a" />
        <!-- Bottom-right inverted 1 -->
        <text x="70" y="79" font-family="system-ui, sans-serif" font-size="11" font-weight="800" fill="#1d5b9b" text-anchor="end">1</text>
      </g>
    </svg>
  `.trim();
}

function assertPngDimensions(filePath, expectedWidth, expectedHeight) {
  const buf = readFileSync(filePath);
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < sig.length; i += 1) {
    if (buf[i] !== sig[i]) {
      throw new Error(`${filePath}: invalid PNG signature`);
    }
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width !== expectedWidth || height !== expectedHeight) {
    throw new Error(`${filePath}: expected ${expectedWidth}x${expectedHeight}, got ${width}x${height}`);
  }
}

const TARGETS = [
  { name: 'icon-192.png', size: 192, maskable: false },
  { name: 'icon-512.png', size: 512, maskable: false },
  { name: 'icon-512-maskable.png', size: 512, maskable: true },
  { name: 'apple-touch-icon.png', size: 180, maskable: true },
];

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ deviceScaleFactor: 1 });
  const page = await context.newPage();

  for (const target of TARGETS) {
    await page.setViewportSize({ width: target.size, height: target.size });
    const svg = buildIconSvg(target.size, target.maskable);
    await page.setContent(
      `<!doctype html><html><body style="margin:0;padding:0;overflow:hidden;background:#0f3829">${svg}</body></html>`,
    );
    const outPath = join(ICONS_DIR, target.name);
    const pngBuffer = await page.screenshot({ type: 'png', omitBackground: false });
    writeFileSync(outPath, pngBuffer);
    assertPngDimensions(outPath, target.size, target.size);
    console.log(`Generated ${target.name} (${target.size}x${target.size}, ${pngBuffer.length} bytes)`);
  }
} finally {
  await browser.close();
}
