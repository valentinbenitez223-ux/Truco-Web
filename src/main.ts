import './ui/styles/tokens.css';
import './ui/styles/layout.css';
import './ui/styles/components.css';

import { isDifficultyId, isPersonalityId } from './ai/public-meta.js';
import { BotSpeed, DifficultyId, PersonalityId } from './ai/types.js';
import { SoundEngine } from './audio/sound-engine.js';
import { createInitialLeagueState } from './competition/index.js';
import { createPwaController } from './pwa/register-sw.js';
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
import { GameController, UrlSetupOverrides } from './ui/game-controller.js';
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

  new GameController(appRoot, {
    storage,
    sound,
    pwa,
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
