import {
  BracketMatchSlot,
  getCurrentHumanTournamentMatch,
  TournamentPlacement,
  TournamentRound,
  TournamentState,
} from '../competition/index.js';
import { escapeHtml } from './html-escape.js';
import { renderSubscreenHeader } from './setup-components.js';

export interface TournamentViewCallbacks {
  readonly onBackToMenu: () => void;
  readonly onSelectRound: (roundIndex: number) => void;
  readonly onSelectMatch: (matchId: string | null) => void;
  readonly onPlayMyMatch: () => void;
  readonly onSimulateRemaining: () => void;
  readonly onFinishTournament: () => void;
  readonly onStartNewTournament: () => void;
  readonly onRequestAbandon?: () => void;
  readonly onConfirmAbandon?: () => void;
  readonly onCancelAbandon?: () => void;
  readonly secondChanceOffer?: {
    readonly available: boolean;
    readonly isFreeRescue: boolean;
    readonly busy?: boolean;
    readonly onAccept: () => void;
  };
}

const PLACEMENT_LABELS: Readonly<Record<TournamentPlacement, string>> = {
  champion: 'Campeón',
  runner_up: 'Subcampeón',
  semifinal: 'Semifinales',
  quarterfinal: 'Cuartos de Final',
  participant: 'Primera Ronda',
};

function renderDeltaLabel(delta: number | null): string {
  if (delta === null) return '';
  if (delta > 0) return `<span class="slot-elo-delta is-up">+${delta}</span>`;
  if (delta < 0) return `<span class="slot-elo-delta is-down">${delta}</span>`;
  return '<span class="slot-elo-delta">0</span>';
}

