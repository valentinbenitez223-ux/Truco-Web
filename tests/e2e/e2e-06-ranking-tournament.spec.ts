import { expect, Page, test } from '@playwright/test';

async function playMatchToCompletion(page: Page): Promise<void> {
  for (let i = 0; i < 400; i += 1) {
    if (await page.getByTestId('match-over-screen').isVisible()) {
      return;
    }
    const nextHand = page.getByTestId('next-hand-btn');
    if (await nextHand.isVisible()) {
      await nextHand.click();
      continue;
    }
    const florBtn = page.getByTestId('action-DECLARE_FLOR');
    if (await florBtn.isVisible()) {
      await florBtn.click();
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
}

test.describe('E2E-06: Sistema Competitivo Local (Modo Ranking y Torneos 8/16/32)', () => {
  test('Modo Ranking: edita apodo fluido, actualiza tabla de 64 tras partido, oculta Reiniciar y persiste Elo', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Verify Main Menu (6 buttons + header) fits 100% without vertical or horizontal scroll on 375x667
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/?seed=77&speed=fast');
    await expect(page.getByTestId('setup-screen')).toBeVisible();
    const menuMetrics = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      scrollH: document.documentElement.scrollHeight,
      innerH: window.innerHeight,
    }));
    expect(menuMetrics.scrollW).toBeLessThanOrEqual(menuMetrics.innerW);
    expect(menuMetrics.scrollH).toBeLessThanOrEqual(menuMetrics.innerH + 1);

    for (const btnId of [
      'menu-quick-btn',
      'nav-mode-ranked',
      'nav-mode-tournaments',
      'open-learn-btn',
      'open-scorer-btn',
      'setup-settings-btn',
    ]) {
      const box = await page.getByTestId(btnId).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.y + box!.height).toBeLessThanOrEqual(667);
    }

    // Verify zero horizontal overflow across 320px, 375px, 390px, 430px
    for (const width of [320, 375, 390, 430]) {
      await page.setViewportSize({ width, height: 667 });
      const overflow = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
      }));
      expect(overflow.scrollW).toBeLessThanOrEqual(overflow.innerW);
    }

    // Verify Quick Match modal -> Ajustes -> Volver returns directly to Quick Match modal
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByTestId('menu-quick-btn').click();
    await expect(page.getByTestId('modal-quick_match')).toBeVisible();
    await expect(page.getByTestId('quick-inherited-rules')).toContainText('Personalidad: Aleatoria');
    await page.getByTestId('quick-open-settings-btn').click();
    await expect(page.getByTestId('settings-screen')).toBeVisible();
    await page.getByTestId('settings-back-btn').click();
    await expect(page.getByTestId('modal-quick_match')).toBeVisible();
    await page.getByTestId('modal-close-btn').click();

    // Edit display name smoothly in menu top bar without losing focus
    const nameInput = page.getByTestId('player-name-input');
    await nameInput.fill('Mateo Criollo');
    await expect(nameInput).toBeFocused();
    await nameInput.press('Enter');
    await expect(page.getByTestId('ranked-player-elo')).toHaveText('1100 Elo');

    // Open Ranking screen and verify 64 rows, progress bar, projections and read-only rules badge
    await page.getByTestId('nav-mode-ranked').click();
    await expect(page.getByTestId('ranked-panel')).toBeVisible();
    await expect(page.locator('[data-testid="standings-table"] tbody tr')).toHaveCount(64);
    await expect(page.getByTestId('standings-human-row')).toContainText('Mateo Criollo');
    await expect(page.getByTestId('elo-progress-bar')).toBeVisible();
    await expect(page.getByTestId('ranked-elo-projection')).toContainText('Victoria +');
    await expect(page.getByTestId('ranked-elo-projection')).toContainText('Derrota -');

    const tableCols = await page
      .locator('[data-testid="standings-table"] thead th')
      .allTextContents();
    expect(tableCols.map((c) => c.trim())).toEqual(['#', 'Jugador', 'G–P', 'Elo']);

    // Tap #1 bot row -> opens Player Profile modal with bio, palmares, H2H & rivalries
    await page.setViewportSize({ width: 375, height: 667 });
    await page.locator('[data-testid="standings-table"] tbody tr').first().click();
    const profileModal = page.getByTestId('modal-player_profile');
    await expect(profileModal).toBeVisible();
    await expect(page.getByTestId('profile-player-name')).toContainText('Don Jacinto Ortiz');
    await expect(page.getByTestId('profile-player-rank')).toHaveText('#1 / 64');
    await expect(page.locator('[data-testid="profile-bio-section"] p')).toHaveCount(2);
    await expect(page.getByTestId('profile-palmares')).toBeVisible();
    await expect(page.getByTestId('profile-human-h2h')).toContainText('Sin enfrentamientos todavía');
    await expect(page.getByTestId('profile-rivalry-padre')).toBeVisible();
    await expect(page.getByTestId('profile-rivalry-hijo')).toBeVisible();
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 667 });
      const modalOverflow = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
      }));
      expect(modalOverflow.scrollW).toBeLessThanOrEqual(modalOverflow.innerW);
    }
    await page.getByTestId('modal-close-btn').click();
    await expect(profileModal).toHaveCount(0);

    // Tap Próximo rival card -> opens rival profile, closes with Escape
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByTestId('ranked-next-rival-profile-btn').click();
    await expect(profileModal).toBeVisible();
    await expect(page.locator('[data-testid="profile-bio-section"] p')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(profileModal).toHaveCount(0);

    // Tap sticky human row -> opens human profile WITHOUT fictional bio or human-vs-human row
    await page.getByTestId('standings-human-row').click();
    await expect(profileModal).toBeVisible();
    await expect(page.getByTestId('profile-player-name')).toHaveText('Mateo Criollo');
    await expect(page.getByTestId('profile-bio-section')).toHaveCount(0);
    await expect(page.getByTestId('profile-human-h2h')).toHaveCount(0);
    await expect(page.getByTestId('profile-palmares')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(profileModal).toHaveCount(0);

    // Configure 15-pt rule via Ajustes from Ranking read-only badge and verify <- Volver returns to Ranking
    await page.getByTestId('ranked-rules-badge').click();
    await expect(page.getByTestId('settings-screen')).toBeVisible();
    await page.getByTestId('settings-target-15').click();
    await page.getByTestId('settings-back-btn').click();
    await expect(page.getByTestId('ranked-panel')).toBeVisible();
    await expect(page.getByTestId('ranked-rules-badge')).toContainText('15 pts');
    await page.getByTestId('start-ranked-btn').click();
    await expect(page.getByTestId('table-screen')).toBeVisible();
    await expect(page.getByTestId('match-mode-badge')).toHaveText('Ranking');
    await expect(page.getByTestId('opponent-label')).toContainText('Elo');

    // Verify "Reiniciar partida" is hidden in competitive mode settings
    await page.getByTestId('settings-btn').click();
    await expect(page.getByTestId('modal-settings')).toBeVisible();
    await expect(page.getByTestId('restart-match-btn')).toHaveCount(0);
    await expect(page.getByTestId('competitive-abandon-note')).toBeVisible();
    await page.getByTestId('modal-close-btn').click();

    await playMatchToCompletion(page);
    const matchOver = page.getByTestId('match-over-screen');
    await expect(matchOver).toBeVisible();
    await expect(matchOver).toHaveAttribute('data-competition-saved', 'true', { timeout: 10_000 });
    await expect(page.getByTestId('elo-change-banner')).toBeVisible();

    const eloDeltaText = (await page.getByTestId('match-over-elo-delta').textContent()) ?? '';
    expect(eloDeltaText).toContain('1100 →');

    // Reload and confirm persistence in Ranked League
    await page.reload();
    await expect(page.getByTestId('player-name-input')).toHaveValue('Mateo Criollo');
    const persistedElo = (await page.getByTestId('ranked-player-elo').textContent()) ?? '';
    expect(persistedElo).not.toBe('1100 Elo');
    await page.getByTestId('nav-mode-ranked').click();
    await expect(page.getByTestId('standings-human-row')).toContainText('Mateo Criollo');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('Torneo de 8 jugadores: simula llaves completas y mantiene 0 overflow en 360×640 y 1280×720', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/?seed=88&speed=fast');
    await page.getByTestId('nav-mode-tournaments').click();
    await expect(page.getByTestId('tournaments-panel')).toBeVisible();

    const setupOverflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    expect(setupOverflow.scrollW).toBeLessThanOrEqual(setupOverflow.innerW);

    await page.getByTestId('tournament-size-8').click();
    await expect(page.getByTestId('start-tournament-btn')).toHaveText('Jugar Copa 8');
    await page.getByTestId('tournament-rules-badge').click();
    await expect(page.getByTestId('settings-screen')).toBeVisible();
    await page.getByTestId('settings-target-15').click();
    await page.getByTestId('settings-back-btn').click();
    await expect(page.getByTestId('tournaments-screen')).toBeVisible();
    await expect(page.getByTestId('tournament-rules-badge')).toContainText('15 pts');
    await page.getByTestId('start-tournament-btn').click();

    await expect(page.getByTestId('tournament-screen')).toBeVisible();
    await expect(
      page.locator('[data-testid="bracket-match-card"][data-round="0"]'),
    ).toHaveCount(4);

    const mobileBracketOverflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    expect(mobileBracketOverflow.scrollW).toBeLessThanOrEqual(mobileBracketOverflow.innerW);

    // Play Round 0 (Cuartos de Final)
    await page.getByTestId('play-tournament-match-btn').click();
    await expect(page.getByTestId('table-screen')).toBeVisible();
    await expect(page.getByTestId('match-mode-badge')).toContainText('Copa 8');

    await playMatchToCompletion(page);
    const matchOver = page.getByTestId('match-over-screen');
    await expect(matchOver).toBeVisible();
    await expect(matchOver).toHaveAttribute('data-competition-saved', 'true', { timeout: 10_000 });

    await page.getByTestId('return-to-bracket-btn').click();
    await expect(page.getByTestId('tournament-screen')).toBeVisible();

    // Verify all 4 Quarterfinal matches completed with winners in Semifinals
    const r0Completed = await page
      .locator('[data-testid="bracket-match-card"][data-round="0"][data-status="completed"]')
      .count();
    expect(r0Completed).toBe(4);

    const r1Ready = await page
      .locator('[data-testid="bracket-match-card"][data-round="1"][data-status="ready"]')
      .count();
    expect(r1Ready).toBe(2);

    // If eliminated in round 0, simulate remainder to verify full bracket completion
    const simRemainingBtn = page.getByTestId('simulate-remaining-btn');
    if (await simRemainingBtn.isVisible()) {
      await simRemainingBtn.click();
      await expect(page.getByTestId('tournament-champion-banner')).toBeVisible();
    }

    // Verify zero horizontal overflow on desktop multi-column view too
    await page.setViewportSize({ width: 1280, height: 720 });
    const desktopBracketOverflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    expect(desktopBracketOverflow.scrollW).toBeLessThanOrEqual(desktopBracketOverflow.innerW);
    await expect(page.getByTestId('bracket-round-col-0')).toBeVisible();
    await expect(page.getByTestId('bracket-round-col-1')).toBeVisible();
    await expect(page.getByTestId('bracket-round-col-2')).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
