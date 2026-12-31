import type { Card, CardId } from '../engine/types.js';
import {
  BOSS_BY_ID,
  DECK_TRICK_BY_ID,
  HAND_CATEGORY_BY_ID,
  HAND_SIZE,
  JOKER_BY_ID,
  MAX_JOKER_SLOTS,
  MIN_DECK_SIZE,
  STAGES,
  STAGE_HANDS_LIMIT,
  SUITS,
  detectHandCategory,
  getJokerSellValue,
  type CardSeal,
  type DeckTrickId,
  type JokerInstance,
  type RoguelikeCard,
  type RunState,
  type StageKind,
  type StageRewardBreakdown,
  type Suit,
} from '../roguelike/index.js';
import {
  getSuitDisplayName,
  renderCardBackSvg,
  renderCardSvg,
} from './card-svg.js';
import { escapeHtml } from './html-escape.js';

export type VisualPhase =
  | 'idle'
  | 'dealing'
  | 'discarding'
  | 'scoring'
  | 'stage_clear'
  | 'transitioning'
  | 'run_end';

export type DisplayedScreen = 'table' | 'shop' | 'run_over';

export interface RoguelikeMeta {
  readonly bestScore: number;
  readonly highestMesa: number;
  readonly runsWon: number;
  readonly runsPlayed: number;
  readonly activeRunBestHand?: number;
}

export interface ScoringTableSnapshot {
  readonly playedCards: readonly [RoguelikeCard, RoguelikeCard, RoguelikeCard];
  readonly prevStageScore: number;
  readonly prevChips: number;
  readonly categoryName: string;
  readonly categoryLevel: number;
  readonly initialTantos: number;
  readonly initialMulti: number;
}

export interface StageClearOverlayState {
  readonly reward: StageRewardBreakdown;
  readonly canProceed: boolean;
}

export interface TrickModalDraft {
  readonly trickId: DeckTrickId;
  readonly selectedCardUids: readonly string[];
  readonly targetSuit: Suit;
  readonly seal: CardSeal;
}

export interface RoguelikeRenderState {
  readonly title: string;
  readonly run: RunState;
  readonly meta: RoguelikeMeta;
  readonly runBestHandScore: number;
  readonly displayedScreen: DisplayedScreen;
  readonly visualPhase: VisualPhase;
  readonly selectedCardUids: readonly string[];
  readonly newlyDealtUids: readonly string[];
  readonly inspectedJokerUid: string | null;
  readonly justBoughtJokerUid: string | null;
  readonly scoringSnapshot: ScoringTableSnapshot | null;
  readonly stageClearOverlay: StageClearOverlayState | null;
  readonly errorMessage: string | null;
  readonly tutorialStep?: 1 | 2 | 3 | 4 | 5 | null;
  readonly tutorialStep3Completed?: boolean;
  readonly bgmMuted?: boolean;
}

const STAGE_KIND_LABELS: Readonly<Record<StageKind, string>> = {
  CHICA: 'Chica',
  GRANDE: 'Grande',
  JEFE: 'Jefe',
};

const SUIT_SHORT_SYMBOL: Readonly<Record<Suit, string>> = {
  espada: '⚔',
  basto: '♣',
  oro: '●',
  copa: '♥',
};

const PARTICLE_VECTORS: readonly {
  readonly x: number;
  readonly y: number;
  readonly rot: number;
  readonly delay: number;
  readonly emerald?: boolean;
}[] = [
  { x: -135, y: -115, rot: 210, delay: 0 },
  { x: -90, y: -150, rot: -160, delay: 30, emerald: true },
  { x: -20, y: -165, rot: 140, delay: 50 },
  { x: 60, y: -155, rot: -220, delay: 20, emerald: true },
  { x: 132, y: -110, rot: 190, delay: 40 },
  { x: 155, y: -30, rot: -130, delay: 70 },
  { x: 140, y: 60, rot: 240, delay: 35, emerald: true },
  { x: 85, y: 120, rot: -175, delay: 65 },
  { x: 10, y: 140, rot: 155, delay: 45 },
  { x: -75, y: 125, rot: -200, delay: 55, emerald: true },
  { x: -140, y: 65, rot: 185, delay: 25 },
  { x: -152, y: -25, rot: -150, delay: 60 },
];

const CONFETTI_SPECS: readonly {
  readonly x: string;
  readonly drift: string;
  readonly dur: string;
  readonly delay: number;
  readonly tone: '' | ' is-emerald' | ' is-crimson';
}[] = [
  { x: '8%', drift: '22px', dur: '3.2s', delay: 0, tone: '' },
  { x: '16%', drift: '-18px', dur: '3.8s', delay: 420, tone: ' is-emerald' },
  { x: '24%', drift: '14px', dur: '2.9s', delay: 900, tone: '' },
  { x: '33%', drift: '-24px', dur: '3.5s', delay: 180, tone: ' is-crimson' },
  { x: '42%', drift: '20px', dur: '3.1s', delay: 650, tone: '' },
  { x: '50%', drift: '-14px', dur: '3.7s', delay: 1100, tone: ' is-emerald' },
  { x: '58%', drift: '26px', dur: '3.0s', delay: 300, tone: '' },
  { x: '66%', drift: '-20px', dur: '3.4s', delay: 780, tone: ' is-crimson' },
  { x: '75%', drift: '16px', dur: '3.6s', delay: 140, tone: '' },
  { x: '84%', drift: '-18px', dur: '3.0s', delay: 520, tone: ' is-emerald' },
  { x: '92%', drift: '-22px', dur: '3.5s', delay: 860, tone: '' },
  { x: '28%', drift: '28px', dur: '4.0s', delay: 1300, tone: ' is-emerald' },
  { x: '62%', drift: '-26px', dur: '3.9s', delay: 1450, tone: '' },
  { x: '47%', drift: '12px', dur: '3.3s', delay: 1620, tone: ' is-crimson' },
];

export function formatMultiValue(value: number): string {
  if (Number.isInteger(value)) {
    return String(value);
  }
  return Number(value.toFixed(2)).toString();
}

function toClassicCard(card: RoguelikeCard): Card {
  return {
    id: `${card.rank}_${card.suit}` as CardId,
    suit: card.suit,
    rank: card.rank,
  };
}

