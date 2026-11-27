import './ui/styles/tokens.css';
import './ui/styles/layout.css';
import './ui/styles/components.css';

import {
  DEFAULT_DIFFICULTY,
  DEFAULT_PERSONALITY,
  isDifficultyId,
  isPersonalityId,
} from './ai/index.js';
import { BotSpeed, DifficultyId, PersonalityId } from './ai/types.js';
import { GameController } from './ui/game-controller.js';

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

function parseSpeedParam(raw: string | null): BotSpeed {
  return raw === 'fast' ? 'fast' : 'normal';
}

function parseDifficultyParam(raw: string | null): DifficultyId {
  return isDifficultyId(raw) ? raw : DEFAULT_DIFFICULTY;
}

function parsePersonalityParam(raw: string | null): PersonalityId {
  return isPersonalityId(raw) ? raw : DEFAULT_PERSONALITY;
}

const appRoot = document.getElementById('app');
if (appRoot) {
  const params = new URLSearchParams(window.location.search);
  const initialSeed = parseSeedParam(params.get('seed'));
  const initialSpeed = parseSpeedParam(params.get('speed'));
  const initialDifficulty = parseDifficultyParam(params.get('difficulty'));
  const initialPersonality = parsePersonalityParam(params.get('personality'));
  new GameController(appRoot, {
    initialSeed,
    initialSpeed,
    initialDifficulty,
    initialPersonality,
  });
}
