import { expect, Page, test } from '@playwright/test';

interface CapturedTableState {
  readonly handNumber: string;
  readonly stake: string;
  readonly score0: string;
  readonly score1: string;
  readonly myHandIds: readonly string[];
  readonly trickCards: readonly string[];
  readonly actionTypes: readonly string[];
  readonly banner: string | null;
}

async function captureTableState(page: Page): Promise<CapturedTableState> {
  return page.evaluate(() => {
    const handNumber =
      document.querySelector('[data-testid="hand-number-chip"]')?.textContent?.trim() ?? '';
    const stake =
      document.querySelector('[data-testid="truco-stake-chip"]')?.textContent?.trim() ?? '';
    const score0 =
      document.querySelector('[data-testid="score-team-0"]')?.textContent?.trim() ??
      document.querySelector('[data-testid="compact-score-btn"]')?.getAttribute('aria-label') ??
      '';
    const score1 =
      document.querySelector('[data-testid="score-team-1"]')?.textContent?.trim() ?? '';
    const myHandIds = Array.from(document.querySelectorAll('[data-testid="hand-card"]')).map(
      (el) => el.getAttribute('data-card-id') ?? '',
    );
    const trickCards = Array.from(document.querySelectorAll('.trick-card')).map(
      (el) => el.getAttribute('data-card-id') ?? '',
    );
    const actionTypes = Array.from(document.querySelectorAll('[data-action-type]')).map(
      (el) => el.getAttribute('data-action-type') ?? '',
    );
    const banner =
      document.querySelector('[data-testid="auction-banner"]')?.textContent?.trim() ?? null;
    return { handNumber, stake, score0, score1, myHandIds, trickCards, actionTypes, banner };
  });
}

async function waitForNextPersistedSeq(page: Page, prevSeq: number): Promise<number> {
  const table = page.getByTestId('table-screen');
  await expect
    .poll(async () => Number(await table.getAttribute('data-persisted-seq')) || 0, {
      timeout: 5000,
    })
    .toBeGreaterThan(prevSeq);
  return Number(await table.getAttribute('data-persisted-seq')) || 0;
}

async function playUntilMidMatchCheckpoint(page: Page): Promise<number> {
  const table = page.getByTestId('table-screen');
  let seq = await waitForNextPersistedSeq(page, 0);

  // Trigger a Truco or Envido call if available on first turn to verify auction/score persistence
  const envidoBtn = page.getByTestId('action-CALL_ENVIDO');
  const trucoBtn = page.getByTestId('action-CALL_TRUCO');
  if (await envidoBtn.isVisible()) {
    await envidoBtn.click();
    seq = await waitForNextPersistedSeq(page, seq);
  } else if (await trucoBtn.isVisible()) {
    await trucoBtn.click();
    seq = await waitForNextPersistedSeq(page, seq);
  }

  for (let step = 0; step < 30; step += 1) {
    if (await page.getByTestId('match-over-screen').isVisible()) {
      break;
    }

    const trick2HasCard =
      (await page.locator('[data-testid="trick-col-1"] .trick-card').count()) > 0;
    const isPlayerTurn =
      (await page.locator('[data-testid="hand-card"]:not([disabled])').count()) > 0 ||
      (await page.getByTestId('action-ACCEPT_TRUCO').isVisible()) ||
      (await page.getByTestId('action-ACCEPT_ENVIDO').isVisible());

    if (trick2HasCard && isPlayerTurn) {
      break;
    }

    if (await page.getByTestId('next-hand-btn').isVisible()) {
      const currentSeq = Number(await table.getAttribute('data-persisted-seq')) || 0;
      await page.getByTestId('next-hand-btn').click();
      seq = await waitForNextPersistedSeq(page, currentSeq);
      continue;
    }

    const acceptBtn = page
      .locator(
        '[data-testid="action-ACCEPT_ENVIDO"], [data-testid="action-ACCEPT_TRUCO"], [data-testid="action-CON_FLOR_QUIERO"]',
      )
      .first();
    if (await acceptBtn.isVisible()) {
      const currentSeq = Number(await table.getAttribute('data-persisted-seq')) || 0;
      await acceptBtn.click();
      seq = await waitForNextPersistedSeq(page, currentSeq);
      continue;
    }

    const enabledCard = page.locator('[data-testid="hand-card"]:not([disabled])').first();
    if ((await enabledCard.count()) > 0 && (await enabledCard.isVisible())) {
      const currentSeq = Number(await table.getAttribute('data-persisted-seq')) || 0;
      await enabledCard.click();
      seq = await waitForNextPersistedSeq(page, currentSeq);
      continue;
    }

    await expect
      .poll(
        async () =>
          (await page.locator('[data-testid="hand-card"]:not([disabled])').count()) > 0 ||
          (await page.getByTestId('next-hand-btn').isVisible()) ||
          (await page.locator('[data-testid="action-bar"] button').count()) > 0,
        { timeout: 5000 },
      )
      .toBe(true);
    seq = Number(await table.getAttribute('data-persisted-seq')) || seq;
  }

  return seq;
}

