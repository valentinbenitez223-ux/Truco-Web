import {
  BracketMatchSlot,
  getCurrentHumanTournamentMatch,
  TournamentRound,
  TournamentState,
} from '../competition/index.js';

export interface TournamentViewCallbacks {
  readonly onBackToMenu: () => void;
  readonly onSelectRound: (roundIndex: number) => void;
  readonly onSelectMatch: (matchId: string | null) => void;
  readonly onPlayMyMatch: () => void;
  readonly onSimulateRemaining: () => void;
  readonly onFinishTournament: () => void;
  readonly onStartNewTournament: () => void;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderDeltaLabel(delta: number | null): string {
  if (delta === null) return '';
  if (delta > 0) return `<span class="slot-elo-delta is-up">+${delta}</span>`;
  if (delta < 0) return `<span class="slot-elo-delta is-down">${delta}</span>`;
  return '<span class="slot-elo-delta">0</span>';
}

function renderBracketSlot(
  slot: BracketMatchSlot,
  humanId: string,
  selectedMatchId: string | null,
): string {
  const isHumanMatch = slot.playerAId === humanId || slot.playerBId === humanId;
  const isSelected = selectedMatchId === slot.id;
  const aWon = slot.status === 'completed' && slot.winnerId === slot.playerAId;
  const bWon = slot.status === 'completed' && slot.winnerId === slot.playerBId;

  const eloA = slot.playerAEloAtMatch !== null ? `${slot.playerAEloAtMatch}` : '—';
  const eloB = slot.playerBEloAtMatch !== null ? `${slot.playerBEloAtMatch}` : '—';

  const detailsLine =
    slot.status === 'completed' && (isSelected || isHumanMatch)
      ? `<div class="bracket-slot-detail">Ganó <strong>${escapeHtml(aWon ? slot.playerAName : slot.playerBName)}</strong> · ${slot.scoreA}–${slot.scoreB}${slot.handsPlayed ? ` (${slot.handsPlayed} manos)` : ''}</div>`
      : '';

  return `
    <button
      type="button"
      class="bracket-match-card ${isHumanMatch ? 'is-human-match' : ''} ${slot.status === 'completed' ? 'is-completed' : ''} ${isSelected ? 'is-selected' : ''}"
      data-testid="bracket-match-card"
      data-match-id="${slot.id}"
      data-round="${slot.roundIndex}"
      data-match="${slot.matchIndex}"
      data-status="${slot.status}"
      aria-expanded="${isSelected ? 'true' : 'false'}"
    >
      <div class="bracket-row ${aWon ? 'is-winner' : ''} ${slot.playerAIsHuman ? 'is-human' : ''}">
        <span class="bracket-seed">${slot.playerASeed ?? '·'}</span>
        <span class="bracket-name">${escapeHtml(slot.playerAName)}</span>
        <span class="bracket-elo">${eloA}</span>
        ${slot.status === 'completed' ? renderDeltaLabel(slot.eloDeltaA) : ''}
        <span class="bracket-score">${slot.scoreA !== null ? slot.scoreA : '–'}</span>
      </div>
      <div class="bracket-row ${bWon ? 'is-winner' : ''} ${slot.playerBIsHuman ? 'is-human' : ''}">
        <span class="bracket-seed">${slot.playerBSeed ?? '·'}</span>
        <span class="bracket-name">${escapeHtml(slot.playerBName)}</span>
        <span class="bracket-elo">${eloB}</span>
        ${slot.status === 'completed' ? renderDeltaLabel(slot.eloDeltaB) : ''}
        <span class="bracket-score">${slot.scoreB !== null ? slot.scoreB : '–'}</span>
      </div>
      ${detailsLine}
    </button>
  `;
}

function renderRoundColumn(
  round: TournamentRound,
  humanId: string,
  selectedMatchId: string | null,
  activeMobileRound: number,
): string {
  const isMobileVisible = round.roundIndex === activeMobileRound;
  const slotsHtml = round.matches
    .map((slot) => renderBracketSlot(slot, humanId, selectedMatchId))
    .join('');

  return `
    <section
      class="bracket-round-col ${isMobileVisible ? 'is-mobile-active' : ''}"
      data-testid="bracket-round-col-${round.roundIndex}"
      aria-label="${round.label}"
    >
      <h3 class="bracket-round-title">${round.label}</h3>
      <div class="bracket-round-slots">${slotsHtml}</div>
    </section>
  `;
}

export function renderTournamentView(
  container: HTMLElement,
  tournament: TournamentState,
  selectedRoundIndex: number,
  selectedMatchId: string | null,
  callbacks: TournamentViewCallbacks,
): void {
  const maxRound = tournament.rounds.length - 1;
  const activeMobileRound = Math.max(0, Math.min(maxRound, selectedRoundIndex));
  const currentMatch = getCurrentHumanTournamentMatch(tournament);
  const currentRoundLabel = tournament.rounds[tournament.currentRoundIndex]?.label ?? 'Llave';

  let heroActionHtml = '';
  if (tournament.status === 'in_progress' && currentMatch) {
    const humanIsA = currentMatch.playerAId === tournament.humanPlayerId;
    const oppName = humanIsA ? currentMatch.playerBName : currentMatch.playerAName;
    const oppElo = humanIsA ? currentMatch.playerBEloAtMatch : currentMatch.playerAEloAtMatch;
    const myName = humanIsA ? currentMatch.playerAName : currentMatch.playerBName;
    const myElo = humanIsA ? currentMatch.playerAEloAtMatch : currentMatch.playerBEloAtMatch;

    heroActionHtml = `
      <div class="tourn-hero-banner is-active-round">
        <div class="tourn-matchup-copy">
          <span class="tourn-kicker">${currentRoundLabel} · Tu próximo cruce</span>
          <strong>${escapeHtml(myName)} (${myElo ?? '—'}) vs ${escapeHtml(oppName)} (${oppElo ?? '—'})</strong>
        </div>
        <button type="button" class="btn btn-cta tourn-cta-btn" data-testid="play-tournament-match-btn">
          Jugar mi partido
        </button>
      </div>
    `;
  } else if (tournament.status === 'eliminated_pending') {
    const bonusNote =
      tournament.humanBonusElo > 0
        ? ` Ganaste +${tournament.humanBonusElo} Elo por llegar a ${tournament.humanPlacement}.`
        : '';
    heroActionHtml = `
      <div class="tourn-hero-banner is-eliminated">
        <div class="tourn-matchup-copy">
          <span class="tourn-kicker">Eliminado de la copa</span>
          <strong>Podés simular el resto de las llaves para coronar al campeón.${bonusNote}</strong>
        </div>
        <div class="tourn-action-pair">
          <button type="button" class="btn btn-cta tourn-cta-btn" data-testid="simulate-remaining-btn">
            Simular resto del torneo
          </button>
          <button type="button" class="btn btn-secondary" data-testid="finish-tournament-btn">
            Finalizar torneo
          </button>
        </div>
      </div>
    `;
  } else {
    const humanChampion = tournament.championId === tournament.humanPlayerId;
    const bonusText =
      tournament.humanBonusElo > 0 ? ` · Bonus aplicado: +${tournament.humanBonusElo} Elo` : '';
    heroActionHtml = `
      <div class="tourn-hero-banner ${humanChampion ? 'is-champion' : 'is-finished'}" data-testid="tournament-champion-banner">
        <div class="tourn-matchup-copy">
          <span class="tourn-kicker">${humanChampion ? '¡Campeón de la Copa!' : 'Torneo finalizado'}</span>
          <strong>Campeón: ${escapeHtml(tournament.championName ?? 'IA')}${bonusText}</strong>
        </div>
        <button type="button" class="btn btn-cta tourn-cta-btn" data-testid="new-tournament-btn">
          Volver a Torneos
        </button>
      </div>
    `;
  }

  const roundTabsHtml = tournament.rounds
    .map(
      (r) => `
        <button
          type="button"
          class="bracket-tab-btn ${r.roundIndex === activeMobileRound ? 'is-selected' : ''}"
          data-testid="bracket-round-tab-${r.roundIndex}"
          data-round-tab="${r.roundIndex}"
          aria-pressed="${r.roundIndex === activeMobileRound ? 'true' : 'false'}"
        >${r.shortLabel}</button>
      `,
    )
    .join('');

  const columnsHtml = tournament.rounds
    .map((round) =>
      renderRoundColumn(round, tournament.humanPlayerId, selectedMatchId, activeMobileRound),
    )
    .join('');

  container.innerHTML = `
    <main class="tournament-screen" data-testid="tournament-screen">
      <div class="tournament-shell">
        <header class="tournament-header">
          <button type="button" class="btn btn-secondary tourn-back-btn" data-testid="tournament-back-btn">
            ← Menú
          </button>
          <div class="tourn-title-group">
            <h1>${escapeHtml(tournament.name)}</h1>
            <span class="tourn-rules-meta">${tournament.size} jugadores · ${tournament.targetScore} pts · ${tournament.withFlor ? 'Con Flor' : 'Sin Flor'}</span>
          </div>
        </header>

        ${heroActionHtml}

        <div class="bracket-round-tabs" role="tablist" aria-label="Rondas del torneo">
          ${roundTabsHtml}
        </div>

        <div class="bracket-scroll-viewport">
          <div class="bracket-board cols-${tournament.rounds.length}" data-testid="bracket-board">
            ${columnsHtml}
          </div>
        </div>
      </div>
    </main>
  `;

  container.querySelector('[data-testid="tournament-back-btn"]')?.addEventListener('click', () => {
    callbacks.onBackToMenu();
  });
  container
    .querySelector('[data-testid="play-tournament-match-btn"]')
    ?.addEventListener('click', () => {
      callbacks.onPlayMyMatch();
    });
  container
    .querySelector('[data-testid="simulate-remaining-btn"]')
    ?.addEventListener('click', () => {
      callbacks.onSimulateRemaining();
    });
  container.querySelector('[data-testid="finish-tournament-btn"]')?.addEventListener('click', () => {
    callbacks.onFinishTournament();
  });
  container.querySelector('[data-testid="new-tournament-btn"]')?.addEventListener('click', () => {
    callbacks.onStartNewTournament();
  });

  container.querySelectorAll<HTMLButtonElement>('[data-round-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number.parseInt(btn.dataset.roundTab ?? '0', 10);
      if (Number.isFinite(idx)) {
        callbacks.onSelectRound(idx);
      }
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-testid="bracket-match-card"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.matchId ?? null;
      callbacks.onSelectMatch(selectedMatchId === id ? null : id);
    });
  });
}
