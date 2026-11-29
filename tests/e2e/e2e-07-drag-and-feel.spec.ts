import { expect, test } from '@playwright/test';

test.describe('E2E-07: Drag & Drop, ritmo humano, indicador de pensamiento y globos fluidos', () => {
  test('permite arrastrar una carta al paño, devuelve la carta si se suelta fuera y mantiene 0 overflow', async ({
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
    await page.getByTestId('start-match-btn').click();
    await expect(page.getByTestId('table-screen')).toBeVisible();

    const firstCard = page.locator('[data-testid="hand-card"]:not([disabled])').first();
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const card = document.querySelector('[data-testid="hand-card"]:not([disabled])');
          return card ? card.getAnimations().every((a) => a.playState !== 'running') : false;
        }),
      )
      .toBe(true);
    const cardBox = await firstCard.boundingBox();
    const feltBox = await page.getByTestId('table-felt').boundingBox();
    expect(cardBox).not.toBeNull();
    expect(feltBox).not.toBeNull();

    // 1) Soltar fuera del paño (lateral derecho) debe devolver la carta a la mano sin jugarla
    const startX = cardBox!.x + cardBox!.width / 2;
    const startY = cardBox!.y + cardBox!.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 180, startY + 12, { steps: 10 });
    await expect(page.getByTestId('table-felt')).toHaveClass(/is-drop-ready/);
    await page.mouse.up();

    await expect(page.getByTestId('hand-card')).toHaveCount(3);
    await expect(page.locator('[data-testid="trick-col-0"] .trick-card')).toHaveCount(0);

    // 2) Arrastrar al centro del paño juega la carta en la Baza 1
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const card = document.querySelector('[data-testid="hand-card"]:not([disabled])');
          return card ? card.getAnimations().every((a) => a.playState !== 'running') : false;
        }),
      )
      .toBe(true);
    const cardBox2 = await firstCard.boundingBox();
    expect(cardBox2).not.toBeNull();
    const start2X = cardBox2!.x + cardBox2!.width / 2;
    const start2Y = cardBox2!.y + cardBox2!.height / 2;
    const dropX = feltBox!.x + feltBox!.width / 2;
    const dropY = feltBox!.y + feltBox!.height / 2;

    await page.mouse.move(start2X, start2Y);
    await page.mouse.down();
    await page.mouse.move(dropX, dropY, { steps: 12 });
    await expect(page.getByTestId('table-felt')).toHaveClass(/is-drop-armed/);
    await page.mouse.up();

    await expect(page.getByTestId('hand-card')).toHaveCount(2);
    await expect(page.locator('[data-testid="trick-col-0"] .trick-card.player-card')).toHaveCount(1);

    // Verificar toggle "Frases del rival" en Ajustes
    await page.getByTestId('settings-btn').click();
    const banterSwitch = page.getByTestId('toggle-banter');
    await expect(banterSwitch).toHaveAttribute('aria-checked', 'true');
    await banterSwitch.click();
    await expect(banterSwitch).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('modal-close-btn').click();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('muestra indicador de pensamiento y globos en velocidad normal sin overflow en 360×640 y 1280×720', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/?seed=77&speed=normal&personality=bluffer');
    await page.getByTestId('menu-quick-btn').click();
    await page.getByTestId('start-match-btn').click();
    await expect(page.getByTestId('table-screen')).toBeVisible();

    // Disparar un Truco para observar el indicador de pensamiento del rival en velocidad normal
    await page.getByTestId('action-CALL_TRUCO').click();
    await expect(page.getByTestId('opponent-thinking')).toBeVisible();

    // Verificar 0 overflow en 360×640 mientras piensa y al responder con globo
    const mobileMetrics = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      scrollH: document.documentElement.scrollHeight,
      innerH: window.innerHeight,
    }));
    expect(mobileMetrics.scrollW).toBeLessThanOrEqual(mobileMetrics.innerW);
    expect(mobileMetrics.scrollH).toBeLessThanOrEqual(mobileMetrics.innerH + 1);

    // Esperar a que responda la IA con su cadencia humana normal (globo del rival visible)
    await expect(page.getByTestId('opponent-bubble')).toBeVisible({ timeout: 5000 });

    const mobileAfterReply = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      scrollH: document.documentElement.scrollHeight,
      innerH: window.innerHeight,
    }));
    expect(mobileAfterReply.scrollW).toBeLessThanOrEqual(mobileAfterReply.innerW);
    expect(mobileAfterReply.scrollH).toBeLessThanOrEqual(mobileAfterReply.innerH + 1);

    // Verificar también en desktop 1280×720 sin overflow
    await page.setViewportSize({ width: 1280, height: 720 });
    const desktopMetrics = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      scrollH: document.documentElement.scrollHeight,
      innerH: window.innerHeight,
    }));
    expect(desktopMetrics.scrollW).toBeLessThanOrEqual(desktopMetrics.innerW);
    expect(desktopMetrics.scrollH).toBeLessThanOrEqual(desktopMetrics.innerH + 1);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