function renderTrophyCrestSvg(isChampion: boolean): string {
  const stroke = isChampion ? 'var(--deco-gold-light, #f6dc8d)' : 'var(--antique-brass, #c8a45d)';
  return `
    <svg class="tourn-hero-crest" width="38" height="38" viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <circle cx="20" cy="20" r="18" stroke="${stroke}" stroke-opacity="0.45" stroke-width="1.2" />
      <path d="M13 11 H27 V18 C27 22.2 23.9 25 20 25 C16.1 25 13 22.2 13 18 Z" stroke="${stroke}" stroke-width="1.8" fill="${stroke}" fill-opacity="0.14" />
      <path d="M13 13 H9.5 C9.5 17 10.8 19.2 13.2 19.6 M27 13 H30.5 C30.5 17 29.2 19.2 26.8 19.6" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" />
      <path d="M20 25 V29 M15.5 29 H24.5" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" />
    </svg>
  `;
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
      class="bracket-match-card ${isHumanMatch ? 'is-human-match' : ''} ${slot.status === 'completed' ? 'is-completed' : ''} ${slot.status === 'ready' ? 'is-ready' : ''} ${isSelected ? 'is-selected' : ''}"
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
  const completedCount = round.matches.filter((m) => m.status === 'completed').length;
  const totalCount = round.matches.length;
  const statusTag =
    completedCount === totalCount
      ? 'Finalizada'
      : completedCount > 0
        ? `${completedCount}/${totalCount}`
        : `${totalCount} ${totalCount === 1 ? 'cruce' : 'cruces'}`;

  const slotsHtml = round.matches
    .map((slot) => renderBracketSlot(slot, humanId, selectedMatchId))
    .join('');

  return `
    <section
      class="bracket-round-col ${isMobileVisible ? 'is-mobile-active' : ''}"
      data-testid="bracket-round-col-${round.roundIndex}"
      aria-label="${round.label}"
    >
      <div class="bracket-round-head">
        <h3 class="bracket-round-title">${round.label}</h3>
        <span class="bracket-round-counter">${statusTag}</span>
      </div>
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
  confirmAbandonOpen = false,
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
    const oppSeed = humanIsA ? currentMatch.playerBSeed : currentMatch.playerASeed;
    const myName = humanIsA ? currentMatch.playerAName : currentMatch.playerBName;
    const myElo = humanIsA ? currentMatch.playerAEloAtMatch : currentMatch.playerBEloAtMatch;
    const mySeed = humanIsA ? currentMatch.playerASeed : currentMatch.playerBSeed;

    heroActionHtml = `
      <section class="tourn-hero-banner is-active-round" aria-label="Tu próximo partido">
        <div class="tourn-matchup-copy">
          <div class="tourn-hero-top-row">
            <span class="tourn-kicker">${escapeHtml(currentRoundLabel)}</span>
            <span class="tourn-status-pill is-live">Tu cruce</span>
          </div>
          <div class="tourn-featured-versus">
            <div class="tourn-fighter is-human">
              <span class="tourn-fighter-name">${escapeHtml(myName)}</span>
              <span class="tourn-fighter-meta">${mySeed !== null ? `#${mySeed} · ` : ''}${myElo ?? '—'} Elo</span>
            </div>
            <span class="tourn-vs-badge" aria-hidden="true">VS</span>
            <div class="tourn-fighter is-rival">
              <span class="tourn-fighter-name">${escapeHtml(oppName)}</span>
              <span class="tourn-fighter-meta">${oppSeed !== null ? `#${oppSeed} · ` : ''}${oppElo ?? '—'} Elo</span>
            </div>
          </div>
        </div>
        <button type="button" class="btn btn-cta tourn-cta-btn" data-testid="play-tournament-match-btn">
          Jugar partido
        </button>
      </section>
    `;
  } else if (tournament.status === 'eliminated_pending') {
    const placementLabel = tournament.humanPlacement
      ? PLACEMENT_LABELS[tournament.humanPlacement]
      : 'la copa';
    const bonusBadge =
      tournament.humanBonusElo > 0
        ? `<span class="tourn-status-pill is-bonus">+${tournament.humanBonusElo} Elo · ${placementLabel}</span>`
        : `<span class="tourn-status-pill is-eliminated">${placementLabel}</span>`;
    const showSecondChance =
      tournament.humanEliminatedRound === 0 &&
      tournament.secondChanceUsed !== true &&
      callbacks.secondChanceOffer?.available === true;
    const secondChanceCta = callbacks.secondChanceOffer?.isFreeRescue
      ? 'Revivir gratis (1/día)'
      : 'Ver aviso · Revivir';
    const secondChanceHtml = showSecondChance
      ? `
        <div class="reward-offer-plaque" data-testid="tournament-second-chance-offer">
          <div class="reward-offer-copy">
            <span class="reward-offer-badge">◆ Segunda oportunidad</span>
            <span class="reward-offer-title">Repechaje en primera ronda (solo PvE)</span>
          </div>
          <button
            type="button"
            class="reward-offer-btn"
            data-testid="tournament-second-chance-btn"
            ${callbacks.secondChanceOffer?.busy ? 'disabled' : ''}
          >${secondChanceCta}</button>
        </div>
      `
      : '';
    heroActionHtml = `
      <section class="tourn-hero-banner is-eliminated" aria-label="Eliminado de la copa">
        <div class="tourn-matchup-copy">
          <div class="tourn-hero-top-row">
            <span class="tourn-kicker">Eliminado de la copa</span>
            ${bonusBadge}
          </div>
          <strong class="tourn-hero-headline">Simulá las llaves restantes para coronar al campeón o empezá una nueva copa.</strong>
        </div>
        ${secondChanceHtml}
        <div class="tourn-action-pair">
          <button type="button" class="btn btn-cta tourn-cta-btn" data-testid="simulate-remaining-btn">
            Simular resto del torneo
          </button>
          <button type="button" class="btn btn-secondary tourn-secondary-btn" data-testid="finish-tournament-btn">
            Nueva Copa
          </button>
        </div>
      </section>
    `;
  } else {
    const humanChampion = tournament.championId === tournament.humanPlayerId;
    const bonusPill =
      tournament.humanBonusElo > 0
        ? `<span class="tourn-status-pill is-bonus">Bonus +${tournament.humanBonusElo} Elo</span>`
        : '';
    heroActionHtml = `
      <section
        class="tourn-hero-banner ${humanChampion ? 'is-champion' : 'is-finished'}"
        data-testid="tournament-champion-banner"
        aria-label="Resultado de la copa"
      >
        <div class="tourn-champion-row">
          ${renderTrophyCrestSvg(humanChampion)}
          <div class="tourn-matchup-copy">
            <div class="tourn-hero-top-row">
              <span class="tourn-kicker">${humanChampion ? '¡Campeón de la Copa!' : 'Copa finalizada'}</span>
              ${bonusPill}
            </div>
            <strong class="tourn-hero-headline">Campeón: ${escapeHtml(tournament.championName ?? 'IA')}</strong>
          </div>
        </div>
        <button type="button" class="btn btn-cta tourn-cta-btn" data-testid="new-tournament-btn">
          Nueva Copa
        </button>
      </section>
    `;
  }

  const roundTabsHtml = tournament.rounds
    .map((r) => {
      const allDone = r.matches.every((m) => m.status === 'completed');
      const isCurrent =
        tournament.status === 'in_progress' && r.roundIndex === tournament.currentRoundIndex;
      return `
        <button
          type="button"
          class="bracket-tab-btn ${r.roundIndex === activeMobileRound ? 'is-selected' : ''} ${allDone ? 'is-done' : ''} ${isCurrent ? 'is-current-round' : ''}"
          data-testid="bracket-round-tab-${r.roundIndex}"
          data-round-tab="${r.roundIndex}"
          role="tab"
          aria-selected="${r.roundIndex === activeMobileRound ? 'true' : 'false'}"
          aria-pressed="${r.roundIndex === activeMobileRound ? 'true' : 'false'}"
        >
          <span>${r.shortLabel}</span>
          ${isCurrent ? '<span class="bracket-tab-dot" aria-hidden="true"></span>' : ''}
        </button>
      `;
    })
    .join('');

  const columnsHtml = tournament.rounds
    .map((round) =>
      renderRoundColumn(round, tournament.humanPlayerId, selectedMatchId, activeMobileRound),
    )
    .join('');

  const headerRightHtml = `<span class="tourn-header-rules-pill">${tournament.targetScore} pts</span>`;

  const abandonFooterHtml =
    tournament.status !== 'completed'
      ? `
        <footer class="tourn-abandon-footer">
          ${
            confirmAbandonOpen
              ? `
                <div class="tourn-inline-confirm" data-testid="tournament-abandon-confirm" role="alert">
                  <span class="tourn-confirm-text">¿Abandonar esta copa y descartar el progreso?</span>
                  <div class="tourn-confirm-btns">
                    <button type="button" class="btn btn-secondary" data-testid="cancel-abandon-tournament-btn">
                      Cancelar
                    </button>
                    <button type="button" class="btn btn-danger" data-testid="confirm-abandon-tournament-btn">
                      Sí, abandonar
                    </button>
                  </div>
                </div>
              `
              : `
                <button
                  type="button"
                  class="btn btn-ghost tourn-abandon-btn"
                  data-testid="tournament-abandon-btn"
                >Abandonar copa</button>
              `
          }
        </footer>
      `
      : '';

  container.innerHTML = `
    <main class="subscreen-page tournament-screen" data-testid="tournament-screen">
      ${renderSubscreenHeader(tournament.name, 'tournament-back-btn', headerRightHtml)}

      <div class="tournament-shell">
        <div class="tourn-rules-strip">
          <span>${tournament.size} jugadores</span>
          <span aria-hidden="true">·</span>
          <span>${tournament.targetScore} pts</span>
          <span aria-hidden="true">·</span>
          <span>${tournament.withFlor ? 'Con Flor' : 'Sin Flor'}</span>
        </div>

        ${heroActionHtml}

        <div class="bracket-round-tabs" role="tablist" aria-label="Rondas del torneo">
          ${roundTabsHtml}
        </div>

        <div class="bracket-scroll-viewport">
          <div class="bracket-board cols-${tournament.rounds.length}" data-testid="bracket-board">
            ${columnsHtml}
          </div>
        </div>

        ${abandonFooterHtml}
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
  container
    .querySelector('[data-testid="tournament-second-chance-btn"]')
    ?.addEventListener('click', () => {
      callbacks.secondChanceOffer?.onAccept();
    });
  container.querySelector('[data-testid="finish-tournament-btn"]')?.addEventListener('click', () => {
    callbacks.onFinishTournament();
  });
  container.querySelector('[data-testid="new-tournament-btn"]')?.addEventListener('click', () => {
    callbacks.onStartNewTournament();
  });
  container.querySelector('[data-testid="tournament-abandon-btn"]')?.addEventListener('click', () => {
    callbacks.onRequestAbandon?.();
  });
  container
    .querySelector('[data-testid="confirm-abandon-tournament-btn"]')
    ?.addEventListener('click', () => {
      callbacks.onConfirmAbandon?.();
    });
  container
    .querySelector('[data-testid="cancel-abandon-tournament-btn"]')
    ?.addEventListener('click', () => {
      callbacks.onCancelAbandon?.();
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
