import { expect, test, type Page } from '@playwright/test';

async function assertNoViewportOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
    scrollH: document.documentElement.scrollHeight,
    clientH: document.documentElement.clientHeight,
  }));
  expect(metrics.scrollW).toBeLessThanOrEqual(metrics.clientW);
  expect(metrics.scrollH).toBeLessThanOrEqual(metrics.clientH);
}

test.describe('E2E-10: Modo 3 vs 3 (6 asientos, Señas de trío y Pica-Pica)', () => {
  test('lanza 3 vs 3, envía seña, completa mano Redondo y no tiene overflow en 360x640, 390x844 y 1280x720', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/?seed=42&speed=fast');

    await page.getByTestId('menu-quick-btn').click();
    await expect(page.getByTestId('modal-quick_match')).toBeVisible();
    await expect(page.getByTestId('mode-1v1')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('mode-3v3')).toHaveAttribute('aria-pressed', 'false');

    await page.getByTestId('mode-3v3').click();
    await expect(page.getByTestId('mode-3v3')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('target-30').click();
    await page.getByTestId('start-match-btn').click();

    await expect(page.getByTestId('table-screen')).toBeVisible();
    await expect(page.getByTestId('table-screen')).toHaveAttribute('data-player-count', '6');
    await expect(page.getByTestId('table-screen')).toHaveAttribute('data-hand-mode', 'REDONDO');
    await expect(page.getByTestId('table-screen')).toHaveAttribute('data-ai-runtime', 'worker');

    // Verificar los 6 asientos y Nosotros / Ellos
    await expect(page.getByTestId('seat-north')).toBeVisible();
    await expect(page.getByTestId('seat-nw')).toBeVisible();
    await expect(page.getByTestId('seat-sw')).toBeVisible();
    await expect(page.getByTestId('seat-ne')).toBeVisible();
    await expect(page.getByTestId('seat-se')).toBeVisible();
    await expect(page.getByTestId('player-hand-zone')).toBeVisible();
    await expect(page.getByTestId('compact-score-btn')).toContainText('Nosotros');
    await expect(page.getByTestId('compact-score-btn')).toContainText('Ellos');

    // Enviar seña al trío
    const signalsBtn = page.getByTestId('signals-btn');
    await expect(signalsBtn).toBeVisible();
    await signalsBtn.click();
    await expect(page.getByTestId('signals-popover')).toBeVisible();
    await page.getByTestId('signal-siete_espada').click();
    await expect(page.getByTestId('sent-signal-chip')).toBeVisible();

    await assertNoViewportOverflow(page);

    // Chequear 390x844 y 1280x720
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(80);
    await assertNoViewportOverflow(page);

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(80);
    await assertNoViewportOverflow(page);

    // Volver a 360x640 y completar al menos 1 mano entera
    await page.setViewportSize({ width: 360, height: 640 });
    let iterations = 0;
    const maxIterations = 160;
    while (iterations < maxIterations) {
      iterations += 1;

      if (
        (await page.getByTestId('hand-over-card').isVisible()) ||
        (await page.getByTestId('match-over-screen').isVisible())
      ) {
        break;
      }

      const florBtn = page.getByTestId('action-DECLARE_FLOR');
      if (await florBtn.isVisible()) {
        await florBtn.click();
        continue;
      }

      const acceptSelectors = [
        'action-ACCEPT_ENVIDO',
        'action-ACCEPT_TRUCO',
        'action-CON_FLOR_QUIERO',
      ];
      let acted = false;
      for (const id of acceptSelectors) {
        const btn = page.getByTestId(id);
        if (await btn.isVisible()) {
          await btn.click();
          acted = true;
          break;
        }
      }
      if (acted) {
        continue;
      }

      const enabledCard = page.locator('[data-testid="hand-card"]:not([disabled])').first();
      if ((await enabledCard.count()) > 0 && (await enabledCard.isVisible())) {
        await enabledCard.click();
        continue;
      }

      await page.waitForTimeout(80);
    }

    const handDone =
      (await page.getByTestId('hand-over-card').isVisible()) ||
      (await page.getByTestId('match-over-screen').isVisible());
    expect(handDone).toBe(true);
    await assertNoViewportOverflow(page);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
