import './ui/styles/tokens.css';
import './ui/styles/layout.css';
import './ui/styles/components.css';

import { BotSpeed } from './ai/stub-bot.js';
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

const appRoot = document.getElementById('app');
if (appRoot) {
  const params = new URLSearchParams(window.location.search);
  const initialSeed = parseSeedParam(params.get('seed'));
  const initialSpeed = parseSpeedParam(params.get('speed'));
  new GameController(appRoot, { initialSeed, initialSpeed });
}
