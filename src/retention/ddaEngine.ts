import type { DifficultyId, PersonalityId } from '../ai/types.js';
import type { RemoteTraitsManager, TraitConfig } from '../config/remoteTraits.js';
import type { AppEventBus } from '../events/app-events.js';
import { formatDateYmd, type PlayerState, type PlayerStateStore } from './playerState.js';

export const BOT_TIER_DIFFICULTIES: readonly DifficultyId[] = [
  'muy_facil',
  'facil',
  'normal',
  'dificil',
  'experto',
  'gran_maestro',
  'leyenda',
];

export const MIN_BOT_TIER = 1;
export const MAX_BOT_TIER = 7;
export const ONBOARDING_MATCH_LIMIT = 3;
export const ONBOARDING_HEAVY_LOSS_MARGIN = 8;
export const ONBOARDING_LOSS_STREAK_TRIGGER = 2;
export const DEFAULT_ONBOARDING_TIER_CAP = 2;

const MS_PER_DAY = 86_400_000;

export type DdaMatchMode = 'pve' | 'quick' | 'pvp' | 'ranked' | 'tournament';

export type DdaAdjustmentReason =
  | 'none'
  | 'dda_disabled'
  | 'competitive_mode'
  | 'onboarding_protection'
  | 'loss_streak_rescue';

export interface DdaTierOptions {
  readonly mode?: DdaMatchMode;
  readonly lastLossMargin?: number;
  readonly onboardingTierCap?: number;
}

export interface DdaResolution {
  readonly baseTier: number;
  readonly effectiveTier: number;
  readonly adjusted: boolean;
  readonly reason: DdaAdjustmentReason;
  readonly capAggressiveness: boolean;
}

export interface ChurnRescueDecision {
  readonly suppressInterstitials: boolean;
  readonly grantFreeSecondChance: boolean;
}

export type ChurnRescueTriggerReason = 'none' | 'inactive_return' | 'loss_streak' | 'both';

export interface ChurnRescueEvaluation extends ChurnRescueDecision {
  readonly triggered: boolean;
  readonly reason: ChurnRescueTriggerReason;
  readonly inactiveDays: number;
}

export interface QuickPveAiResolution {
  readonly difficulty: DifficultyId;
  readonly personality: PersonalityId;
  readonly resolution: DdaResolution;
}

export interface RetentionCoordinatorOptions {
  readonly playerStateStore: PlayerStateStore;
  readonly traitsManager: Pick<RemoteTraitsManager, 'getTraits'>;
  readonly eventBus?: AppEventBus | null;
  readonly now?: () => number;
}

export interface RetentionCoordinator {
  start(): void;
  resolveQuickPveAi(
    selectedDifficulty: DifficultyId,
    selectedPersonality: PersonalityId,
  ): QuickPveAiResolution;
  getChurnRescueDecision(): ChurnRescueDecision;
  consumeFreeSecondChance(): Readonly<PlayerState>;
  dispose(): void;
}

function clampTier(tier: number): number {
  if (!Number.isFinite(tier)) {
    return 3;
  }
  return Math.max(MIN_BOT_TIER, Math.min(MAX_BOT_TIER, Math.round(tier)));
}

export function difficultyToTier(id: DifficultyId): number {
  const idx = BOT_TIER_DIFFICULTIES.indexOf(id);
  return idx >= 0 ? idx + 1 : 3;
}

export function tierToDifficulty(tier: number): DifficultyId {
  const clamped = clampTier(tier);
  return BOT_TIER_DIFFICULTIES[clamped - 1] ?? 'normal';
}