function getJokerLiveSummary(joker: JokerInstance, run: RunState): string {
  switch (joker.id) {
    case 'envite':
      return `Acumulado actual: +${joker.accumulatedMulti} Multi`;
    case 'mano_de_hierro':
      return `Ahora mismo: +${run.stage.discardsRemaining * 3} Multi (${run.stage.discardsRemaining} desc.)`;
    case 'el_payador':
      if (run.chips >= 30) return `Activo: ×2.5 Multi (${run.chips} fichas)`;
      if (run.chips >= 15) return `Activo: ×1.5 Multi (${run.chips} fichas)`;
      return `Necesitás 15 fichas para ×1.5 (${run.chips}/15)`;
    case 'falta_envido':
      return run.stage.handsRemaining === 1
        ? '¡Lista! Se activa en esta bajada (×3 Multi)'
        : `Se activa en la última bajada (quedan ${run.stage.handsRemaining})`;
    case 'pulperia':
      return run.stage.handsPlayed < 3
        ? `Activa si ganás en 3 bajadas o menos (van ${run.stage.handsPlayed})`
        : 'Ya superaste las 3 bajadas en esta etapa';
    default:
      return JOKER_BY_ID[joker.id].trigger === 'PASSIVE'
        ? 'Efecto pasivo siempre activo'
        : 'Activo en cada bajada';
  }
}

function renderJokerBar(
  run: RunState,
  inspectedJokerUid: string | null,
  justBoughtJokerUid: string | null,
): string {
  const slotsHtml: string[] = [];
  for (let i = 0; i < MAX_JOKER_SLOTS; i += 1) {
    const joker = run.jokers[i];
    if (!joker) {
      slotsHtml.push(`
        <div class="rl-joker-slot" data-testid="rl-joker-slot-${i}" aria-label="Slot de amuleto vacío">
          <span>+</span>
        </div>
      `);
      continue;
    }
    const def = JOKER_BY_ID[joker.id];
    const rarityClass = def.rarity === 'RARE' ? 'is-rare' : 'is-common';
    const isSelected = joker.uid === inspectedJokerUid;
    const isJustBought = joker.uid === justBoughtJokerUid;
    const tagHtml =
      joker.id === 'envite' && joker.accumulatedMulti > 0
        ? `<span class="rl-joker-slot-tag" data-rl-joker-tag="${escapeHtml(joker.uid)}">+${joker.accumulatedMulti}M</span>`
        : joker.id === 'el_payador' && run.chips >= 15
          ? `<span class="rl-joker-slot-tag" data-rl-joker-tag="${escapeHtml(joker.uid)}">×${run.chips >= 30 ? '2.5' : '1.5'}</span>`
          : '';
    slotsHtml.push(`
      <button
        type="button"
        class="rl-joker-slot is-equipped ${rarityClass}${isSelected ? ' is-selected' : ''}${isJustBought ? ' is-just-bought' : ''}"
        data-testid="rl-joker-slot-${i}"
        data-rl-action="inspect-joker"
        data-joker-uid="${escapeHtml(joker.uid)}"
        aria-pressed="${isSelected ? 'true' : 'false'}"
        aria-label="${escapeHtml(def.name)}: ${escapeHtml(def.description)}"
      >
        <span class="rl-joker-slot-name">${escapeHtml(def.name)}</span>
        ${tagHtml}
      </button>
    `);
  }

  let popoverHtml = '';
  if (inspectedJokerUid !== null) {
    const idx = run.jokers.findIndex((j) => j.uid === inspectedJokerUid);
    const joker = idx >= 0 ? run.jokers[idx] : undefined;
    if (joker) {
      const def = JOKER_BY_ID[joker.id];
      const sellValue = getJokerSellValue(joker.id);
      const rarityLabel = def.rarity === 'RARE' ? 'Raro' : 'Común';
      const rarityClass = def.rarity === 'RARE' ? 'is-rare' : 'is-common';
      popoverHtml = `
        <div class="rl-joker-popover" data-testid="rl-joker-popover">
          <div class="rl-popover-head">
            <h3 class="rl-popover-title">
              ${escapeHtml(def.name)}
              <span class="rl-popover-rarity ${rarityClass}">${rarityLabel}</span>
            </h3>
            <button
              type="button"
              class="rl-popover-close"
              data-rl-action="close-joker-popover"
              aria-label="Cerrar detalle de amuleto"
            >×</button>
          </div>
          <p class="rl-popover-desc">${escapeHtml(def.description)}</p>
          <p class="rl-popover-live">${escapeHtml(getJokerLiveSummary(joker, run))}</p>
          <div class="rl-popover-actions">
            <button
              type="button"
              class="rl-popover-btn"
              data-testid="rl-joker-move-left"
              data-rl-action="move-joker-left"
              data-joker-uid="${escapeHtml(joker.uid)}"
              aria-label="Mover amuleto a la izquierda"
              ${idx <= 0 ? 'disabled' : ''}
            >←</button>
            <button
              type="button"
              class="rl-popover-btn"
              data-testid="rl-joker-move-right"
              data-rl-action="move-joker-right"
              data-joker-uid="${escapeHtml(joker.uid)}"
              aria-label="Mover amuleto a la derecha"
              ${idx >= run.jokers.length - 1 ? 'disabled' : ''}
            >→</button>
            <button
              type="button"
              class="rl-popover-btn is-sell"
              data-testid="rl-joker-sell-btn"
              data-rl-action="sell-joker"
              data-joker-uid="${escapeHtml(joker.uid)}"
            >Vender (+${sellValue})</button>
          </div>
        </div>
      `;
    }
  }

  return `
    <section class="rl-joker-bar-wrap" aria-label="Amuletos equipados">
      <div class="rl-joker-bar" data-testid="rl-joker-bar">${slotsHtml.join('')}</div>
      ${popoverHtml}
    </section>
  `;
}

