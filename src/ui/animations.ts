import { SeatId } from '../engine/index.js';
import { cancelActiveCardDrag } from './card-drag.js';
import { AnimationCue, CalloutCue } from './types.js';

export interface PreRenderRects {
  readonly handCards: ReadonlyMap<string, DOMRect>;
  readonly seatOrigins: ReadonlyMap<number, DOMRect>;
  readonly oppOrigin: DOMRect | null;
  readonly deckOrigin: DOMRect | null;
  readonly prevOppBubbleSeq: number | null;
  readonly prevPlayerBubbleSeq: number | null;
  readonly prevSeatBubbleSeqs: ReadonlyMap<number, number>;
}

const SEAT_IDS: readonly number[] = [0, 1, 2, 3, 4, 5];

const activeAnimations = new Set<Animation>();
let calloutTimerId: number | null = null;

function isVisibleRect(rect: DOMRect | null): rect is DOMRect {
  return rect !== null && rect.width > 0 && rect.height > 0;
}

function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

function trackAnimation(anim: Animation | undefined): void {
  if (!anim) {
    return;
  }
  activeAnimations.add(anim);
  const cleanup = (): void => {
    activeAnimations.delete(anim);
  };
  anim.onfinish = cleanup;
  anim.oncancel = cleanup;
}

/**
 * Cancels all in-flight WAAPI animations cleanly before a rapid re-render.
 */
export function cancelActiveAnimations(): void {
  cancelActiveCardDrag();
  if (calloutTimerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(calloutTimerId);
    calloutTimerId = null;
  }
  for (const anim of activeAnimations) {
    try {
      anim.cancel();
    } catch {
      // Ignore already finished animations
    }
  }
  activeAnimations.clear();
}

/**
 * Computes a deterministic organic landing tilt (-3.6deg .. +3.6deg) for a played card.
 */
export function getCardLandingTilt(cardId: string, trickIndex: number): number {
  let hash = (trickIndex + 1) * 31;
  for (let i = 0; i < cardId.length; i += 1) {
    hash = (Math.imul(hash, 33) + cardId.charCodeAt(i)) | 0;
  }
  const normalized = ((Math.abs(hash) % 15) - 7) / 7; // -1..+1
  return Number((normalized * 3.6).toFixed(2));
}

function resolveSeatOriginRect(screenRoot: HTMLElement, seatId: number): DOMRect | null {
  const cardsEl = screenRoot.querySelector<HTMLElement>(`[data-seat-cards="${seatId}"]`);
  const cardsRect = cardsEl ? cardsEl.getBoundingClientRect() : null;
  if (isVisibleRect(cardsRect)) {
    return cardsRect;
  }
  const zoneEl = screenRoot.querySelector<HTMLElement>(`[data-seat-id="${seatId}"]`);
  const zoneRect = zoneEl ? zoneEl.getBoundingClientRect() : null;
  if (isVisibleRect(zoneRect)) {
    return zoneRect;
  }
  return null;
}

/**
 * Captures pre-render bounding boxes for FLIP transitions before DOM replacement.
 */
export function capturePreRenderRects(
  screenRoot: HTMLElement,
  viewerSeatId: SeatId = 0,
): PreRenderRects {
  const handCards = new Map<string, DOMRect>();
  screenRoot.querySelectorAll<HTMLElement>('[data-testid="hand-card"]').forEach((el) => {
    const id = el.dataset.cardId;
    if (id) {
      handCards.set(id, el.getBoundingClientRect());
    }
  });

  const seatOrigins = new Map<number, DOMRect>();
  for (const seatId of SEAT_IDS) {
    const rect = resolveSeatOriginRect(screenRoot, seatId);
    if (rect) {
      seatOrigins.set(seatId, rect);
    }
  }

  const oppEl = screenRoot.querySelector<HTMLElement>('.opp-cards');
  const oppElRect = oppEl ? oppEl.getBoundingClientRect() : null;
  const oppFallbackSeat = (viewerSeatId + 1) % 2;
  const oppOrigin = isVisibleRect(oppElRect)
    ? oppElRect
    : seatOrigins.get(oppFallbackSeat) ?? seatOrigins.get(1) ?? null;

  const deckEl = screenRoot.querySelector<HTMLElement>('[data-testid="table-deck"]');
  const deckElRect = deckEl ? deckEl.getBoundingClientRect() : null;
  const deckOrigin = isVisibleRect(deckElRect) ? deckElRect : null;

  const oppBubbleEl = screenRoot.querySelector<HTMLElement>('[data-testid="opponent-bubble"]');
  const playerBubbleEl = screenRoot.querySelector<HTMLElement>('[data-testid="player-bubble"]');
  const parseSeq = (el: HTMLElement | null): number | null => {
    const raw = el?.dataset.bubbleSeq;
    if (!raw) return null;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) ? n : null;
  };

  const prevSeatBubbleSeqs = new Map<number, number>();
  for (const seatId of SEAT_IDS) {
    const seatBubbleEl = screenRoot.querySelector<HTMLElement>(
      `[data-testid="seat-bubble-${seatId}"]`,
    );
    const seq = parseSeq(seatBubbleEl);
    if (seq !== null) {
      prevSeatBubbleSeqs.set(seatId, seq);
    }
  }

  return {
    handCards,
    seatOrigins,
    oppOrigin,
    deckOrigin,
    prevOppBubbleSeq: parseSeq(oppBubbleEl),
    prevPlayerBubbleSeq: parseSeq(playerBubbleEl),
    prevSeatBubbleSeqs,
  };
}

