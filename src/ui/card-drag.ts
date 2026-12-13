const DRAG_THRESHOLD_PX = 10;
const MOBILE_SWIPE_UP_PX = 65;

let activeDragCleanup: (() => void) | null = null;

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

/**
 * Cancels any in-progress pointer drag cleanly and removes window listeners.
 */
export function cancelActiveCardDrag(): void {
  if (activeDragCleanup) {
    const fn = activeDragCleanup;
    activeDragCleanup = null;
    fn();
  }
}

function suppressTrailingClick(btn: HTMLButtonElement): void {
  const blockClick = (clickEvent: MouseEvent): void => {
    clickEvent.preventDefault();
    clickEvent.stopImmediatePropagation();
  };
  btn.addEventListener('click', blockClick, { capture: true, once: true });
  window.setTimeout(() => {
    btn.removeEventListener('click', blockClick, { capture: true });
  }, 90);
}

function isInsideFeltDropZone(
  clientX: number,
  clientY: number,
  dy: number,
  feltRect: DOMRect | null,
  isMobileViewport: boolean,
): boolean {
  if (!feltRect) {
    return dy <= -MOBILE_SWIPE_UP_PX;
  }
  const insideFelt =
    clientX >= feltRect.left - 8 &&
    clientX <= feltRect.right + 8 &&
    clientY >= feltRect.top - 4 &&
    clientY <= feltRect.bottom + 14;
  const mobileSwipeUp =
    isMobileViewport &&
    dy <= -MOBILE_SWIPE_UP_PX &&
    clientX >= feltRect.left - 12 &&
    clientX <= feltRect.right + 12;
  return insideFelt || mobileSwipeUp;
}

/**
 * Attaches smooth 60fps Pointer Events drag-and-drop to playable hand cards.
 * Motions < 10px preserve native click/tap behavior for accessibility & tests.
 */
