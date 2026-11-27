import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { createServer as createViteServer } from 'vite';
import { startDistServer } from './pwa-test-server.mjs';

const OUT_DIR = resolve(process.cwd(), 'tmp', 'ui-review');
mkdirSync(OUT_DIR, { recursive: true });

const server = await startDistServer();
const vite = await createViteServer({
  server: { middlewareMode: true },
  appType: 'custom',
});

const browser = await chromium.launch();

const dismissOfflineToastIfShown = async (page) => {
  const closeToast = page.getByTestId('pwa-offline-ready-dismiss');
  if (await closeToast.isVisible().catch(() => false)) {
    await closeToast.click();
  }
};

try {
  // 1) Setup Desktop (1280x720) & Mobile (390x844)
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    await page.goto(`${server.url}/?seed=42&speed=fast`);
    await page.waitForSelector('[data-testid="setup-screen"]');
    await page.waitForTimeout(200);
    await dismissOfflineToastIfShown(page);
    await page.screenshot({ path: join(OUT_DIR, '01-setup-desktop.png') });
    await ctx.close();
  }

  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await ctx.newPage();
    await page.goto(`${server.url}/?seed=42&speed=fast`);
    await page.waitForSelector('[data-testid="setup-screen"]');
    await page.waitForTimeout(200);
    await dismissOfflineToastIfShown(page);
    await page.screenshot({ path: join(OUT_DIR, '02-setup-mobile.png'), fullPage: true });
    await ctx.close();
  }

  // Helper to advance a match cleanly until trick cards + bubble/score are visible
  const playSampleMidHand = async (page) => {
    await page.getByTestId('target-15').click();
    await page.getByTestId('start-match-btn').click();
    await page.waitForSelector('[data-testid="table-screen"]');

    // Trigger Envido or Truco if offered, then play 2 cards so table felt shows real cards
    const envidoBtn = page.getByTestId('action-CALL_ENVIDO');
    if (await envidoBtn.isVisible()) {
      await envidoBtn.click();
    }

    for (let step = 0; step < 10; step += 1) {
      const acceptBtn = page
        .locator(
          '[data-testid="action-ACCEPT_ENVIDO"], [data-testid="action-ACCEPT_TRUCO"], [data-testid="action-CON_FLOR_QUIERO"]',
        )
        .first();
      if (await acceptBtn.isVisible()) {
        await acceptBtn.click();
        await page.waitForTimeout(260);
        continue;
      }

      const trickCards = await page.locator('.trick-card').count();
      const playerTurnCards = await page
        .locator('[data-testid="hand-card"]:not([disabled])')
        .count();
      if (trickCards >= 2 && playerTurnCards >= 1) {
        break;
      }

      const firstCard = page.locator('[data-testid="hand-card"]:not([disabled])').first();
      if ((await firstCard.count()) > 0 && (await firstCard.isVisible())) {
        await firstCard.click();
        await page.waitForTimeout(280);
        continue;
      }

      await page.waitForTimeout(80);
    }

    // Trigger Truco call so active auction banner + bubble are visible in screenshot if legal
    const trucoBtn = page.getByTestId('action-CALL_TRUCO');
    if (await trucoBtn.isVisible()) {
      await trucoBtn.click();
      await page.waitForTimeout(260);
    }
    await dismissOfflineToastIfShown(page);
  };

  // 2) Table Desktop (1280x720)
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    await page.goto(`${server.url}/?seed=42&speed=fast`);
    await playSampleMidHand(page);
    await page.screenshot({ path: join(OUT_DIR, '03-table-desktop.png') });
    await ctx.close();
  }

  // 3) Table Mobile 390x844
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await ctx.newPage();
    await page.goto(`${server.url}/?seed=101&speed=fast`);
    await playSampleMidHand(page);
    await page.screenshot({ path: join(OUT_DIR, '04-table-mobile-390.png') });
    await ctx.close();
  }

  // 4) Table Mobile 360x640
  {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true });
    const page = await ctx.newPage();
    await page.goto(`${server.url}/?seed=101&speed=fast`);
    await playSampleMidHand(page);
    await page.screenshot({ path: join(OUT_DIR, '05-table-mobile-360.png') });
    await ctx.close();
  }

  // 5) Cards Showcase (Bravos, Figures 10/11/12, Pinta 0/1/2/3 cuts, Card Back)
  {
    const cardMod = await vite.ssrLoadModule('/src/ui/card-svg.ts');
    const showcaseCards = [
      { id: '1_espada', suit: 'espada', rank: 1 },
      { id: '1_basto', suit: 'basto', rank: 1 },
      { id: '7_espada', suit: 'espada', rank: 7 },
      { id: '7_oro', suit: 'oro', rank: 7 },
      { id: '10_oro', suit: 'oro', rank: 10 },
      { id: '11_copa', suit: 'copa', rank: 11 },
      { id: '12_espada', suit: 'espada', rank: 12 },
      { id: '10_basto', suit: 'basto', rank: 10 },
      { id: '3_oro', suit: 'oro', rank: 3 },
      { id: '4_copa', suit: 'copa', rank: 4 },
      { id: '5_espada', suit: 'espada', rank: 5 },
      { id: '6_basto', suit: 'basto', rank: 6 },
    ];

    const cardsMarkup = showcaseCards
      .map(
        (c) => `
          <div class="showcase-item">
            <div class="showcase-card">${cardMod.renderCardSvg(c)}</div>
            <div class="showcase-label">${cardMod.getCardAriaLabel(c)}</div>
          </div>
        `,
      )
      .join('');

    const html = `
      <!doctype html>
      <html lang="es-AR">
        <head>
          <meta charset="UTF-8" />
          <style>
            :root {
              --font-ui: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
              --card-paper-top: #fdf8ec;
              --card-paper-bottom: #efe2c6;
              --card-border: #bfa982;
              --card-inner-frame: rgba(58, 42, 20, 0.28);
              --card-bravo-stroke: #c79018;
              --card-bravo-glow: rgba(240, 195, 81, 0.16);
              --card-back-rim: #efe6d0;
              --card-back-bg: #103a2c;
              --card-back-pattern: #d9b55c;
              --suit-espada: #1a548f;
              --suit-espada-light: #4e8fcf;
              --suit-basto: #3d6b2c;
              --suit-basto-accent: #7a4c23;
              --suit-basto-leaf: #4d8c37;
              --suit-oro: #c68408;
              --suit-oro-bright: #f6ce52;
              --suit-copa: #b01e31;
              --suit-copa-bright: #df4d60;
            }
            body {
              margin: 0;
              padding: 24px;
              background: radial-gradient(ellipse at 50% 30%, #16593f 0%, #061b13 100%);
              color: #f7f4ec;
              font-family: var(--font-ui);
            }
            h1 {
              margin: 0 0 16px;
              font-family: Georgia, serif;
              color: #ffdc73;
              font-size: 24px;
            }
            .grid {
              display: grid;
              grid-template-columns: repeat(7, 150px);
              gap: 16px;
            }
            .showcase-item {
              display: flex;
              flex-direction: column;
              align-items: center;
              gap: 6px;
            }
            .showcase-card {
              width: 150px;
              aspect-ratio: 2 / 3;
              border-radius: 11px;
              box-shadow: 0 8px 18px rgba(0,0,0,0.48);
            }
            .showcase-card svg {
              display: block;
              width: 100%;
              height: 100%;
            }
            .showcase-label {
              font-size: 13px;
              font-weight: 700;
              color: #e8dec5;
            }
          </style>
        </head>
        <body>
          ${cardMod.renderSharedSvgDefs()}
          <h1>Baraja Criolla SVG — Bravas, Figuras, La Pinta (0/1/2/3 cortes) y Dorso</h1>
          <div class="grid">
            ${cardsMarkup}
            <div class="showcase-item">
              <div class="showcase-card">${cardMod.renderCardBackSvg()}</div>
              <div class="showcase-label">Dorso Artesanal</div>
            </div>
          </div>
        </body>
      </html>
    `;

    const ctx = await browser.newContext({ viewport: { width: 1220, height: 640 } });
    const page = await ctx.newPage();
    await page.setContent(html);
    await page.screenshot({ path: join(OUT_DIR, '06-cards-showcase.png') });
    await ctx.close();
  }

  console.log(`Captured 6 UI review screenshots into ${OUT_DIR}`);
} finally {
  await browser.close();
  await vite.close();
  await server.close();
}
