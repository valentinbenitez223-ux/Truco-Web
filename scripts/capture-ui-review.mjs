import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { startDistServer } from './pwa-test-server.mjs';

const OUT_DIR = resolve(process.cwd(), 'tmp', 'ui-review');
mkdirSync(OUT_DIR, { recursive: true });

const server = await startDistServer();
const browser = await chromium.launch();

const dismissOfflineToastIfShown = async (page) => {
  const closeToast = page.getByTestId('pwa-offline-ready-dismiss');
  if (await closeToast.isVisible().catch(() => false)) {
    await closeToast.click();
  }
};

/**
 * Simulates iPhone Dynamic Island / status bar safe-area insets (--safe-top: 47px, --safe-bottom: 34px)
 * and renders a semi-transparent reference overlay at the top 47px to verify zero overlap.
 */
const injectIosSafeAreaPreview = async (page) => {
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--safe-top', '47px');
    document.documentElement.style.setProperty('--safe-bottom', '34px');
    if (!document.getElementById('ios-status-bar-mock')) {
      const bar = document.createElement('div');
      bar.id = 'ios-status-bar-mock';
      bar.style.cssText =
        'position:fixed;top:0;left:0;right:0;height:47px;z-index:9999;pointer-events:none;display:flex;align-items:center;justify-content:space-between;padding:0 22px;color:rgba(255,255,255,0.88);font:600 13px/1 -apple-system,system-ui,sans-serif;background:linear-gradient(180deg,rgba(0,0,0,0.45),transparent);';
      bar.innerHTML =
        '<span>11:02</span><span style="width:110px;height:28px;border-radius:18px;background:#000;display:inline-block;"></span><span>5G ▂▄▆</span>';
      document.body.appendChild(bar);
    }
  });
  await page.waitForTimeout(80);
};

try {
  // 1) Setup Quick Match Desktop (1280x720)
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    await page.goto(`${server.url}/?seed=42&speed=fast`);
    await page.waitForSelector('[data-testid="setup-screen"]');
    await page.waitForTimeout(160);
    await dismissOfflineToastIfShown(page);
    await page.screenshot({ path: join(OUT_DIR, '01-setup-quick-desktop-1280.png') });

    // Ranked Desktop
    await page.getByTestId('nav-mode-ranked').click();
    await page.waitForSelector('[data-testid="ranked-panel"]');
    await page.screenshot({ path: join(OUT_DIR, '06-setup-ranked-desktop-1280.png') });

    // Tournaments Desktop
    await page.getByTestId('nav-mode-tournaments').click();
    await page.waitForSelector('[data-testid="tournaments-panel"]');
    await page.screenshot({ path: join(OUT_DIR, '07-setup-tournaments-desktop-1280.png') });
    await ctx.close();
  }

  // 2) Mobile iOS 390x844 (Quick, Ranked, Tournaments + Global Settings Modal) with --safe-top: 47px
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await ctx.newPage();
    await page.goto(`${server.url}/?seed=42&speed=fast`);
    await page.waitForSelector('[data-testid="setup-screen"]');
    await dismissOfflineToastIfShown(page);
    await injectIosSafeAreaPreview(page);

    // Viewport-exact (no fullPage) so we confirm CTA "Jugar ahora" enters cleanly above the fold
    await page.screenshot({ path: join(OUT_DIR, '02-setup-quick-mobile-390-ios.png') });

    await page.getByTestId('nav-mode-ranked').click();
    await page.waitForSelector('[data-testid="ranked-panel"]');
    await page.screenshot({ path: join(OUT_DIR, '03-setup-ranked-mobile-390-ios.png') });

    await page.getByTestId('nav-mode-tournaments').click();
    await page.waitForSelector('[data-testid="tournaments-panel"]');
    await page.screenshot({ path: join(OUT_DIR, '04-setup-tournaments-mobile-390-ios.png') });

    await page.getByTestId('setup-settings-btn').click();
    await page.waitForSelector('[data-testid="modal-settings"]');
    await page.waitForTimeout(120);
    await page.screenshot({ path: join(OUT_DIR, '05-setup-settings-modal-390.png') });
    await ctx.close();
  }

  console.log(`Captured 7 setup & iOS safe-area UI review screenshots into ${OUT_DIR}`);
} finally {
  await browser.close();
  await server.close();
}
