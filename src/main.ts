import './ui/styles/tokens.css';
import './ui/styles/layout.css';
import './ui/styles/components.css';

import {
  AD_PLACEMENT_INTERSTITIAL_MATCH_OVER,
  AD_PLACEMENT_REWARDED_COSMETIC,
  AD_PLACEMENT_REWARDED_SECOND_CHANCE,
  createAdOrchestrator,
  createCosmeticPreviewStore,
  createDefaultAdProvider,
} from './ads/index.js';
import { isDifficultyId, isPersonalityId } from './ai/public-meta.js';
import { BotSpeed, DifficultyId, PersonalityId } from './ai/types.js';
import { SoundEngine } from './audio/sound-engine.js';
import { createInitialLeagueState } from './competition/index.js';
import { createBanditClient } from './config/banditClient.js';
import { getRemoteTraitsManager } from './config/remoteTraits.js';
import { createAppEventBus } from './events/app-events.js';
import { createPwaController } from './pwa/register-sw.js';
import { createRetentionCoordinator } from './retention/ddaEngine.js';
import { createPlayerStateStore } from './retention/playerState.js';
import {
  createEmptyStats,
  createIndexedDbStorageAdapter,
  DEFAULT_PREFERENCES,
  loadActiveMatchSnapshot,
  loadActiveTournament,
  loadMatchHistory,
  loadOrCreateLeagueState,
  loadPreferences,
  loadStats,
  requestPersistentStorage,
} from './storage/index.js';
import { createTelemetryTracker } from './telemetry/tracker.js';
import { GameAdBridge, GameController, UrlSetupOverrides } from './ui/game-controller.js';
import {
  parseLigaQueryParam,
  parseSalaQueryParam,
  parseTorneoQueryParam,
} from './ui/online-url.js';