export function resolveEffectiveBotTierDetailed(
  selectedTier: number,
  state: PlayerState,
  traits: TraitConfig,
  options?: DdaTierOptions,
): DdaResolution {
  const baseTier = clampTier(selectedTier);

  if (!traits.enablePveDda) {
    return {
      baseTier,
      effectiveTier: baseTier,
      adjusted: false,
      reason: 'dda_disabled',
      capAggressiveness: false,
    };
  }

  const mode = options?.mode ?? 'pve';
  if (mode === 'pvp' || mode === 'ranked' || mode === 'tournament') {
    return {
      baseTier,
      effectiveTier: baseTier,
      adjusted: false,
      reason: 'competitive_mode',
      capAggressiveness: false,
    };
  }

  // Onboarding protection during first 3 PvE matches
  if (state.totalPveMatches < ONBOARDING_MATCH_LIMIT) {
    const lossMargin = options?.lastLossMargin ?? state.lastLossMargin ?? 0;
    if (
      lossMargin > ONBOARDING_HEAVY_LOSS_MARGIN ||
      state.currentLossStreak >= ONBOARDING_LOSS_STREAK_TRIGGER
    ) {
      const tierCap = clampTier(options?.onboardingTierCap ?? DEFAULT_ONBOARDING_TIER_CAP);
      const effectiveTier =
        baseTier > MIN_BOT_TIER ? Math.min(baseTier - 1, tierCap) : MIN_BOT_TIER;
      return {
        baseTier,
        effectiveTier,
        adjusted: effectiveTier !== baseTier,
        reason: 'onboarding_protection',
        capAggressiveness: true,
      };
    }
  }

  // Loss streak rescue: drop 1 tier (floor at tier 1)
  if (state.currentLossStreak >= traits.churnRescueLossStreak) {
    const effectiveTier = Math.max(MIN_BOT_TIER, baseTier - 1);
    return {
      baseTier,
      effectiveTier,
      adjusted: effectiveTier !== baseTier,
      reason: 'loss_streak_rescue',
      capAggressiveness: false,
    };
  }

  return {
    baseTier,
    effectiveTier: baseTier,
    adjusted: false,
    reason: 'none',
    capAggressiveness: false,
  };
}

export function resolveEffectiveBotTier(
  selectedTier: number,
  state: PlayerState,
  traits: TraitConfig,
  options?: DdaTierOptions,
): number {
  return resolveEffectiveBotTierDetailed(selectedTier, state, traits, options).effectiveTier;
}

export function softenPersonalityForOnboarding(
  personality: PersonalityId,
  capAggressiveness: boolean,
): PersonalityId {
  if (capAggressiveness && (personality === 'agresivo' || personality === 'bluffer')) {
    return 'equilibrado';
  }
  return personality;
}

export function evaluateChurnRescueDetailed(
  state: PlayerState,
  traits: TraitConfig,
  nowMs = Date.now(),
): ChurnRescueEvaluation {
  const safeNow = Number.isFinite(nowMs) && nowMs > 0 ? nowMs : 0;
  const elapsedMs = state.lastActiveAt > 0 ? Math.max(0, safeNow - state.lastActiveAt) : 0;
  const inactiveDays = state.lastActiveAt > 0 ? Math.floor(elapsedMs / MS_PER_DAY) : 0;

  const isInactiveReturn =
    state.lastActiveAt > 0 && elapsedMs >= traits.churnRescueInactiveDays * MS_PER_DAY;
  const isCriticalLossStreak = state.currentLossStreak >= traits.churnRescueLossStreak;

  const suppressInterstitials = isInactiveReturn || isCriticalLossStreak;
  const today = formatDateYmd(safeNow);
  const grantFreeSecondChance =
    suppressInterstitials &&
    traits.tournamentSecondChanceEnabled &&
    state.lastFreeRescueDate !== today;

  let reason: ChurnRescueTriggerReason = 'none';
  if (isInactiveReturn && isCriticalLossStreak) {
    reason = 'both';
  } else if (isInactiveReturn) {
    reason = 'inactive_return';
  } else if (isCriticalLossStreak) {
    reason = 'loss_streak';
  }

  return {
    suppressInterstitials,
    grantFreeSecondChance,
    triggered: suppressInterstitials || grantFreeSecondChance,
    reason,
    inactiveDays,
  };
}