function animateElement(
  el: HTMLElement,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
): void {
  if (typeof el.animate !== 'function') {
    return;
  }
  try {
    const anim = el.animate(keyframes, options);
    trackAnimation(anim);
  } catch {
    // Tolerate environments without full WAAPI support
  }
}

function runDealAnimation(
  screenRoot: HTMLElement,
  deckOrigin: DOMRect | null,
  reduced: boolean,
): void {
  const liveDeckEl = screenRoot.querySelector<HTMLElement>('[data-testid="table-deck"]');
  const liveDeckRect = liveDeckEl ? liveDeckEl.getBoundingClientRect() : null;
  const resolvedDeckOrigin = isVisibleRect(deckOrigin)
    ? deckOrigin
    : isVisibleRect(liveDeckRect)
      ? liveDeckRect
      : null;

  const oppCards = Array.from(screenRoot.querySelectorAll<HTMLElement>('.opp-mini-card')).filter(
    (el) => isVisibleRect(el.getBoundingClientRect()),
  );
  const sideCards = Array.from(screenRoot.querySelectorAll<HTMLElement>('.side-mini-card')).filter(
    (el) => isVisibleRect(el.getBoundingClientRect()),
  );
  const playerCards = Array.from(
    screenRoot.querySelectorAll<HTMLElement>('[data-testid="hand-card"]'),
  );
  const targets = [...oppCards, ...sideCards, ...playerCards];

  if (targets.length === 0) {
    return;
  }

  const staggerMs = targets.length > 8 ? 22 : 38;

  targets.forEach((el, idx) => {
    if (reduced) {
      animateElement(
        el,
        [{ opacity: 0.25 }, { opacity: 1 }],
        { duration: 85, easing: 'linear', fill: 'backwards' },
      );
      return;
    }

    const toRect = el.getBoundingClientRect();
    const dx = resolvedDeckOrigin
      ? resolvedDeckOrigin.left + resolvedDeckOrigin.width / 2 - (toRect.left + toRect.width / 2)
      : -120;
    const dy = resolvedDeckOrigin
      ? resolvedDeckOrigin.top + resolvedDeckOrigin.height / 2 - (toRect.top + toRect.height / 2)
      : -80;

    animateElement(
      el,
      [
        {
          opacity: 0,
          transform: `translate(${dx}px, ${dy}px) scale(0.42) rotate(-14deg)`,
        },
        {
          opacity: 1,
          transform: 'translate(0px, var(--fan-y, 0px)) scale(1) rotate(var(--fan-angle, 0deg))',
        },
      ],
      {
        duration: 220,
        delay: idx * staggerMs,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'backwards',
      },
    );
  });
}