function parseSeedParam(raw: string | null): number | null {
  if (!raw || !/^-?\d+$/.test(raw.trim())) {
    return null;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return parsed >>> 0;
}

function parseSpeedParam(raw: string | null): BotSpeed | null {
  if (raw === 'fast' || raw === 'normal') {
    return raw;
  }
  return null;
}

function parseDifficultyParam(raw: string | null): DifficultyId | null {
  return isDifficultyId(raw) ? raw : null;
}

function parsePersonalityParam(raw: string | null): PersonalityId | null {
  return isPersonalityId(raw) ? raw : null;
}

async function bootstrap(appRoot: HTMLElement): Promise<void> {
  requestPersistentStorage();
  const pwa = createPwaController();
  const eventBus = createAppEventBus();

  // Non-blocking stale-while-revalidate remote traits refresh
  const traitsManager = getRemoteTraitsManager();
  traitsManager.refreshInBackground();

  // Start lightweight offline-resilient telemetry tracker subscribed to eventBus
  const telemetry = createTelemetryTracker({ eventBus });
  telemetry.start();

  // Server-side Thompson Sampling bandit (1500ms timeout, instant fallback to remoteTraits)
  const banditClient = createBanditClient({
    sessionId: telemetry.sessionId,
    traitsManager,
    eventBus,
    isOnline: () => !pwa.getState().isOffline,
  });
  void banditClient.start();

  // Initialize PvE-only DDA & churn rescue coordinator subscribed to eventBus
  const playerStateStore = createPlayerStateStore();
  const retention = createRetentionCoordinator({
    playerStateStore,
    traitsManager: { getTraits: () => banditClient.getEffectiveTraits() },
    eventBus,
  });
  retention.start();

  // Restore any active 1-hour local cosmetic preview theme (never online currency/state)
  const cosmeticStore = createCosmeticPreviewStore();
  cosmeticStore.applyToDocument();

  const params = new URLSearchParams(window.location.search);
  const urlOverrides: UrlSetupOverrides = {
    initialSeed: parseSeedParam(params.get('seed')),
    initialSpeed: parseSpeedParam(params.get('speed')),
    initialDifficulty: parseDifficultyParam(params.get('difficulty')),
    initialPersonality: parsePersonalityParam(params.get('personality')),
    initialSalaCode: parseSalaQueryParam(window.location.search),
    initialTorneoCode: parseTorneoQueryParam(window.location.search),
    initialLigaCode: parseLigaQueryParam(window.location.search),
  };

  const storage = createIndexedDbStorageAdapter();
  const leagueInitSeed =
    urlOverrides.initialSeed ?? ((Math.floor(Math.random() * 0xffffffff) >>> 0) || 1);

  const [
    initialPreferences,
    initialStats,
    initialHistory,
    initialActiveMatch,
    initialLeague,
    initialTournament,
  ] = await Promise.all([
    loadPreferences(storage).catch(() => DEFAULT_PREFERENCES),
    loadStats(storage).catch(() => createEmptyStats()),
    loadMatchHistory(storage).catch(() => []),
    loadActiveMatchSnapshot(storage).catch(() => null),
    loadOrCreateLeagueState(storage, leagueInitSeed).catch(() =>
      createInitialLeagueState(leagueInitSeed, Date.now()),
    ),
    loadActiveTournament(storage).catch(() => null),
  ]);

  const sound = new SoundEngine({
    enabled: initialPreferences.soundEnabled,
    volume: initialPreferences.soundVolume,
  });

  let controllerRef: GameController | null = null;
  const adProvider = createDefaultAdProvider({
    audio: sound,
    isOnline: () => !pwa.getState().isOffline,
  });
  const adOrchestrator = createAdOrchestrator({
    provider: adProvider,
    getUiState: () => controllerRef?.getAdUiState() ?? { isHandActive: false, moment: 'lobby' },
    getTraits: () => banditClient.getEffectiveTraits(),
    getChurnRescue: () => retention.getChurnRescueDecision(),
    eventBus,
    isOnline: () => !pwa.getState().isOffline,
  });
  void adOrchestrator.init();

  const adBridge: GameAdBridge = {
    onMatchOverTransition: (isQuickPve) => {
      if (!isQuickPve) {
        return;
      }
      adOrchestrator.recordCompletedMatch();
      void adOrchestrator.tryShowInterstitial(AD_PLACEMENT_INTERSTITIAL_MATCH_OVER);
    },
    getTournamentSecondChanceOffer: (tournament) => {
      if (
        !banditClient.getEffectiveTrait('tournamentSecondChanceEnabled') ||
        tournament.status !== 'eliminated_pending' ||
        tournament.humanEliminatedRound !== 0 ||
        tournament.secondChanceUsed === true
      ) {
        return null;
      }
      const isFreeRescue = retention.getChurnRescueDecision().grantFreeSecondChance;
      const available = isFreeRescue || adOrchestrator.canOfferRewarded();
      return available ? { available, isFreeRescue } : null;
    },
    requestTournamentSecondChance: async () => {
      if (retention.getChurnRescueDecision().grantFreeSecondChance) {
        retention.consumeFreeSecondChance();
        return true;
      }
      const res = await adOrchestrator.requestRewarded(
        AD_PLACEMENT_REWARDED_SECOND_CHANCE,
        'local_pve_second_chance',
      );
      return res.rewarded;
    },
    getCosmeticOffer: () => {
      const active = cosmeticStore.getActive();
      const nextTheme = cosmeticStore.getNextOfferTheme();
      const available = adOrchestrator.canOfferRewarded();
      if (!active && !available) {
        return null;
      }
      return {
        available,
        offerLabel: nextTheme.offerLabel,
        activeLabel: active?.label ?? null,
        remainingMinutes: active?.remainingMinutes ?? 0,
      };
    },
    requestCosmeticUnlock: async () => {
      const nextTheme = cosmeticStore.getNextOfferTheme();
      const res = await adOrchestrator.requestRewarded(
        AD_PLACEMENT_REWARDED_COSMETIC,
        'local_cosmetic_preview_1h',
      );
      if (!res.rewarded) {
        return false;
      }
      cosmeticStore.grantTemporaryUnlock(nextTheme.id);
      cosmeticStore.applyToDocument();
      return true;
    },
    onOfferShown: (placement, format) => {
      adOrchestrator.notifyOfferShown(placement, format);
    },
  };

  controllerRef = new GameController(appRoot, {
    storage,
    sound,
    pwa,
    eventBus,
    adBridge,
    resolveQuickPveMatchAi: (difficulty, personality) =>
      retention.resolveQuickPveAi(difficulty, personality),
    initialPreferences,
    initialStats,
    initialHistory,
    initialActiveMatch,
    initialLeague,
    initialTournament,
    urlOverrides,
  });
}

const appRoot = document.getElementById('app');
if (appRoot) {
  void bootstrap(appRoot);
}
