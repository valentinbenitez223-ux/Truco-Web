import { expect, test } from '@playwright/test';

const VIEWPORTS = [
  { name: 'mobile-360', width: 360, height: 640, isMobileCompact: true },
  { name: 'mobile-390', width: 390, height: 844, isMobileCompact: true },
  { name: 'tablet-768', width: 768, height: 1024, isMobileCompact: false },
] as const;

for (const vp of VIEWPORTS) {
  test.describe(`E2E-02: Responsive y táctil (${vp.name})`, () => {
    test.use({
      viewport: { width: vp.width, height: vp.height },
      hasTouch: true,
    });

    test('sin overflow horizontal, sin recortes y botones táctiles >= 48px/44px', async ({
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

      await page.goto('/?seed=101&speed=fast');
      await expect(page.getByTestId('setup-screen')).toBeVisible();

      const setupOverflow = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
      }));
      expect(setupOverflow.scrollW).toBeLessThanOrEqual(setupOverflow.innerW);

      await page.getByTestId('menu-quick-btn').click();
      await page.getByTestId('start-match-btn').click();
      await expect(page.getByTestId('table-screen')).toBeVisible();

      // Top-bar buttons (quick mute, help, settings) must remain >= 44x44px even at 360px
      for (const topBtnId of ['quick-mute-btn', 'help-btn', 'settings-btn']) {
        const topBox = await page.getByTestId(topBtnId).boundingBox();
        expect(topBox).not.toBeNull();
        expect(topBox!.width).toBeGreaterThanOrEqual(44);
        expect(topBox!.height).toBeGreaterThanOrEqual(44);
        expect(topBox!.x + topBox!.width).toBeLessThanOrEqual(vp.width + 1);
      }

      // In trick 1 with Sin Flor and seat 0 Mano, all 5 simultaneous actions are present
      const actionButtons = page.locator('[data-testid="action-bar"] button');
      const actionCount = await actionButtons.count();
      expect(actionCount).toBe(5);

      const minSize = vp.isMobileCompact ? 48 : 44;
      for (let i = 0; i < actionCount; i += 1) {
        const box = await actionButtons.nth(i).boundingBox();
        expect(box).not.toBeNull();
        expect(box!.width).toBeGreaterThanOrEqual(minSize);
        expect(box!.height).toBeGreaterThanOrEqual(minSize);
      }

      const layoutMetrics = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        scrollH: document.documentElement.scrollHeight,
        innerH: window.innerHeight,
      }));
      expect(layoutMetrics.scrollW).toBeLessThanOrEqual(layoutMetrics.innerW);
      expect(layoutMetrics.scrollH).toBeLessThanOrEqual(layoutMetrics.innerH + 1);

      const handCards = page.getByTestId('hand-card');
      const cardCount = await handCards.count();
      expect(cardCount).toBe(3);
      await expect
        .poll(async () =>
          page.evaluate(() => {
            const cards = Array.from(document.querySelectorAll('[data-testid="hand-card"]'));
            return (
              cards.length === 3 &&
              cards.every((card) =>
                card.getAnimations().every((a) => a.playState !== 'running'),
              )
            );
          }),
        )
        .toBe(true);
      for (let i = 0; i < cardCount; i += 1) {
        const box = await handCards.nth(i).boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(-1);
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 1);
        expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height + 1);
      }

      // Open compact scoreboard modal and close it
      await page.getByTestId('compact-score-btn').tap();
      await expect(page.getByTestId('modal-scoreboard')).toBeVisible();
      await page.getByTestId('modal-close-btn').tap();
      await expect(page.getByTestId('modal-scoreboard')).toHaveCount(0);

      // Play first card via tap
      await handCards.first().tap();
      await expect(page.getByTestId('hand-card')).toHaveCount(2);

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    });
  });
}
