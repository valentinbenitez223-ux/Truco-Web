import { AnimationCue, CalloutCue } from './types.js';

export interface PreRenderRects {
  readonly handCards: ReadonlyMap<string, DOMRect>;
  readonly oppOrigin: DOMRect | null;
  readonly deckOrigin: DOMRect | null;
}

const activeAnimations = new Set<Animation>();
let calloutTimerId: number | null = null;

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

/**
 * Captures pre-render bounding boxes for FLIP transitions before DOM replacement.
 */
export function capturePreRenderRects(screenRoot: HTMLElement): PreRenderRects {
  const handCards = new Map<string, DOMRect>();
  screenRoot.querySelectorAll<HTMLElement>('[data-testid="hand-card"]').forEach((el) => {
    const id = el.dataset.cardId;
    if (id) {
      handCards.set(id, el.getBoundingClientRect());
    }
  });
  const oppEl = screenRoot.querySelector<HTMLElement>('.opp-cards');
  const deckEl = screenRoot.querySelector<HTMLElement>('[data-testid="table-deck"]');
  return {
    handCards,
    oppOrigin: oppEl ? oppEl.getBoundingClientRect() : null,
    deckOrigin: deckEl ? deckEl.getBoundingClientRect() : null,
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
  const playerCards = Array.from(
    screenRoot.querySelectorAll<HTMLElement>('[data-testid="hand-card"]'),
  );
  const oppCards = Array.from(screenRoot.querySelectorAll<HTMLElement>('.opp-mini-card'));
  const targets = [...oppCards, ...playerCards];

  if (targets.length === 0) {
    return;
  }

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
    const dx = deckOrigin
      ? deckOrigin.left + deckOrigin.width / 2 - (toRect.left + toRect.width / 2)
      : -120;
    const dy = deckOrigin
      ? deckOrigin.top + deckOrigin.height / 2 - (toRect.top + toRect.height / 2)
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
          transform: 'translate(0px, 0px) scale(1) rotate(var(--fan-angle, 0deg))',
        },
      ],
      {
        duration: 220,
        delay: idx * 38,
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
  const originRect =
    played.seatId === 0
      ? preRects.handCards.get(played.cardId) ?? null
      : preRects.oppOrigin;

  const dx = originRect
    ? originRect.left + originRect.width / 2 - (destRect.left + destRect.width / 2)
    : 0;
  const dy = originRect
    ? originRect.top + originRect.height / 2 - (destRect.top + destRect.height / 2)
    : played.seatId === 0
      ? 140
      : -120;

  animateElement(
    cardEl,
    [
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
      duration: 245,
      easing: 'cubic-bezier(0.2, 0.9, 0.25, 1)',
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

  layer.innerHTML = `<div class="kinetic-callout tone-${callout.tone} ${callout.heavy ? 'is-heavy' : ''}">${callout.text}</div>`;
  const pill = layer.firstElementChild as HTMLElement | null;
  if (!pill) {
    return;
  }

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
        { opacity: 0, transform: 'scale(0.62) translateY(8px)' },
        { opacity: 1, transform: 'scale(1.08) translateY(-2px)', offset: 0.24 },
        { opacity: 1, transform: 'scale(1) translateY(0px)', offset: 0.42 },
        { opacity: 1, transform: 'scale(1) translateY(0px)', offset: 0.78 },
        { opacity: 0, transform: 'scale(0.95) translateY(-8px)' },
      ],
      { duration: 840, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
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
  }, reduced ? 540 : 860);
}

/**
 * Executes post-render physical animations (staggered deal, FLIP card slap,
 * trick resolution pulse, kinetic callouts, and subtle micro-shake).
 */
export function runPostRenderAnimations(
  screenRoot: HTMLElement,
  preRects: PreRenderRects,
  cue: AnimationCue,
): void {
  const reduced = prefersReducedMotion();

  if (cue.dealTriggered) {
    runDealAnimation(screenRoot, preRects.deckOrigin, reduced);
  }
  if (cue.playedCard) {
    runCardSlapAnimation(screenRoot, preRects, cue.playedCard, reduced);
  }
  if (cue.resolvedTrick) {
    runTrickResolveAnimation(screenRoot, cue.resolvedTrick, reduced);
  }
  if (cue.callout) {
    runKineticCallout(screenRoot, cue.callout, reduced);
  }
}
