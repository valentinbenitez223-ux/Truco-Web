export type AppMatchMode = 'pve' | 'pvp' | 'tournament';

export interface AppMatchStartEvent {
  readonly mode: AppMatchMode;
  readonly botTier: string | null;
  readonly matchId: string | null;
  readonly playerCount: 2 | 4 | 6;
  readonly targetScore: 15 | 30;
  readonly withFlor: boolean;
}

export interface AppMatchEndEvent {
  readonly mode: AppMatchMode;
  readonly botTier: string | null;
  readonly matchId: string | null;
  readonly result: 'win' | 'loss';
  readonly playerScore: number;
  readonly opponentScore: number;
  readonly scoreMargin: number;
  readonly durationSec: number;
  readonly currentStreak: number;
}

export interface AppRematchClickEvent {
  readonly mode: AppMatchMode;
  readonly source: 'match_over' | 'next_ranked';
}

export interface AppDdaAdjustmentEvent {
  readonly baseTier: number;
  readonly effectiveTier: number;
  readonly reason: string;
}

export interface AppChurnRescueEvent {
  readonly suppressInterstitials: boolean;
  readonly grantFreeSecondChance: boolean;
  readonly reason: 'inactive_return' | 'loss_streak' | 'both';
  readonly currentLossStreak: number;
  readonly inactiveDays: number;
}

export type AppAdFormat = 'interstitial' | 'rewarded';

export interface AppAdOfferEvent {
  readonly placement: string;
  readonly format: AppAdFormat;
}

export interface AppAdStartedEvent {
  readonly placement: string;
  readonly format: AppAdFormat;
  readonly provider: string;
}

export interface AppAdCompletedEvent {
  readonly placement: string;
  readonly format: AppAdFormat;
  readonly provider: string;
  readonly ecpmEstimate?: number;
}

export interface AppAdDismissedEvent {
  readonly placement: string;
  readonly format: AppAdFormat;
  readonly provider: string;
}

export interface AppAdFailedEvent {
  readonly placement: string;
  readonly format: AppAdFormat;
  readonly provider: string;
  readonly reason: string;
}

export interface AppEventMap {
  readonly 'match:start': AppMatchStartEvent;
  readonly 'match:end': AppMatchEndEvent;
  readonly 'rematch:click': AppRematchClickEvent;
  readonly 'dda:adjustment': AppDdaAdjustmentEvent;
  readonly 'churn:rescue_triggered': AppChurnRescueEvent;
  readonly 'ad:offer_shown': AppAdOfferEvent;
  readonly 'ad:started': AppAdStartedEvent;
  readonly 'ad:completed': AppAdCompletedEvent;
  readonly 'ad:dismissed': AppAdDismissedEvent;
  readonly 'ad:failed': AppAdFailedEvent;
}

export type AppEventName = keyof AppEventMap;

export type AppEventListener<K extends AppEventName> = (payload: AppEventMap[K]) => void;

export interface AppEventBus {
  emit<K extends AppEventName>(event: K, payload: AppEventMap[K]): void;
  on<K extends AppEventName>(event: K, listener: AppEventListener<K>): () => void;
  clear(): void;
}

export function createAppEventBus(): AppEventBus {
  const listeners = new Map<AppEventName, Set<(payload: unknown) => void>>();

  return {
    emit<K extends AppEventName>(event: K, payload: AppEventMap[K]): void {
      const bucket = listeners.get(event);
      if (!bucket || bucket.size === 0) {
        return;
      }
      for (const listener of Array.from(bucket)) {
        try {
          listener(payload);
        } catch {
          // Listeners must never interrupt gameplay flow
        }
      }
    },

    on<K extends AppEventName>(event: K, listener: AppEventListener<K>): () => void {
      let bucket = listeners.get(event);
      if (!bucket) {
        bucket = new Set();
        listeners.set(event, bucket);
      }
      const wrapped = listener as (payload: unknown) => void;
      bucket.add(wrapped);

      let active = true;
      return () => {
        if (!active) {
          return;
        }
        active = false;
        bucket?.delete(wrapped);
      };
    },

    clear(): void {
      listeners.clear();
    },
  };
}