function runCardSlapAnimation(
  screenRoot: HTMLElement,
  preRects: PreRenderRects,
  played: NonNullable<AnimationCue['playedCard']>,
  reduced: boolean,
  viewerSeatId: SeatId = 0,
): void {
  const cardEl = screenRoot.querySelector<HTMLElement>(
    `[data-card-play-key="${played.key}"]`,
  );
  if (!cardEl) {
    return;
  }

  if (reduced) {
    animateElement(
      cardEl,
      [{ opacity: 0.2 }, { opacity: 1 }],
      { duration: 85, easing: 'linear' },
    );
    return;
  }

  const destRect = cardEl.getBoundingClientRect();
  const isViewer = played.seatId === viewerSeatId;
  const originRect = isViewer
    ? preRects.handCards.get(played.cardId) ?? preRects.seatOrigins.get(viewerSeatId) ?? null
    : preRects.seatOrigins.get(played.seatId) ??
      resolveSeatOriginRect(screenRoot, played.seatId) ??
      preRects.oppOrigin;

  const dx = originRect
    ? originRect.left + originRect.width / 2 - (destRect.left + destRect.width / 2)
    : 0;
  const dy = originRect
    ? originRect.top + originRect.height / 2 - (destRect.top + destRect.height / 2)
    : isViewer
      ? 140
      : -120;

  animateElement(
    cardEl,
    played.wasDragged
      ? [
          {
            opacity: 0.94,
            transform: `translate(${dx}px, ${dy}px) scale(1.06) rotate(0deg)`,
          },
          {
            opacity: 1,
            transform: 'translate(0px, 0px) scale(1) rotate(var(--card-tilt, 0deg))',
          },
        ]
      : [
          {
            opacity: 0.85,
            transform: `translate(${dx}px, ${dy}px) scale(1.08) rotate(0deg)`,
          },
          {
            opacity: 1,
            transform: 'translate(0px, 0px) scale(1.05) rotate(var(--card-tilt, 0deg))',
            offset: 0.78,
          },
          {
            opacity: 1,
            transform: 'translate(0px, 0px) scale(1) rotate(var(--card-tilt, 0deg))',
          },
        ],
    {
      duration: played.wasDragged ? 195 : 245,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    },
  );
}

