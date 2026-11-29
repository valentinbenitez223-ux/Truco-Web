import { expect, Page, test } from '@playwright/test';
import { startDistServer } from '../../scripts/pwa-test-server.mjs';

async function waitForNextPersistedSeq(page: Page, prevSeq: number): Promise<number> {
  const table = page.getByTestId('table-screen');
  await expect
    .poll(async () => Number(await table.getAttribute('data-persisted-seq')) || 0, {
      timeout: 8000,
    })
    .toBeGreaterThan(prevSeq);
  return Number(await table.getAttribute('data-persisted-seq')) || 0;
}

test.describe('E2E-04 & TC-21: PWA Offline-First y Actualización Segura (vite preview)', () => {
  test('E2E-04: recarga offline desde Service Worker y juega 3 manos completas en Difícil con Web Worker', async ({
    page,
    context,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?seed=42&speed=fast');

    // Wait until SW is active and controlling this client (via clientsClaim: true on first install)
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await expect
      .poll(async () => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), {
        timeout: 10_000,
      })
      .toBe(true);

    // Verify manifest, Safari iOS apple-touch-icon, and PNG icon assets over HTTP 200 on vite preview
    const pwaAssetsCheck = await page.evaluate(async () => {
      const hasManifestLink = Boolean(document.querySelector('link[rel="manifest"]'));
      const hasAppleIcon = Boolean(document.querySelector('link[rel="apple-touch-icon"]'));
      const paths = [
        '/manifest.webmanifest',
        '/favicon.svg',
        '/icons/icon-192.png',
        '/icons/icon-512.png',
        '/icons/icon-512-maskable.png',
        '/icons/apple-touch-icon.png',
      ];
      const statuses = await Promise.all(paths.map(async (p) => (await fetch(p)).status));
      const manifest = (await (await fetch('/manifest.webmanifest')).json()) as {
        id: string;
        display: string;
        icons: unknown[];
      };
      return { hasManifestLink, hasAppleIcon, statuses, manifest };
    });
    expect(pwaAssetsCheck.hasManifestLink).toBe(true);
    expect(pwaAssetsCheck.hasAppleIcon).toBe(true);
    expect(pwaAssetsCheck.statuses).toEqual([200, 200, 200, 200, 200, 200]);
    expect(pwaAssetsCheck.manifest.id).toBe('/');
    expect(pwaAssetsCheck.manifest.display).toBe('standalone');
    expect(pwaAssetsCheck.manifest.icons.length).toBeGreaterThanOrEqual(3);

    // Switch browser context to offline (Airplane Mode)
    await context.setOffline(true);

    const reloadStart = Date.now();
    await page.reload({ waitUntil: 'domcontentloaded' });
    const wallReloadMs = Date.now() - reloadStart;

    await expect(page.getByTestId('setup-screen')).toBeVisible();
    await expect(page.getByTestId('pwa-offline-badge')).toBeVisible();

    const navDclMs = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0] as
        | PerformanceNavigationTiming
        | undefined;
      return nav ? Math.round(nav.domContentLoadedEventEnd) : 0;
    });
    console.log(
      `[E2E-04] Offline reload timing: domContentLoaded=${navDclMs}ms, wall=${wallReloadMs}ms (target <= 400ms, CI ceiling <= 1500ms)`,
    );
    expect(navDclMs).toBeLessThanOrEqual(1500);

    // Start a 30-point match against Difícil (Baqueano, Bayesian + ISMCTS in Web Worker) while completely offline
    await page.getByTestId('menu-quick-btn').click();
    await page.getByTestId('target-30').click();
    await page.getByTestId('difficulty-select').selectOption('dificil');
    await page.getByTestId('quick-open-settings-btn').click();
    await page.getByTestId('speed-fast').click();
    await page.getByTestId('settings-back-btn').click();
    await expect(page.getByTestId('modal-quick_match')).toBeVisible();
    await page.getByTestId('start-match-btn').click();

    await expect(page.getByTestId('table-screen')).toBeVisible();
    await expect(page.getByTestId('table-screen')).toHaveAttribute('data-ai-runtime', 'worker');
    await expect(page.getByTestId('pwa-offline-badge')).toBeVisible();

    let handsCompleted = 0;
    for (let step = 0; step < 180; step += 1) {
      if (await page.getByTestId('match-over-screen').isVisible()) {
        break;
      }

      const handText = (await page.getByTestId('hand-number-chip').textContent()) ?? '';
      const handNum = Number.parseInt(handText.replace(/\D+/g, ''), 10) || 1;
      if (handNum >= 4 && handsCompleted >= 3) {
        break;
      }

      const nextHand = page.getByTestId('next-hand-btn');
      if (await nextHand.isVisible()) {
        handsCompleted += 1;
        await nextHand.click();
        continue;
      }

      const acceptBtn = page
        .locator(
          '[data-testid="action-ACCEPT_ENVIDO"], [data-testid="action-ACCEPT_TRUCO"], [data-testid="action-CON_FLOR_QUIERO"]',
        )
        .first();
      if (await acceptBtn.isVisible()) {
        await acceptBtn.click();
        continue;
      }

      const card = page.locator('[data-testid="hand-card"]:not([disabled])').first();
      if ((await card.count()) > 0 && (await card.isVisible())) {
        await card.click();
        continue;
      }

      await page.waitForTimeout(60);
    }

    expect(handsCompleted).toBeGreaterThanOrEqual(3);
    const finalSeq = Number(
      await page.getByTestId('table-screen').getAttribute('data-persisted-seq'),
    );
    expect(finalSeq).toBeGreaterThanOrEqual(3);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('TC-21: detecta actualización real de SW, evita recarga automática en mano y preserva IndexedDB al actualizar', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const server = await startDistServer();
    try {
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto(`${server.url}/?seed=77&speed=fast`);

      await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
      });
      await expect
        .poll(async () => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), {
          timeout: 10_000,
        })
        .toBe(true);

      // Reload once so the page starts with an active controller (hadControllerAtLoad === true)
      await page.reload();
      await expect
        .poll(async () => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), {
          timeout: 10_000,
        })
        .toBe(true);

      // Start a match and play 1 card so mid-hand state is persisted in IndexedDB
      await page.getByTestId('menu-quick-btn').click();
      await page.getByTestId('target-15').click();
      await page.getByTestId('start-match-btn').click();
      await expect(page.getByTestId('table-screen')).toBeVisible();

      let seq = await waitForNextPersistedSeq(page, 0);
      const firstCard = page.locator('[data-testid="hand-card"]:not([disabled])').first();
      await firstCard.click();
      seq = await waitForNextPersistedSeq(page, seq);

      // Wait until turn stabilizes on player or HAND_OVER
      await expect
        .poll(
          async () =>
            (await page.locator('[data-testid="hand-card"]:not([disabled])').count()) > 0 ||
            (await page.getByTestId('next-hand-btn').isVisible()) ||
            (await page.locator('[data-testid="action-bar"] button').count()) > 0,
          { timeout: 8000 },
        )
        .toBe(true);
      seq = await waitForNextPersistedSeq(page, seq - 1);
      expect(seq).toBeGreaterThanOrEqual(2);

      const beforeState = await page.evaluate(() => ({
        handCards: Array.from(document.querySelectorAll('[data-testid="hand-card"]')).map((el) =>
          el.getAttribute('data-card-id'),
        ),
        trickCards: Array.from(document.querySelectorAll('.trick-card')).map((el) =>
          el.getAttribute('data-card-id'),
        ),
        score0: document.querySelector('[data-testid="score-team-0"]')?.textContent?.trim(),
        score1: document.querySelector('[data-testid="score-team-1"]')?.textContent?.trim(),
      }));

      // Serve SW v2 from ephemeral local HTTP server and trigger SW update check
      const fetchesBefore = server.getSwFetchCount();
      server.setSwVersion(2);
      const updateDiagnostic = await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg?.update();
        return {
          hasReg: Boolean(reg),
        };
      });
      expect(updateDiagnostic.hasReg).toBe(true);
      expect(server.getSwFetchCount()).toBeGreaterThan(fetchesBefore);

      // Update banner appears with mid-hand warning and does NOT force auto-reload
      await expect(page.getByTestId('pwa-update-banner')).toBeVisible();
      await expect(page.getByTestId('pwa-update-banner')).toContainText(
        'Podés actualizar al terminar la mano',
      );

      // Confirm no reload happened while banner is waiting
      const reloadTsBeforeConfirm = await page.evaluate(() =>
        sessionStorage.getItem('truco_sw_last_reload_ts'),
      );
      expect(reloadTsBeforeConfirm).toBeNull();

      // User clicks "Actualizar ahora" -> sends SKIP_WAITING -> single guarded reload
      const loadPromise = page.waitForEvent('load');
      await page.getByTestId('pwa-update-now-btn').click();
      await loadPromise;

      await expect(page.getByTestId('table-screen')).toBeVisible();
      const afterState = await page.evaluate(() => ({
        handCards: Array.from(document.querySelectorAll('[data-testid="hand-card"]')).map((el) =>
          el.getAttribute('data-card-id'),
        ),
        trickCards: Array.from(document.querySelectorAll('.trick-card')).map((el) =>
          el.getAttribute('data-card-id'),
        ),
        score0: document.querySelector('[data-testid="score-team-0"]')?.textContent?.trim(),
        score1: document.querySelector('[data-testid="score-team-1"]')?.textContent?.trim(),
      }));
      expect(afterState).toEqual(beforeState);

      // Confirm 10s cooldown timestamp was recorded and no reload loop occurred
      const reloadTsAfter = await page.evaluate(() =>
        sessionStorage.getItem('truco_sw_last_reload_ts'),
      );
      expect(reloadTsAfter).not.toBeNull();
      await expect(page.getByTestId('pwa-update-banner')).toHaveCount(0);

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await server.close();
    }
  });
});