export function evaluateChurnRescue(
  state: PlayerState,
  traits: TraitConfig,
  nowMs = Date.now(),
): ChurnRescueDecision {
  const detailed = evaluateChurnRescueDetailed(state, traits, nowMs);
  return {
    suppressInterstitials: detailed.suppressInterstitials,
    grantFreeSecondChance: detailed.grantFreeSecondChance,
  };
}

export function createRetentionCoordinator(
  options: RetentionCoordinatorOptions,
): RetentionCoordinator {
  const { playerStateStore, traitsManager, eventBus = null } = options;
  const now = options.now ?? (() => Date.now());

  let started = false;
  let unsubscribers: Array<() => void> = [];

  function emitChurnRescueIfTriggered(evaluation: ChurnRescueEvaluation, lossStreak: number): void {
    if (!eventBus || !evaluation.triggered || evaluation.reason === 'none') {
      return;
    }
    eventBus.emit('churn:rescue_triggered', {
      suppressInterstitials: evaluation.suppressInterstitials,
      grantFreeSecondChance: evaluation.grantFreeSecondChance,
      reason: evaluation.reason,
      currentLossStreak: lossStreak,
      inactiveDays: evaluation.inactiveDays,
    });
  }

  function start(): void {
    if (started) {
      return;
    }
    started = true;

    const currentNow = now();
    const preTouchState = playerStateStore.getState();
    const traits = traitsManager.getTraits();
    const startupRescue = evaluateChurnRescueDetailed(preTouchState, traits, currentNow);
    emitChurnRescueIfTriggered(startupRescue, preTouchState.currentLossStreak);

    playerStateStore.touchActivity(currentNow);
    void playerStateStore.syncWithSession();

    if (eventBus) {
      unsubscribers.push(
        eventBus.on('match:end', (payload) => {
          if (payload.mode !== 'pve') {
            return;
          }
          const isLoss = payload.result === 'loss';
          const updated = playerStateStore.recordPveMatch({
            result: isLoss ? 'L' : 'W',
            lossMargin: isLoss ? Math.max(0, -payload.scoreMargin) : 0,
            nowMs: now(),
          });
          if (isLoss) {
            const evalAfterLoss = evaluateChurnRescueDetailed(
              updated,
              traitsManager.getTraits(),
              now(),
            );
            if (evalAfterLoss.reason === 'loss_streak' || evalAfterLoss.reason === 'both') {
              emitChurnRescueIfTriggered(evalAfterLoss, updated.currentLossStreak);
            }
          }
        }),
      );
    }
  }

  function resolveQuickPveAi(
    selectedDifficulty: DifficultyId,
    selectedPersonality: PersonalityId,
  ): QuickPveAiResolution {
    const baseTier = difficultyToTier(selectedDifficulty);
    const resolution = resolveEffectiveBotTierDetailed(
      baseTier,
      playerStateStore.getState(),
      traitsManager.getTraits(),
      { mode: 'quick' },
    );
    const effectiveDifficulty = tierToDifficulty(resolution.effectiveTier);
    const effectivePersonality = softenPersonalityForOnboarding(
      selectedPersonality,
      resolution.capAggressiveness,
    );

    if (resolution.adjusted || effectivePersonality !== selectedPersonality) {
      eventBus?.emit('dda:adjustment', {
        baseTier: resolution.baseTier,
        effectiveTier: resolution.effectiveTier,
        reason: resolution.reason,
      });
    }

    return {
      difficulty: effectiveDifficulty,
      personality: effectivePersonality,
      resolution,
    };
  }

  function getChurnRescueDecision(): ChurnRescueDecision {
    return evaluateChurnRescue(playerStateStore.getState(), traitsManager.getTraits(), now());
  }

  function consumeFreeSecondChance(): Readonly<PlayerState> {
    return playerStateStore.markFreeRescueUsed(now());
  }

  function dispose(): void {
    for (const unsub of unsubscribers) {
      unsub();
    }
    unsubscribers = [];
    started = false;
  }

  return {
    start,
    resolveQuickPveAi,
    getChurnRescueDecision,
    consumeFreeSecondChance,
    dispose,
  };
}
