import { expect, Page, test } from '@playwright/test';

async function checkZeroOverflow(page: Page): Promise<void> {
  const m = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
  }));
  expect(m.scrollW).toBeLessThanOrEqual(m.innerW);
}

test.describe('E2E-08: Anotador de Mesa, Centro de Aprendizaje (4 Manos) y Secuencia Envido', () => {
  test('Anotador: suma/resta puntos, cambia a 15 pts, persiste tras recarga y reinicia con confirmación', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/?seed=42&speed=fast');

    await page.getByTestId('open-scorer-btn').click();
    await expect(page.getByTestId('scorer-screen')).toBeVisible();
    await checkZeroOverflow(page);

    // Sumar tantos a Nosotros (3) y Ellos (2), cambiar a 15 pts
    await page.getByTestId('scorer-target-15').click();
    await page.getByTestId('scorer-inc-a').click();
    await page.getByTestId('scorer-inc-a').click();
    await page.getByTestId('scorer-inc-a').click();
    await page.getByTestId('scorer-inc-b').click();
    await page.getByTestId('scorer-inc-b').click();

    await expect(page.getByTestId('scorer-score-a')).toHaveText('3');
    await expect(page.getByTestId('scorer-score-b')).toHaveText('2');

    // Recargar página y volver al Anotador: los tantos deben persistir
    await page.reload();
    await page.getByTestId('open-scorer-btn').click();
    await expect(page.getByTestId('scorer-score-a')).toHaveText('3');
    await expect(page.getByTestId('scorer-score-b')).toHaveText('2');
    await expect(page.getByTestId('scorer-target-15')).toHaveAttribute('aria-pressed', 'true');

    // Reiniciar con confirmación simple
    await page.getByTestId('scorer-reset-btn').click();
    await expect(page.getByTestId('scorer-confirm-bar')).toBeVisible();
    await page.getByTestId('scorer-reset-confirm-btn').click();
    await expect(page.getByTestId('scorer-score-a')).toHaveText('0');
    await expect(page.getByTestId('scorer-score-b')).toHaveText('0');

    // Volver al menú en 1280x720 sin overflow
    await page.setViewportSize({ width: 1280, height: 720 });
    await checkZeroOverflow(page);
    await page.getByTestId('scorer-back-btn').click();
    await expect(page.getByTestId('setup-screen')).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('Aprender y Partida Guiada (4 manos): recorre guía, completa 4 manos sin alterar stats/Elo ni overflow', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/?seed=77&speed=fast');

    // Abrir Academia y recorrer sus 3 sub-pestañas (Tutoriales, Reglamento, Rangos)
    await page.getByTestId('open-learn-btn').click();
    await expect(page.getByTestId('learn-screen')).toBeVisible();
    await expect(page.getByTestId('academy-tutorials-section')).toBeVisible();
    await checkZeroOverflow(page);

    await page.getByTestId('academy-tab-rules').click();
    await expect(page.getByTestId('learn-hierarchy-section')).toBeVisible();

    await page.getByTestId('learn-tab-envido').click();
    await expect(page.getByTestId('learn-envido-section')).toBeVisible();

    await page.getByTestId('learn-tab-calls').click();
    await expect(page.getByTestId('learn-calls-section')).toBeVisible();

    await page.getByTestId('academy-tab-ranks').click();
    await expect(page.getByTestId('academy-ranks-section')).toBeVisible();
    await expect(page.getByTestId('rank-card-plata')).toHaveAttribute('aria-current', 'true');

    await page.getByTestId('academy-tab-tutorials').click();

    // Iniciar Partida Guiada de 4 manos
    await page.getByTestId('start-tutorial-btn').click();
    await expect(page.getByTestId('table-screen')).toBeVisible();
    await expect(page.getByTestId('tutorial-coach-banner')).toBeVisible();
    await checkZeroOverflow(page);

    // Completar las 4 manos siguiendo las acciones resaltadas por el coach
    for (let step = 0; step < 60; step += 1) {
      if (await page.getByTestId('tutorial-complete-screen').isVisible()) {
        break;
      }

      const highlighted = page.locator('.is-tutorial-highlight').first();
      if ((await highlighted.count()) > 0 && (await highlighted.isVisible())) {
        await highlighted.click();
        continue;
      }

      await page.waitForTimeout(80);
    }

    await expect(page.getByTestId('tutorial-complete-screen')).toBeVisible();
    await checkZeroOverflow(page);

    await page.setViewportSize({ width: 1280, height: 720 });
    await checkZeroOverflow(page);

    // Volver al menú y confirmar aislamiento total: 0 partidas en stats y 1100 Elo en Ranking
    await page.getByTestId('tutorial-back-menu-btn').click();
    await expect(page.getByTestId('setup-screen')).toBeVisible();

    await page.getByTestId('open-stats-btn').click();
    await expect(page.getByTestId('stats-matches-played')).toHaveText('0');
    await page.getByTestId('modal-close-btn').click();

    await expect(page.getByTestId('ranked-player-elo')).toHaveText('1100 Elo');
    await page.getByTestId('menu-rank-badge').click();
    await expect(page.getByTestId('academy-ranks-section')).toBeVisible();
    await page.getByTestId('learn-back-btn').click();
    await expect(page.getByTestId('setup-screen')).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('Secuencia legible de Envido (3 tiempos) en velocidad normal permite leer tantos y saltear tocando mesa', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?seed=42&speed=normal');
    await page.getByTestId('open-learn-btn').click();
    await page.getByTestId('start-tutorial-btn').click();

    // Avanzar Mano 1 hasta llegar a Mano 2 (El Envido)
    for (let step = 0; step < 30; step += 1) {
      const coachText = (await page.getByTestId('tutorial-coach-banner').textContent()) ?? '';
      if (coachText.includes('Mano 2 de 4')) {
        break;
      }
      const highlighted = page.locator('.is-tutorial-highlight').first();
      if ((await highlighted.count()) > 0 && (await highlighted.isVisible())) {
        await highlighted.click();
        continue;
      }
      await page.waitForTimeout(100);
    }

    // Cantar Envido en Mano 2 (speed=normal) y observar secuencia de 3 tiempos
    await page.getByTestId('action-CALL_ENVIDO').click();

    // Beat 1: Mano anuncia su tanto ("Tengo 31") y aparece hint para saltear
    await expect(page.getByTestId('player-bubble')).toContainText('31', { timeout: 3000 });
    await expect(page.getByTestId('showdown-skip-hint')).toBeVisible();

    // Saltear tocando el paño completa limpiamente la secuencia
    await page.getByTestId('table-felt').click();
    await expect(page.getByTestId('showdown-skip-hint')).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