function runTrickResolveAnimation(
  screenRoot: HTMLElement,
  resolved: NonNullable<AnimationCue['resolvedTrick']>,
  reduced: boolean,
): void {
  if (reduced) {
    return;
  }
  const col = screenRoot.querySelector<HTMLElement>(
    `[data-testid="trick-col-${resolved.trickIndex}"]`,
  );
  if (!col) {
    return;
  }
  if (resolved.outcome === 'parda') {
    const cards = col.querySelectorAll<HTMLElement>('.trick-card');
    cards.forEach((c) => {
      animateElement(
        c,
        [
          { opacity: 1, transform: 'rotate(var(--card-tilt, 0deg)) scale(1)' },
          { opacity: 0.85, transform: 'rotate(var(--card-tilt, 0deg)) scale(1.04)' },
          { opacity: 1, transform: 'rotate(var(--card-tilt, 0deg)) scale(1)' },
        ],
        { duration: 280, easing: 'ease-out' },
      );
    });
    return;
  }

  const winnerCard = col.querySelector<HTMLElement>('.trick-card.is-winner');
  if (winnerCard) {
    animateElement(
      winnerCard,
      [
        { transform: 'rotate(var(--card-tilt, 0deg)) scale(1)' },
        { transform: 'rotate(var(--card-tilt, 0deg)) scale(1.07)' },
        { transform: 'rotate(var(--card-tilt, 0deg)) scale(1.03)' },
      ],
      { duration: 300, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }
}

function runKineticCallout(
  screenRoot: HTMLElement,
  callout: CalloutCue,
  reduced: boolean,
): void {
  const layer = screenRoot.querySelector<HTMLElement>('[data-testid="kinetic-callout-layer"]');
  if (!layer) {
    return;
  }

  const pill = document.createElement('div');
  pill.className = `kinetic-callout tone-${callout.tone}${callout.heavy ? ' is-heavy' : ''}`;
  pill.textContent = callout.text;
  layer.replaceChildren(pill);

  if (reduced) {
    animateElement(
      pill,
      [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }],
      { duration: 520, easing: 'linear', fill: 'forwards' },
    );
  } else {
    animateElement(
      pill,
      [
        { opacity: 0, transform: 'scale(0.68) translateY(10px)' },
        { opacity: 1, transform: 'scale(1.06) translateY(-1px)', offset: 0.22 },
        { opacity: 1, transform: 'scale(1) translateY(0px)', offset: 0.4 },
        { opacity: 1, transform: 'scale(1) translateY(0px)', offset: 0.74 },
        { opacity: 0, transform: 'scale(0.92) translateY(-10px)' },
      ],
      { duration: 880, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
    );

    if (callout.heavy) {
      const felt = screenRoot.querySelector<HTMLElement>('[data-testid="table-felt"]');
      if (felt) {
        animateElement(
          felt,
          [
            { transform: 'translate(0, 0)' },
            { transform: 'translate(-2px, 1.5px)' },
            { transform: 'translate(2px, -1.5px)' },
            { transform: 'translate(-1.5px, -1px)' },
            { transform: 'translate(1.5px, 1px)' },
            { transform: 'translate(0, 0)' },
          ],
          { duration: 220, easing: 'ease-out' },
        );
      }
    }
  }

  calloutTimerId = window.setTimeout(() => {
    calloutTimerId = null;
    if (layer.isConnected) {
      layer.innerHTML = '';
    }
  }, reduced ? 540 : 900);
}

function runBubbleEntryOrCrossFade(
  el: HTMLElement | null,
  prevSeq: number | null,
  reduced: boolean,
): void {
  if (!el) {
    return;
  }
  const seqRaw = el.dataset.bubbleSeq;
  const currentSeq = seqRaw ? Number.parseInt(seqRaw, 10) : null;
  if (currentSeq === null || currentSeq === prevSeq) {
    return;
  }
  const isCrossFade = prevSeq !== null && prevSeq !== currentSeq;
  if (reduced) {
    animateElement(el, [{ opacity: 0 }, { opacity: 1 }], {
      duration: 90,
      easing: 'linear',
    });
    return;
  }
  if (isCrossFade) {
    animateElement(
      el,
      [
        { opacity: 0.28, transform: 'translateY(4px) scale(0.96)' },
        { opacity: 1, transform: 'translateY(0px) scale(1)' },
      ],
      { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
    return;
  }
  animateElement(
    el,
    [
      { opacity: 0, transform: 'translateY(8px) scale(0.92)' },
      { opacity: 1, transform: 'translateY(0px) scale(1)' },
    ],
    { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
  );
}

/**
 * Triggers a smooth 220ms fade-out in-place for an expiring speech bubble.
 */
export function animateBubbleFadeOutElement(el: HTMLElement): void {
  const reduced = prefersReducedMotion();
  el.classList.add('is-exiting-bubble');
  animateElement(
    el,
    reduced
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [
          { opacity: 1, transform: 'translateY(0px) scale(1)' },
          { opacity: 0, transform: 'translateY(-4px) scale(0.95)' },
        ],
    {
      duration: reduced ? 90 : 220,
      easing: reduced ? 'linear' : 'cubic-bezier(0.4, 0, 0.2, 1)',
      fill: 'forwards',
    },
  );
}

/**
 * Executes post-render physical animations (staggered deal, FLIP card slap,
 * trick resolution pulse, kinetic callouts, and organic speech bubble transitions).
 */
export function runPostRenderAnimations(
  screenRoot: HTMLElement,
  preRects: PreRenderRects,
  cue: AnimationCue,
  viewerSeatId: SeatId = 0,
): void {
  const reduced = prefersReducedMotion();

  if (cue.dealTriggered) {
    runDealAnimation(screenRoot, preRects.deckOrigin, reduced);
  }
  if (cue.playedCard) {
    runCardSlapAnimation(screenRoot, preRects, cue.playedCard, reduced, viewerSeatId);
  }
  if (cue.resolvedTrick) {
    runTrickResolveAnimation(screenRoot, cue.resolvedTrick, reduced);
  }
  if (cue.callout) {
    runKineticCallout(screenRoot, cue.callout, reduced);
  }

  runBubbleEntryOrCrossFade(
    screenRoot.querySelector<HTMLElement>('[data-testid="opponent-bubble"]'),
    preRects.prevOppBubbleSeq,
    reduced,
  );
  runBubbleEntryOrCrossFade(
    screenRoot.querySelector<HTMLElement>('[data-testid="player-bubble"]'),
    preRects.prevPlayerBubbleSeq,
    reduced,
  );
  for (const seatId of SEAT_IDS) {
    runBubbleEntryOrCrossFade(
      screenRoot.querySelector<HTMLElement>(`[data-testid="seat-bubble-${seatId}"]`),
      preRects.prevSeatBubbleSeqs.get(seatId) ?? null,
      reduced,
    );
  }
}