const RELOAD_VIEWPORTS = [
  { name: 'desktop-1280', width: 1280, height: 720 },
  { name: 'mobile-390', width: 390, height: 844 },
] as const;

for (const vp of RELOAD_VIEWPORTS) {
  test.describe(`E2E-03: Reanudación exacta tras recarga (${vp.name})`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('restaura cartas, mesa, marcador, cantos y turno desde IndexedDB ignorando query params', async ({
      page,
    }) => {
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto('/?seed=42&speed=fast&difficulty=normal');
      await page.getByTestId('menu-quick-btn').click();
      await page.getByTestId('target-15').click();
      await page.getByTestId('start-match-btn').click();
      await expect(page.getByTestId('table-screen')).toBeVisible();

      const persistedSeq = await playUntilMidMatchCheckpoint(page);
      expect(persistedSeq).toBeGreaterThanOrEqual(1);

      // Ensure final pending write settled before reload
      await waitForNextPersistedSeq(page, persistedSeq - 1);
      const before = await captureTableState(page);
      expect(before.myHandIds.length).toBeGreaterThan(0);

      // Navigate with conflicting query params: snapshot must take precedence!
      await page.goto('/?seed=999&speed=normal&difficulty=experto');
      await expect(page.getByTestId('table-screen')).toBeVisible();
      await expect(page.getByTestId('setup-screen')).toHaveCount(0);
      if (vp.width >= 1024) {
        await expect(page.getByTestId('desktop-sidebar')).toBeVisible();
      }

      const after = await captureTableState(page);
      expect(after).toEqual(before);
      await expect(page.getByTestId('opponent-label')).toContainText('Parroquiano');

      // Also test Pause -> Setup Resume button -> Reload -> Resume
      await page.getByTestId('settings-btn').click();
      await page.getByTestId('pause-to-menu-btn').click();
      await expect(page.getByTestId('setup-screen')).toBeVisible();
      await expect(page.getByTestId('setup-screen')).toHaveAttribute('data-paused-persisted', 'true');
      await expect(page.getByTestId('resume-match-btn')).toBeVisible();

      await page.reload();
      await expect(page.getByTestId('setup-screen')).toBeVisible();
      await expect(page.getByTestId('resume-match-btn')).toBeVisible();
      await page.getByTestId('resume-match-btn').click();
      await expect(page.getByTestId('table-screen')).toBeVisible();
      expect(await captureTableState(page)).toEqual(before);

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    });
  });
}

