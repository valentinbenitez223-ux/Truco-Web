import { expect, test } from '@playwright/test';

test.describe('E2E-01: Partida completa a 15 puntos y revancha', () => {
  test('juega una partida completa hasta MATCH_OVER y reinicia 0-0 con Revancha inmediata', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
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

    await page.goto('/?seed=42&speed=fast');

    await page.getByTestId('setup-settings-btn').click();
    await expect(page.getByTestId('settings-screen')).toBeVisible();
    await expect(page.getByTestId('speed-fast')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('settings-back-btn').click();

    await page.getByTestId('menu-quick-btn').click();
    await expect(page.getByTestId('modal-quick_match')).toBeVisible();
    await page.getByTestId('target-15').click();
    await page.getByTestId('start-match-btn').click();

    await expect(page.getByTestId('table-screen')).toBeVisible();
    await expect(page.getByTestId('table-screen')).toHaveAttribute('data-ai-runtime', 'worker');

    let iterations = 0;
    const maxIterations = 350;
    while (iterations < maxIterations) {
      iterations += 1;

      if (await page.getByTestId('match-over-screen').isVisible()) {
        break;
      }

      const nextHandBtn = page.getByTestId('next-hand-btn');
      if (await nextHandBtn.isVisible()) {
        await nextHandBtn.click();
        continue;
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
      for (const testId of acceptSelectors) {
        const btn = page.getByTestId(testId);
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

    await expect(page.getByTestId('match-over-screen')).toBeVisible();
    await expect(page.getByTestId('match-breakdown-table')).toBeVisible();

    const finalScoreText = await page.getByTestId('final-score').textContent();
    expect(finalScoreText).toContain('15');

    await page.getByTestId('rematch-btn').click();
    await expect(page.getByTestId('table-screen')).toBeVisible();
    await expect(page.getByTestId('table-screen')).toHaveAttribute('data-ai-runtime', 'worker');
    await expect(page.getByTestId('score-team-0')).toHaveText('0');
    await expect(page.getByTestId('score-team-1')).toHaveText('0');
    await expect(page.getByTestId('hand-number-chip')).toHaveText('Mano 1');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