export function attachHandCardDrag(
  container: HTMLElement,
  onPlayCardDrag: (cardId: string) => void,
): void {
  cancelActiveCardDrag();

  const cards = container.querySelectorAll<HTMLButtonElement>('[data-testid="hand-card"]');
  cards.forEach((btn) => {
    if (btn.disabled) {
      return;
    }

    btn.addEventListener('pointerdown', (downEvent: PointerEvent) => {
      if (btn.disabled) {
        return;
      }
      if (downEvent.pointerType === 'mouse' && downEvent.button !== 0) {
        return;
      }
      const cardId = btn.dataset.cardId;
      if (!cardId) {
        return;
      }

      cancelActiveCardDrag();

      const pointerId = downEvent.pointerId;
      const startX = downEvent.clientX;
      const startY = downEvent.clientY;
      let lastX = startX;
      let lastTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let tiltDeg = 0;
      let currentDx = 0;
      let currentDy = 0;
      let dragging = false;
      let inDropZone = false;
      let cleanedUp = false;
      let cachedFeltRect: DOMRect | null = null;
      let isMobileViewport = false;

      const handZone = container.querySelector<HTMLElement>('[data-testid="player-hand-zone"]');
      const feltEl = container.querySelector<HTMLElement>('[data-testid="table-felt"]');
      const currentTrickCol = container.querySelector<HTMLElement>('.trick-col.is-current-trick');
      const reduced = prefersReducedMotion();

      try {
        btn.setPointerCapture?.(pointerId);
      } catch {
        // Synthetic events (e.g., Playwright mouse) may not support pointer capture
      }

      const detachChromeAndListeners = (resetCardStyle: boolean): void => {
        if (cleanedUp) {
          return;
        }
        cleanedUp = true;
        cachedFeltRect = null;
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
        window.removeEventListener('pointercancel', handleCancel);
        if (activeDragCleanup === abortDrag) {
          activeDragCleanup = null;
        }
        try {
          if (btn.hasPointerCapture?.(pointerId)) {
            btn.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore already released capture
        }
        handZone?.classList.remove('has-dragging-card');
        feltEl?.classList.remove('is-drop-ready', 'is-drop-armed');
        currentTrickCol?.classList.remove('is-drop-target');
        if (resetCardStyle) {
          btn.classList.remove('is-dragging');
          btn.style.transform = '';
        }
      };

      const abortDrag = (): void => {
        detachChromeAndListeners(true);
      };

      const applyTransform = (dx: number, dy: number, tilt: number): void => {
        btn.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(1.07) rotate(${tilt.toFixed(2)}deg)`;
      };

      const handleMove = (moveEvent: PointerEvent): void => {
        if (moveEvent.pointerId !== pointerId || cleanedUp) {
          return;
        }
        currentDx = moveEvent.clientX - startX;
        currentDy = moveEvent.clientY - startY;

        if (!dragging) {
          if (Math.hypot(currentDx, currentDy) < DRAG_THRESHOLD_PX) {
            return;
          }
          dragging = true;
          cachedFeltRect = feltEl ? feltEl.getBoundingClientRect() : null;
          isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 768;
          btn.classList.add('is-dragging');
          handZone?.classList.add('has-dragging-card');
          feltEl?.classList.add('is-drop-ready');
        }

        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const dt = Math.max(8, now - lastTime);
        const vx = (moveEvent.clientX - lastX) / dt;
        lastX = moveEvent.clientX;
        lastTime = now;

        const targetTilt = reduced ? 0 : Math.max(-10, Math.min(10, vx * 8.5));
        tiltDeg = reduced ? 0 : tiltDeg * 0.62 + targetTilt * 0.38;

        applyTransform(currentDx, currentDy, tiltDeg);

        const nextInDropZone = isInsideFeltDropZone(
          moveEvent.clientX,
          moveEvent.clientY,
          currentDy,
          cachedFeltRect,
          isMobileViewport,
        );
        if (nextInDropZone !== inDropZone) {
          inDropZone = nextInDropZone;
          feltEl?.classList.toggle('is-drop-armed', inDropZone);
          currentTrickCol?.classList.toggle('is-drop-target', inDropZone);
        }
      };

      const finishGesture = (endEvent: PointerEvent, allowDropPlay: boolean): void => {
        if (endEvent.pointerId !== pointerId || cleanedUp) {
          return;
        }
        currentDx = endEvent.clientX - startX;
        currentDy = endEvent.clientY - startY;
        const canDropPlay =
          allowDropPlay &&
          dragging &&
          isInsideFeltDropZone(
            endEvent.clientX,
            endEvent.clientY,
            currentDy,
            cachedFeltRect,
            isMobileViewport,
          );

        if (!dragging) {
          detachChromeAndListeners(true);
          return;
        }

        suppressTrailingClick(btn);

        if (canDropPlay) {
          // Keep current transform so pre-render rect reflects exact drop point for seamless landing
          detachChromeAndListeners(false);
          onPlayCardDrag(cardId);
          return;
        }

        const snapStartTransform = `translate3d(${currentDx.toFixed(1)}px, ${currentDy.toFixed(1)}px, 0) scale(1.06) rotate(${tiltDeg.toFixed(2)}deg)`;
        detachChromeAndListeners(true);

        if (typeof btn.animate === 'function') {
          try {
            btn.animate(
              [
                { transform: snapStartTransform },
                { transform: 'translateY(var(--fan-y)) rotate(var(--fan-angle))' },
              ],
              {
                duration: reduced ? 85 : 200,
                easing: reduced ? 'linear' : 'cubic-bezier(0.22, 1.18, 0.36, 1)',
              },
            );
          } catch {
            // Tolerate environments without WAAPI
          }
        }
      };

      const handleUp = (upEvent: PointerEvent): void => finishGesture(upEvent, true);
      const handleCancel = (cancelEvent: PointerEvent): void => finishGesture(cancelEvent, false);

      activeDragCleanup = abortDrag;
      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      window.addEventListener('pointercancel', handleCancel);
    });
  });
}