test.describe('E2E-03: Estadísticas, Respaldo JSON y Preferencias persistidas', () => {
  test('registra partida al llegar a MATCH_OVER, exporta/importa respaldo y persiste preferencias', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/?seed=42&speed=fast');
    await page.getByTestId('menu-quick-btn').click();
    await page.getByTestId('target-15').click();
    await page.getByTestId('start-match-btn').click();
    await expect(page.getByTestId('table-screen')).toBeVisible();

    for (let i = 0; i < 350; i += 1) {
      if (await page.getByTestId('match-over-screen').isVisible()) {
        break;
      }
      const nextHand = page.getByTestId('next-hand-btn');
      if (await nextHand.isVisible()) {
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
      await page.waitForTimeout(50);
    }

    await expect(page.getByTestId('match-over-screen')).toBeVisible();
    await expect(page.getByTestId('match-over-stats-summary')).toBeVisible();

    // Verify stats recorded in IndexedDB
    await page.getByTestId('match-over-stats-btn').click();
    await expect(page.getByTestId('modal-stats')).toBeVisible();
    await expect(page.getByTestId('stats-matches-played')).toHaveText('1');

    // Reload after MATCH_OVER must return to Setup cleanly without double-counting
    await page.goto('/');
    await expect(page.getByTestId('setup-screen')).toBeVisible();
    await expect(page.getByTestId('resume-match-btn')).toHaveCount(0);

    await page.getByTestId('open-stats-btn').click();
    await expect(page.getByTestId('stats-matches-played')).toHaveText('1');

    // Export backup JSON
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-backup-btn').click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^truco-respaldo-\d{4}-\d{2}-\d{2}\.json$/);
    await expect(page.getByTestId('backup-feedback')).toHaveClass(/is-success/);
    const downloadPath = await download.path();
    expect(downloadPath).not.toBeNull();

    // Reject corrupted backup without overwriting existing data
    await page.evaluate(() => {
      const input = document.querySelector<HTMLInputElement>('[data-testid="import-backup-input"]');
      if (!input) throw new Error('Missing import input');
      const dt = new DataTransfer();
      dt.items.add(new File(['{broken json'], 'corrupt.json', { type: 'application/json' }));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(page.getByTestId('backup-feedback')).toHaveClass(/is-error/);
    await expect(page.getByTestId('stats-matches-played')).toHaveText('1');

    await page.getByTestId('modal-close-btn').click();

    // Change preferences in Ajustes and verify they survive reload
    await page.getByTestId('setup-settings-btn').click();
    await expect(page.getByTestId('settings-screen')).toBeVisible();
    await page.getByTestId('toggle-high-contrast').click();
    await page.getByTestId('toggle-sound').click();
    await expect(page.getByTestId('toggle-high-contrast')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('toggle-sound')).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('settings-back-btn').click();

    await page.getByTestId('menu-quick-btn').click();
    await page.getByTestId('difficulty-dificil').click();
    await page.getByTestId('modal-close-btn').click();

    await page.goto('/');
    await page.getByTestId('menu-quick-btn').click();
    await expect(page.getByTestId('difficulty-dificil')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('modal-close-btn').click();
    await page.getByTestId('setup-settings-btn').click();
    await expect(page.getByTestId('toggle-high-contrast')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('toggle-sound')).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('settings-back-btn').click();

    const themeMirror = await page.evaluate(() => ({
      lsTheme: localStorage.getItem('truco_theme'),
      attr: document.documentElement.dataset.contrast,
    }));
    expect(themeMirror).toEqual({ lsTheme: 'high-contrast', attr: 'high' });

    // Import valid exported backup file and confirm restoration
    await page.getByTestId('open-stats-btn').click();
    await page.getByTestId('import-backup-input').setInputFiles(downloadPath!);
    await expect(page.getByTestId('backup-feedback')).toHaveClass(/is-success/);
    await expect(page.getByTestId('stats-matches-played')).toHaveText('1');

    await page.getByTestId('modal-close-btn').click();
    await page.getByTestId('setup-settings-btn').click();
    await expect(page.getByTestId('toggle-high-contrast')).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('toggle-sound')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('settings-back-btn').click();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