function renderMusicIconSvg(muted: boolean): string {
  if (muted) {
    return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M9 18V5l12-2v13"></path>
      <circle cx="6" cy="18" r="3"></circle>
      <circle cx="18" cy="16" r="3"></circle>
      <line x1="3" y1="3" x2="21" y2="21"></line>
    </svg>`;
  }
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M9 18V5l12-2v13"></path>
    <circle cx="6" cy="18" r="3"></circle>
    <circle cx="18" cy="16" r="3"></circle>
  </svg>`;
}

function renderHeader(
  leftBtnHtml: string,
  titleText: string,
  chips: number,
  drawCount: number,
  showNewRunBtn: boolean,
  showTutorialBtn = false,
  bgmMuted = false,
): string {
  return `
    <header class="rl-header">
      ${leftBtnHtml}
      <div class="rl-header-center">
        <span class="rl-stage-label" data-testid="rl-stage-label">${escapeHtml(titleText)}</span>
        <span class="rl-chips-badge" data-testid="rl-chips-badge">🪙 <span data-rl-el="chips-num">${chips}</span></span>
      </div>
      <div class="rl-header-right">
        <button
          type="button"
          class="rl-header-btn"
          data-testid="rl-deck-btn"
          data-rl-action="open-deck"
          aria-label="Ver mazo (${drawCount} cartas en mazo)"
        >Mazo (${drawCount})</button>
        <button
          type="button"
          class="rl-header-btn is-icon${bgmMuted ? ' is-muted' : ''}"
          data-testid="rl-bgm-toggle-btn"
          data-rl-action="toggle-bgm"
          aria-pressed="${bgmMuted ? 'true' : 'false'}"
          aria-label="${bgmMuted ? 'Activar música' : 'Silenciar música'}"
          title="${bgmMuted ? 'Activar música' : 'Silenciar música'}"
        >${renderMusicIconSvg(bgmMuted)}</button>
        ${
          showTutorialBtn
            ? `<button
                type="button"
                class="rl-header-btn is-ghost"
                data-testid="rl-tutorial-btn"
                data-rl-action="open-tutorial"
                aria-label="Tutorial interactivo"
                title="Tutorial"
              >?</button>`
            : ''
        }
        ${
          showNewRunBtn
            ? `<button
                type="button"
                class="rl-header-btn is-ghost"
                data-testid="rl-new-run-btn"
                data-rl-action="new-run-open"
                aria-label="Iniciar nueva run"
                title="Nueva Run"
              >Nueva</button>`
            : ''
        }
      </div>
    </header>
  `;
}

export function renderSelectionPreviewHtml(
  run: RunState,
  selectedCardUids: readonly string[],
): string {
  const handByUid = new Map(run.stage.hand.map((c) => [c.uid, c]));
  const c0 = selectedCardUids[0] ? handByUid.get(selectedCardUids[0]) : undefined;
  const c1 = selectedCardUids[1] ? handByUid.get(selectedCardUids[1]) : undefined;
  const c2 = selectedCardUids[2] ? handByUid.get(selectedCardUids[2]) : undefined;
  if (!c0 || !c1 || !c2) {
    return renderIdleCenterHtml(run);
  }

  const sieteBravoActive = run.jokers.some((j) => j.id === 'siete_bravo');
  const detected = detectHandCategory([c0, c1, c2], {
    sieteBravoActive,
    bossId: run.stage.definition.bossId,
  });
  const def = HAND_CATEGORY_BY_ID[detected.category];
  const level = Math.max(1, run.handLevels[detected.category]);
  const tantos = detected.baseTantos + (level - 1) * def.levelTantos;
  const multi = detected.baseMulti + (level - 1) * def.levelMulti;

  return `
    <div class="rl-hand-preview" data-testid="rl-hand-preview">
      <div class="rl-preview-name">
        ${escapeHtml(def.name)}<span class="rl-preview-level">Nv.${level}</span>
      </div>
      <div class="rl-formula-row">
        <span class="rl-pill-tantos">${tantos}</span>
        <span class="rl-formula-op">×</span>
        <span class="rl-pill-multi">${formatMultiValue(multi)}</span>
      </div>
      ${
        detected.downgradedFromFlor
          ? '<span class="rl-last-summary">Regla del Jefe: Flor cuenta como Envido</span>'
          : ''
      }
    </div>
  `;
}

export function renderIdleCenterHtml(run: RunState): string {
  const lastEval = run.stage.lastEvaluation;
  const lastSummary = lastEval
    ? `<div class="rl-last-summary">Última: ${escapeHtml(HAND_CATEGORY_BY_ID[lastEval.category].name)} → +${lastEval.finalScore} pts</div>`
    : '';
  return `
    <div class="rl-idle-cue">
      Elegí 3 cartas para bajar o 1–3 para descartar
    </div>
    ${lastSummary}
  `;
}

function renderScoringCascadeShell(snapshot: ScoringTableSnapshot): string {
  const cardsHtml = snapshot.playedCards
    .map(
      (card, idx) => `
        <div
          class="rl-cascade-card is-entering"
          data-rl-card-slot="${idx}"
          style="--play-delay:${idx * 45}ms"
        >
          <div class="rl-cascade-card-inner">
            ${renderCardSvg(toClassicCard(card))}
          </div>
        </div>
      `,
    )
    .join('');

  return `
    <button
      type="button"
      class="rl-cascade-panel"
      data-testid="rl-cascade-panel"
      data-rl-el="cascade-panel"
      data-rl-action="skip-cascade"
      aria-label="Animación de puntaje. Tocá para saltar."
    >
      <div class="rl-cascade-category" data-rl-el="cascade-category">
        ${escapeHtml(snapshot.categoryName)} · Nv.${snapshot.categoryLevel}
      </div>
      <div class="rl-cascade-cards">${cardsHtml}</div>
      <div class="rl-formula-row">
        <span class="rl-pill-tantos" data-testid="rl-cascade-tantos" data-rl-el="cascade-tantos">${snapshot.initialTantos}</span>
        <span class="rl-formula-op">×</span>
        <span class="rl-pill-multi" data-testid="rl-cascade-multi" data-rl-el="cascade-multi">${formatMultiValue(snapshot.initialMulti)}</span>
        <span class="rl-subtotal-wrap" data-rl-el="cascade-subtotal-wrap" hidden>
          <span class="rl-formula-op">=</span>
          <span class="rl-pill-total" data-rl-el="cascade-subtotal">0</span>
        </span>
      </div>
      <div class="rl-cascade-caption" data-testid="rl-cascade-caption" data-rl-el="cascade-caption">
        Evaluando jugada…
      </div>
      <div class="rl-cascade-score-pop" data-testid="rl-cascade-final" data-rl-el="cascade-final" hidden></div>
      <div class="rl-truco-banner" data-testid="rl-truco-result" data-rl-el="cascade-truco-banner" hidden></div>
      <div class="rl-chips-note" data-rl-el="cascade-chips-note" hidden></div>
      <span class="rl-skip-hint">Tocá para saltar</span>
    </button>
  `;
}

function renderStageClearOverlay(
  stage: RunState['stage'],
  overlay: StageClearOverlayState,
): string {
  const { reward, canProceed } = overlay;
  const particlesHtml = PARTICLE_VECTORS.map(
    (p) =>
      `<span class="rl-particle${p.emerald ? ' is-emerald' : ''}" style="--p-x:${p.x}px;--p-y:${p.y}px;--p-rot:${p.rot}deg;--p-delay:${p.delay}ms" aria-hidden="true"></span>`,
  ).join('');

  const rows: { label: string; value: number; delay: number }[] = [
    { label: `Recompensa ${STAGE_KIND_LABELS[stage.definition.kind]}`, value: reward.baseReward, delay: 40 },
  ];
  if (reward.unusedHandsBonus > 0) {
    rows.push({ label: 'Bajadas sobrantes', value: reward.unusedHandsBonus, delay: 110 });
  }
  if (reward.interest > 0) {
    rows.push({ label: 'Interés', value: reward.interest, delay: 180 });
  }
  if (reward.pulperiaBonus > 0) {
    rows.push({ label: 'Pulpería', value: reward.pulperiaBonus, delay: 250 });
  }

  return `
    <div class="rl-stage-clear-overlay" data-testid="rl-stage-clear-overlay">
      <div class="rl-particles" aria-hidden="true">${particlesHtml}</div>
      <section class="rl-stage-clear-card">
        <p class="rl-stage-clear-kicker">Mesa ${stage.definition.mesa}/6 · ${escapeHtml(STAGE_KIND_LABELS[stage.definition.kind])}</p>
        <h2 class="rl-stage-clear-title">¡Etapa superada!</h2>
        <div class="rl-reward-list">
          ${rows
            .map(
              (row) =>
                `<div class="rl-reward-row" style="--r-delay:${row.delay}ms"><span>${escapeHtml(row.label)}</span><strong>+${row.value}</strong></div>`,
            )
            .join('')}
          <div class="rl-reward-row is-total" style="--r-delay:310ms">
            <span>Total ganado</span>
            <strong data-rl-el="reward-total">+${reward.total} fichas</strong>
          </div>
        </div>
        <button
          type="button"
          class="rl-btn rl-btn-primary"
          data-testid="rl-go-shop-btn"
          data-rl-action="go-to-shop"
          ${canProceed ? '' : 'disabled'}
        >Ir a El Boliche →</button>
      </section>
    </div>
  `;
}

function renderHandFan(
  run: RunState,
  selectedCardUids: readonly string[],
  newlyDealtUids: readonly string[],
  interactive: boolean,
): string {
  const { stage } = run;
  const faceDownSet = new Set(stage.faceDownCardIds);
  const dealtSet = new Set(newlyDealtUids);
  const lunaActive = stage.definition.bossId === 'comisario_luna';
  const count = stage.hand.length;
  const mid = (count - 1) / 2;

  let dealIndex = 0;
  const cardsHtml = stage.hand
    .map((card, idx) => {
      const orderIdx = selectedCardUids.indexOf(card.uid);
      const isSelected = orderIdx >= 0;
      const isFaceDown = faceDownSet.has(card.uid);
      const isDebuffed = !isFaceDown && lunaActive && card.suit === 'espada';
      const isDealing = dealtSet.has(card.uid);
      const dealDelay = isDealing ? dealIndex * 55 : 0;
      if (isDealing) {
        dealIndex += 1;
      }
      const sealClass =
        !isFaceDown && card.seal === 'GOLD'
          ? ' is-seal-gold'
          : !isFaceDown && card.seal === 'MARKED'
            ? ' is-seal-marked'
            : '';

      const offset = idx - mid;
      const rot = (offset * 2.6).toFixed(2);
      const y = (Math.abs(offset) * Math.abs(offset) * 2.2).toFixed(1);

      const ariaParts: string[] = [];
      if (isFaceDown) {
        ariaParts.push('Carta boca abajo');
      } else {
        ariaParts.push(`${card.rank} de ${getSuitDisplayName(card.suit)}`);
        if (card.seal === 'GOLD') ariaParts.push('Sello Dorado +3 fichas');
        if (card.seal === 'MARKED') ariaParts.push('Sello Marcada ×2');
        if (isDebuffed) ariaParts.push('Fuerza anulada por Comisario Luna');
      }
      if (isSelected) ariaParts.push(`seleccionada #${orderIdx + 1}`);

      return `
        <button
          type="button"
          class="rl-card-btn${isSelected ? ' is-selected' : ''}${isDealing ? ' is-dealing' : ''}${sealClass}${isDebuffed ? ' is-boss-debuffed' : ''}"
          style="--fan-rot:${rot}deg;--fan-y:${y}px;--deal-delay:${dealDelay}ms"
          data-testid="rl-card-${escapeHtml(card.uid)}"
          data-rl-action="toggle-card"
          data-card-uid="${escapeHtml(card.uid)}"
          aria-pressed="${isSelected ? 'true' : 'false'}"
          aria-label="${escapeHtml(ariaParts.join(', '))}"
          ${interactive ? '' : 'disabled'}
        >
          ${isSelected ? `<span class="rl-card-order">${orderIdx + 1}</span>` : ''}
          ${isFaceDown ? renderCardBackSvg() : renderCardSvg(toClassicCard(card))}
          ${isFaceDown ? '<span class="rl-facedown-tag">Tapada</span>' : ''}
          ${
            !isFaceDown && card.seal === 'GOLD'
              ? '<span class="rl-seal-badge is-gold" data-testid="rl-card-seal-gold">✦+3</span>'
              : !isFaceDown && card.seal === 'MARKED'
                ? '<span class="rl-seal-badge is-marked" data-testid="rl-card-seal-marked">×2</span>'
                : ''
          }
          ${isDebuffed ? '<span class="rl-debuff-badge">0⚔</span>' : ''}
        </button>
      `;
    })
    .join('');

  return `<section class="rl-hand-zone" aria-label="Tu mano"><div class="rl-hand-fan" data-testid="rl-hand-fan">${cardsHtml}</div></section>`;
}

function renderTableScreen(view: RoguelikeRenderState): string {
  const {
    run,
    visualPhase,
    selectedCardUids,
    newlyDealtUids,
    inspectedJokerUid,
    scoringSnapshot,
    stageClearOverlay,
    errorMessage,
  } = view;
  const { stage } = run;
  const { definition } = stage;

  const isScoringOrOverlay =
    scoringSnapshot !== null || stageClearOverlay !== null;
  const stageScoreDisplay = scoringSnapshot
    ? scoringSnapshot.prevStageScore
    : stage.score;
  const chipsDisplay = scoringSnapshot ? scoringSnapshot.prevChips : run.chips;
  const pctRatio = Math.max(
    0,
    Math.min(1, stageScoreDisplay / Math.max(1, definition.targetScore)),
  );
  const kindLabel = STAGE_KIND_LABELS[definition.kind];
  const bossDef = definition.bossId ? BOSS_BY_ID[definition.bossId] : null;
  const missingCards = Math.max(0, HAND_SIZE - stage.hand.length);
  const drawLabel =
    stage.hand.length === 0
      ? `Robar ${Math.min(HAND_SIZE, stage.drawPile.length)} cartas`
      : `Robar +${Math.min(missingCards, stage.drawPile.length)} cartas`;
  const trucoThreshold = Math.round(definition.targetScore * 0.4);

  const selectedCount = selectedCardUids.length;
  const tutorialStep = view.tutorialStep ?? null;
  const inTutorial = tutorialStep !== null;
  const canInteractHand =
    !isScoringOrOverlay &&
    visualPhase === 'idle' &&
    run.phase === 'PLAYING' &&
    tutorialStep !== 5;
  const canPlay =
    canInteractHand && selectedCount === 3 && tutorialStep !== 4;
  const canDiscard =
    canInteractHand &&
    selectedCount >= 1 &&
    selectedCount <= 3 &&
    stage.discardsRemaining > 0 &&
    tutorialStep !== 2 &&
    tutorialStep !== 3;

  let centerHtml = '';
  if (scoringSnapshot) {
    centerHtml = renderScoringCascadeShell(scoringSnapshot);
  } else if (
    !stageClearOverlay &&
    run.phase === 'AWAITING_DRAW' &&
    !stage.trucoUsedInStage
  ) {
    centerHtml = `
      <div class="rl-truco-window" data-testid="rl-truco-window">
        <p class="rl-truco-kicker">Ventana ciega · 1 por etapa</p>
        <h2 class="rl-truco-title">¿Cantás Truco antes de robar?</h2>
        <p class="rl-truco-copy">
          Si tu próxima bajada llega a <strong>${trucoThreshold} pts</strong> (40%), suma <strong>×2</strong>.
          Si no llega, suma <strong>0</strong>. Las fichas doradas se conservan.
        </p>
        <div class="rl-truco-actions">
          <button
            type="button"
            class="rl-btn rl-btn-crimson"
            data-testid="rl-call-truco-btn"
            data-rl-action="call-truco"
            ${tutorialStep === 1 ? 'disabled' : ''}
          >Cantar Truco (×2 / 0)</button>
          <button
            type="button"
            class="rl-btn rl-btn-emerald"
            data-testid="rl-draw-hand-btn"
            data-rl-action="draw-hand"
          >${escapeHtml(drawLabel)}</button>
        </div>
      </div>
    `;
  } else if (selectedCount === 3) {
    centerHtml = renderSelectionPreviewHtml(run, selectedCardUids);
  } else {
    centerHtml = renderIdleCenterHtml(run);
  }

  return `
    <main class="rl-screen" data-testid="rl-table-screen">
      ${renderHeader(
        '<button type="button" class="rl-header-btn" data-testid="rl-back-menu-btn" data-rl-action="back-menu">← Menú</button>',
        inTutorial ? 'Práctica · Mesa 1/6' : `Mesa ${definition.mesa}/6 · ${kindLabel}`,
        chipsDisplay,
        stage.drawPile.length,
        !inTutorial,
        !inTutorial,
        view.bgmMuted ?? false,
      )}
      ${errorMessage ? `<div class="rl-error-bar" role="alert">${escapeHtml(errorMessage)}</div>` : ''}
      ${
        bossDef
          ? `<div class="rl-boss-pill" data-testid="rl-boss-pill">
              <span class="rl-boss-name">Jefe: ${escapeHtml(bossDef.name)}</span>
              <span class="rl-boss-desc">${escapeHtml(bossDef.description)}</span>
            </div>`
          : ''
      }
      <section class="rl-scoreboard" aria-label="Progreso de etapa">
        <div class="rl-score-top">
          <div class="rl-score-value" data-testid="rl-stage-score" data-rl-el="stage-score-wrap">
            <span data-rl-el="stage-score-num">${stageScoreDisplay.toLocaleString('es-AR')}</span>
            <span class="rl-score-target">/ ${definition.targetScore.toLocaleString('es-AR')}</span>
          </div>
          ${
            stage.trucoActive || (scoringSnapshot && stage.lastEvaluation?.trucoTriggered)
              ? '<span class="rl-truco-active-badge" data-testid="rl-truco-active-badge">TRUCO ×2</span>'
              : ''
          }
        </div>
        <div
          class="rl-progress-track"
          role="progressbar"
          data-rl-el="stage-progress-track"
          aria-valuenow="${Math.round(pctRatio * 100)}"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-label="Puntaje hacia el objetivo de la etapa"
        >
          <div
            class="rl-progress-fill${pctRatio >= 1 ? ' is-complete' : ''}"
            data-rl-el="stage-progress-fill"
            style="--progress:${pctRatio.toFixed(4)}"
          ></div>
        </div>
        <div class="rl-counters">
          <span class="rl-counter-pill" data-testid="rl-hands-counter">Bajadas: <strong>${stage.handsRemaining}/${STAGE_HANDS_LIMIT}</strong></span>
          <span class="rl-counter-pill" data-testid="rl-discards-counter">Descartes: <strong>${stage.discardsRemaining}/${stage.maxDiscards}</strong></span>
        </div>
      </section>
      ${renderJokerBar(run, inspectedJokerUid, null)}
      <div class="rl-center" data-rl-el="center-area">${centerHtml}</div>
      ${renderHandFan(run, selectedCardUids, newlyDealtUids, canInteractHand)}
      <footer class="rl-footer">
        <button
          type="button"
          class="rl-btn rl-btn-primary"
          data-testid="rl-play-hand-btn"
          data-rl-action="play-hand"
          ${canPlay ? '' : 'disabled'}
        >Bajar (${selectedCount}/3)</button>
        <button
          type="button"
          class="rl-btn rl-btn-secondary"
          data-testid="rl-discard-btn"
          data-rl-action="discard"
          ${canDiscard ? '' : 'disabled'}
        >Al Mazo (${selectedCount})</button>
      </footer>
      ${stageClearOverlay ? renderStageClearOverlay(stage, stageClearOverlay) : ''}
    </main>
  `;
}

function renderShopScreen(view: RoguelikeRenderState): string {
  const { run, inspectedJokerUid, justBoughtJokerUid, errorMessage } = view;
  const shop = run.shop;
  if (!shop) {
    return '';
  }
  const reward = run.lastStageReward;
  const rewardParts: string[] = [];
  if (reward) {
    rewardParts.push(`Base +${reward.baseReward}`);
    if (reward.unusedHandsBonus > 0) rewardParts.push(`Bajadas +${reward.unusedHandsBonus}`);
    if (reward.interest > 0) rewardParts.push(`Interés +${reward.interest}`);
    if (reward.pulperiaBonus > 0) rewardParts.push(`Pulpería +${reward.pulperiaBonus}`);
  }

  const jokerOffersHtml = shop.jokers
    .map((offer, idx) => {
      const def = JOKER_BY_ID[offer.jokerId];
      const slotsFull = run.jokers.length >= MAX_JOKER_SLOTS;
      const canAfford = run.chips >= offer.cost;
      const disabled = offer.purchased || slotsFull || !canAfford;
      const btnText = offer.purchased
        ? 'Comprado'
        : slotsFull
          ? 'Slots llenos'
          : `Comprar (${offer.cost})`;
      return `
        <article
          class="rl-offer-card${def.rarity === 'RARE' ? ' is-rare' : ''}${offer.purchased ? ' is-purchased' : ''}"
          data-rl-offer-joker="${idx}"
        >
          <div>
            <div class="rl-offer-meta">${def.rarity === 'RARE' ? 'Raro' : 'Común'} · ${offer.cost} fichas</div>
            <h3 class="rl-offer-title">${escapeHtml(def.name)}</h3>
            <p class="rl-offer-desc">${escapeHtml(def.description)}</p>
          </div>
          <button
            type="button"
            class="rl-btn rl-btn-emerald rl-offer-btn"
            data-testid="rl-shop-joker-${idx}"
            data-rl-action="buy-joker"
            data-offer-index="${idx}"
            ${disabled ? 'disabled' : ''}
          >${escapeHtml(btnText)}</button>
        </article>
      `;
    })
    .join('');

  const upgrade = shop.handUpgrade;
  let upgradeHtml = '';
  if (upgrade) {
    const catDef = HAND_CATEGORY_BY_ID[upgrade.category];
    const curLvl = run.handLevels[upgrade.category];
    const disabled = upgrade.purchased || run.chips < upgrade.cost;
    upgradeHtml = `
      <article class="rl-offer-card${upgrade.purchased ? ' is-purchased' : ''}" data-rl-offer-upgrade>
        <div>
          <div class="rl-offer-meta">Mejora de Canto · ${upgrade.cost} fichas</div>
          <h3 class="rl-offer-title">${escapeHtml(catDef.name)} (Nv.${curLvl} → ${curLvl + 1})</h3>
          <p class="rl-offer-desc">+${catDef.levelTantos} Tantos / +${catDef.levelMulti} Multi permanente.</p>
        </div>
        <button
          type="button"
          class="rl-btn rl-btn-primary rl-offer-btn"
          data-testid="rl-shop-upgrade-btn"
          data-rl-action="buy-upgrade"
          ${disabled ? 'disabled' : ''}
        >${upgrade.purchased ? 'Comprado' : `Mejorar (${upgrade.cost})`}</button>
      </article>
    `;
  }

  const trick = shop.deckTrick;
  let trickHtml = '';
  if (trick) {
    const trickDef = DECK_TRICK_BY_ID[trick.trickId];
    const belowMin =
      trick.trickId === 'burn_two' && run.deck.length <= MIN_DECK_SIZE;
    const disabled = trick.purchased || run.chips < trick.cost || belowMin;
    const btnText = trick.purchased
      ? 'Comprado'
      : belowMin
        ? `Mínimo ${MIN_DECK_SIZE} cartas`
        : `Elegir cartas (${trick.cost})`;
    trickHtml = `
      <article class="rl-offer-card${trick.purchased ? ' is-purchased' : ''}" data-rl-offer-trick>
        <div>
          <div class="rl-offer-meta">Truco de Mazo · ${trick.cost} fichas</div>
          <h3 class="rl-offer-title">${escapeHtml(trickDef.name)}</h3>
          <p class="rl-offer-desc">${escapeHtml(trickDef.description)}</p>
        </div>
        <button
          type="button"
          class="rl-btn rl-btn-emerald rl-offer-btn"
          data-testid="rl-shop-trick-btn"
          data-rl-action="open-trick"
          ${disabled ? 'disabled' : ''}
        >${escapeHtml(btnText)}</button>
      </article>
    `;
  }

  const nextStage = STAGES[run.stage.stageIndex + 1];
  const nextLabel = nextStage
    ? `Mesa ${nextStage.mesa}/6 · ${STAGE_KIND_LABELS[nextStage.kind]} →`
    : 'Siguiente etapa →';

  return `
    <main class="rl-screen" data-testid="rl-shop-screen">
      ${renderHeader(
        '<button type="button" class="rl-header-btn" data-testid="rl-back-menu-btn" data-rl-action="back-menu">← Menú</button>',
        'El Boliche',
        run.chips,
        run.deck.length,
        true,
        true,
        view.bgmMuted ?? false,
      )}
      ${errorMessage ? `<div class="rl-error-bar" role="alert">${escapeHtml(errorMessage)}</div>` : ''}
      ${renderJokerBar(run, inspectedJokerUid, justBoughtJokerUid)}
      <div class="rl-shop-body">
        ${
          reward
            ? `<div class="rl-reward-ribbon" data-testid="rl-stage-reward-summary">
                <div class="rl-reward-head">
                  <span>Etapa superada · Cobro de fichas</span>
                  <span>+${reward.total} fichas</span>
                </div>
                <div class="rl-reward-parts">${escapeHtml(rewardParts.join(' · '))}</div>
              </div>`
            : ''
        }
        <section aria-label="Amuletos en oferta" data-rl-el="shop-offers-wrap">
          <h2 class="rl-shop-section-title">Amuletos</h2>
          <div class="rl-offer-grid">${jokerOffersHtml}</div>
        </section>
        <section aria-label="Mejoras y trucos de mazo">
          <h2 class="rl-shop-section-title">Cantos y Mazo</h2>
          <div class="rl-offer-grid">${upgradeHtml}${trickHtml}</div>
        </section>
      </div>
      <footer class="rl-footer">
        <button
          type="button"
          class="rl-btn rl-btn-secondary"
          data-testid="rl-shop-reroll-btn"
          data-rl-action="reroll-shop"
          ${run.chips < shop.rerollCost ? 'disabled' : ''}
        >Re-roll (${shop.rerollCost})</button>
        <button
          type="button"
          class="rl-btn rl-btn-primary"
          data-testid="rl-shop-next-stage-btn"
          data-rl-action="leave-shop"
        >${escapeHtml(nextLabel)}</button>
      </footer>
    </main>
  `;
}

function renderRunOverScreen(view: RoguelikeRenderState): string {
  const { run, meta, runBestHandScore } = view;
  const won = run.phase === 'RUN_WON';
  const mesaReached = run.stage.definition.mesa;
  const missing = Math.max(0, run.stage.definition.targetScore - run.stage.score);

  const confettiHtml = won
    ? `<div class="rl-victory-rays" aria-hidden="true"></div>
       <div class="rl-confetti-layer" aria-hidden="true">
         ${CONFETTI_SPECS.map(
           (c) =>
             `<span class="rl-confetti${c.tone}" style="--c-x:${c.x};--c-drift:${c.drift};--c-dur:${c.dur};--c-delay:${c.delay}ms"></span>`,
         ).join('')}
       </div>`
    : '';

  return `
    <main class="rl-screen" data-testid="rl-run-over-screen">
      <div class="rl-run-over${won ? ' is-victory' : ' is-defeat'}">
        ${confettiHtml}
        <section class="rl-run-over-card">
          <h1 class="rl-run-over-title${won ? '' : ' is-loss'}">
            ${won ? '¡Mesa 6 conquistada!' : 'Run finalizada'}
          </h1>
          <div class="rl-run-over-sub">
            ${
              won
                ? `Venciste a Don Jacinto Ortiz y completaste ${escapeHtml(view.title)}.`
                : `Te quedaste sin bajadas en Mesa ${mesaReached}/6 · ${escapeHtml(STAGE_KIND_LABELS[run.stage.definition.kind])}.
                   <div><span class="rl-deficit-pill">Faltaron ${missing.toLocaleString('es-AR')} pts</span></div>`
            }
          </div>
          <div class="rl-stats-grid">
            <div class="rl-stat-box">
              <span class="rl-stat-label">Mesa alcanzada</span>
              <strong class="rl-stat-value">${mesaReached}/6</strong>
            </div>
            <div class="rl-stat-box">
              <span class="rl-stat-label">Mejor bajada</span>
              <strong class="rl-stat-value" data-rl-el="end-best-hand">${runBestHandScore.toLocaleString('es-AR')}</strong>
            </div>
            <div class="rl-stat-box">
              <span class="rl-stat-label">Récord histórico</span>
              <strong class="rl-stat-value" data-rl-el="end-record">${meta.bestScore.toLocaleString('es-AR')}</strong>
            </div>
            <div class="rl-stat-box">
              <span class="rl-stat-label">Ganadas / Jugadas</span>
              <strong class="rl-stat-value">${meta.runsWon} / ${meta.runsPlayed}</strong>
            </div>
          </div>
          <div class="rl-run-over-actions">
            <button
              type="button"
              class="rl-btn rl-btn-primary"
              data-testid="rl-play-again-btn"
              data-rl-action="play-again"
            >Jugar otra run</button>
            <button
              type="button"
              class="rl-btn rl-btn-secondary"
              data-testid="rl-back-menu-btn"
              data-rl-action="back-menu"
            >Volver al menú</button>
          </div>
        </section>
      </div>
    </main>
  `;
}

export function renderRoguelikeMain(view: RoguelikeRenderState): string {
  switch (view.displayedScreen) {
    case 'table':
      return renderTableScreen(view);
    case 'shop':
      return renderShopScreen(view);
    case 'run_over':
      return renderRunOverScreen(view);
  }
}

export function renderDeckDialogInner(run: RunState): string {
  const spentSet = new Set(run.stage.discardPile.map((c) => c.uid));
  const grouped = new Map<Suit, RoguelikeCard[]>();
  for (const suit of SUITS) {
    grouped.set(suit, []);
  }
  for (const card of run.deck) {
    grouped.get(card.suit)?.push(card);
  }

  const remainingTotal = run.deck.length - spentSet.size;
  const groupsHtml = SUITS.map((suit) => {
    const cards = (grouped.get(suit) ?? []).slice().sort((a, b) => a.rank - b.rank);
    const chipsHtml = cards
      .map((card) => {
        const isSpent = spentSet.has(card.uid);
        const sealClass =
          card.seal === 'GOLD'
            ? ' is-gold'
            : card.seal === 'MARKED'
              ? ' is-marked'
              : '';
        const sealIcon =
          card.seal === 'GOLD' ? '✦' : card.seal === 'MARKED' ? '×2' : '';
        return `<span class="rl-deck-chip${isSpent ? ' is-spent' : ''}${sealClass}">${card.rank}${SUIT_SHORT_SYMBOL[suit]}${sealIcon}</span>`;
      })
      .join('');
    return `
      <div class="rl-suit-group">
        <h3 class="rl-suit-group-title">${escapeHtml(getSuitDisplayName(suit))} (${cards.length})</h3>
        <div class="rl-chip-grid">${chipsHtml}</div>
      </div>
    `;
  }).join('');

  return `
    <div class="rl-dialog-header">
      <h1 id="rl-deck-dialog-title" class="rl-dialog-title">Mazo · ${remainingTotal}/${run.deck.length}</h1>
      <form method="dialog"><button type="submit" class="rl-dialog-close" aria-label="Cerrar">×</button></form>
    </div>
    <div class="rl-dialog-body">
      <p class="rl-dialog-note">
        En mazo por robar: <strong>${run.stage.drawPile.length}</strong> · En mano: <strong>${run.stage.hand.length}</strong> · Descartadas/jugadas: <strong>${run.stage.discardPile.length}</strong>.
      </p>
      ${groupsHtml}
    </div>
    <div class="rl-dialog-footer" style="grid-template-columns:1fr">
      <form method="dialog"><button type="submit" class="rl-btn rl-btn-secondary" style="width:100%" autofocus>Cerrar</button></form>
    </div>
  `;
}

export function renderTrickDialogInner(
  run: RunState,
  draft: TrickModalDraft,
): string {
  const trickDef = DECK_TRICK_BY_ID[draft.trickId];
  const maxSelectable =
    draft.trickId === 'burn_two' || draft.trickId === 'change_suit_two' ? 2 : 1;
  const selectedSet = new Set(draft.selectedCardUids);
  const grouped = new Map<Suit, RoguelikeCard[]>();
  for (const suit of SUITS) {
    grouped.set(suit, []);
  }
  for (const card of run.deck) {
    grouped.get(card.suit)?.push(card);
  }

  const burnViolation =
    draft.trickId === 'burn_two' &&
    run.deck.length - draft.selectedCardUids.length < MIN_DECK_SIZE;
  const canConfirm = draft.selectedCardUids.length >= 1 && !burnViolation;

  const groupsHtml = SUITS.map((suit) => {
    const cards = (grouped.get(suit) ?? []).slice().sort((a, b) => a.rank - b.rank);
    const buttonsHtml = cards
      .map((card) => {
        const isSelected = selectedSet.has(card.uid);
        const sealIcon =
          card.seal === 'GOLD' ? '✦' : card.seal === 'MARKED' ? '×2' : '';
        return `
          <button
            type="button"
            class="rl-trick-card-btn${isSelected ? ' is-selected' : ''}"
            data-rl-action="trick-toggle-card"
            data-card-uid="${escapeHtml(card.uid)}"
            aria-pressed="${isSelected ? 'true' : 'false'}"
          >${card.rank}${SUIT_SHORT_SYMBOL[suit]}${sealIcon}</button>
        `;
      })
      .join('');
    return `
      <div class="rl-suit-group">
        <h3 class="rl-suit-group-title">${escapeHtml(getSuitDisplayName(suit))}</h3>
        <div class="rl-chip-grid">${buttonsHtml}</div>
      </div>
    `;
  }).join('');

  let extraPickerHtml = '';
  if (draft.trickId === 'change_suit_two') {
    extraPickerHtml = `
      <div class="rl-suit-group">
        <h3 class="rl-suit-group-title">Palo destino</h3>
        <div class="rl-picker-row">
          ${SUITS.map(
            (suit) => `
              <button
                type="button"
                class="rl-picker-pill${draft.targetSuit === suit ? ' is-selected' : ''}"
                data-rl-action="trick-set-suit"
                data-suit="${suit}"
                aria-pressed="${draft.targetSuit === suit ? 'true' : 'false'}"
              >${escapeHtml(getSuitDisplayName(suit))}</button>
            `,
          ).join('')}
        </div>
      </div>
    `;
  } else if (draft.trickId === 'apply_seal') {
    extraPickerHtml = `
      <div class="rl-suit-group">
        <h3 class="rl-suit-group-title">Sello a aplicar</h3>
        <div class="rl-picker-row">
          <button
            type="button"
            class="rl-picker-pill${draft.seal === 'GOLD' ? ' is-selected' : ''}"
            data-rl-action="trick-set-seal"
            data-seal="GOLD"
            aria-pressed="${draft.seal === 'GOLD' ? 'true' : 'false'}"
          >Dorado (+3 fichas)</button>
          <button
            type="button"
            class="rl-picker-pill${draft.seal === 'MARKED' ? ' is-selected' : ''}"
            data-rl-action="trick-set-seal"
            data-seal="MARKED"
            aria-pressed="${draft.seal === 'MARKED' ? 'true' : 'false'}"
          >Marcada (×2)</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="rl-dialog-header">
      <h1 id="rl-trick-dialog-title" class="rl-dialog-title">${escapeHtml(trickDef.name)} (${trickDef.cost} fichas)</h1>
      <form method="dialog"><button type="submit" class="rl-dialog-close" aria-label="Cerrar">×</button></form>
    </div>
    <div class="rl-dialog-body">
      <p class="rl-dialog-note">
        ${escapeHtml(trickDef.description)} Elegidas: <strong>${draft.selectedCardUids.length}/${maxSelectable}</strong>.
      </p>
      ${
        burnViolation
          ? `<p class="rl-dialog-note is-error">El mazo no puede quedar por debajo de ${MIN_DECK_SIZE} cartas (actual: ${run.deck.length}).</p>`
          : ''
      }
      ${extraPickerHtml}
      ${groupsHtml}
    </div>
    <div class="rl-dialog-footer">
      <form method="dialog"><button type="submit" class="rl-btn rl-btn-secondary" style="width:100%">Cancelar</button></form>
      <button
        type="button"
        class="rl-btn rl-btn-primary"
        data-testid="rl-trick-confirm-btn"
        data-rl-action="trick-confirm"
        ${canConfirm ? '' : 'disabled'}
      >Confirmar</button>
    </div>
  `;
}

export function renderNewRunDialogInner(run: RunState): string {
  return `
    <div class="rl-dialog-header">
      <h1 id="rl-new-run-dialog-title" class="rl-dialog-title">¿Iniciar nueva run?</h1>
      <form method="dialog"><button type="submit" class="rl-dialog-close" aria-label="Cerrar">×</button></form>
    </div>
    <div class="rl-dialog-body">
      <p class="rl-dialog-note">
        Perderás el progreso actual en Mesa ${run.stage.definition.mesa}/6 y empezarás una partida nueva desde Mesa 1.
      </p>
    </div>
    <div class="rl-dialog-footer">
      <form method="dialog"><button type="submit" class="rl-btn rl-btn-secondary" style="width:100%" autofocus>Cancelar</button></form>
      <button
        type="button"
        class="rl-btn rl-btn-crimson"
        data-testid="rl-new-run-confirm-btn"
        data-rl-action="new-run-confirm"
      >Sí, nueva run</button>
    </div>
  `;
}
