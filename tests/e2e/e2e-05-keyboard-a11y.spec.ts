import { expect, test } from '@playwright/test';

test.describe('E2E-05: Teclado y Accesibilidad WCAG 2.2 AA', () => {
  test('opera ayuda, cartas y cantos íntegramente por teclado con aria-live y foco visible', async ({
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

    await page.goto('/?seed=77&speed=fast');
    await page.getByTestId('menu-quick-btn').click();
    await page.getByTestId('target-15').click();
    await page.getByTestId('start-match-btn').click();
    await expect(page.getByTestId('table-screen')).toBeVisible();

    const cards = page.getByTestId('hand-card');
    await expect(cards).toHaveCount(3);
    for (let i = 0; i < 3; i += 1) {
      const label = await cards.nth(i).getAttribute('aria-label');
      expect(label).toMatch(/^Jugar (1|2|3|4|5|6|7|10|11|12) de (Espada|Basto|Oro|Copa)$/);
    }

    // Open Help modal via H and verify game shortcuts are suppressed while open
    await page.keyboard.press('h');
    await expect(page.getByTestId('modal-help')).toBeVisible();
    await page.keyboard.press('1');
    await expect(page.getByTestId('hand-card')).toHaveCount(3);

    // Close Help modal via Escape
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('modal-help')).toHaveCount(0);

    // Verify Tab focusability and visible focus outline
    await page.keyboard.press('Tab');
    const focusInfo = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return { tag: '', outlineWidth: '0px' };
      const style = window.getComputedStyle(el);
      return { tag: el.tagName, outlineWidth: style.outlineWidth };
    });
    expect(focusInfo.tag).toBe('BUTTON');
    expect(focusInfo.outlineWidth).not.toBe('0px');

    // Play an entire hand using keyboard only
    await page.keyboard.press('t');
    let guard = 0;
    while (guard < 120) {
      guard += 1;
      if (
        (await page.getByTestId('hand-over-card').isVisible()) ||
        (await page.getByTestId('match-over-screen').isVisible())
      ) {
        break;
      }

      if (await page.getByTestId('action-ACCEPT_TRUCO').isVisible()) {
        await page.keyboard.press('q');
      } else if (await page.getByTestId('action-ACCEPT_ENVIDO').isVisible()) {
        await page.keyboard.press('q');
      } else if (await page.getByTestId('action-CON_FLOR_QUIERO').isVisible()) {
        await page.keyboard.press('q');
      } else if ((await page.locator('[data-testid="hand-card"]:not([disabled])').count()) > 0) {
        await page.keyboard.press('1');
      }

      await page.waitForTimeout(80);
    }

    const liveText = (await page.getByTestId('live-announcer').textContent())?.trim() ?? '';
    expect(liveText.length).toBeGreaterThan(0);

    if (await page.getByTestId('hand-over-card').isVisible()) {
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('hand-number-chip')).toHaveText('Mano 2');
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
