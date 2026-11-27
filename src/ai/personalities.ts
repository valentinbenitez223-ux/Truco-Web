import { createMulberry32 } from '../engine/index.js';
import { PersonalityId, PersonalityProfile } from './types.js';

export const DEFAULT_PERSONALITY: PersonalityId = 'equilibrado';

export const PERSONALITY_ORDER: readonly PersonalityId[] = [
  'equilibrado',
  'conservador',
  'agresivo',
  'estratega',
  'bluffer',
  'impredecible',
];

export const PERSONALITY_SPECS: Readonly<Record<PersonalityId, PersonalityProfile>> = {
  equilibrado: {
    id: 'equilibrado',
    name: 'Equilibrado',
    description: 'Estilo balanceado y sólido: alterna valor y faroles calibrados según la situación.',
    aggression: 1.0,
    bluffRate: 1.0,
    callThresholdShift: 0.0,
    riskTolerance: 1.0,
    slowPlayBias: 0.45,
    adaptationWeight: 1.0,
  },
  conservador: {
    id: 'conservador',
    name: 'Conservador',
    description: 'Cuida los tantos: casi no farolea, exige manos firmes y evita riesgos innecesarios.',
    aggression: 0.75,
    bluffRate: 0.35,
    callThresholdShift: 0.08,
    riskTolerance: 0.65,
    slowPlayBias: 0.2,
    adaptationWeight: 0.7,
  },
  agresivo: {
    id: 'agresivo',
    name: 'Agresivo',
    description: 'Presiona constantemente con cantos de Truco y Envido y paga paradas ajustadas.',
    aggression: 1.35,
    bluffRate: 1.25,
    callThresholdShift: -0.06,
    riskTolerance: 1.3,
    slowPlayBias: 0.15,
    adaptationWeight: 0.75,
  },
  estratega: {
    id: 'estratega',
    name: 'Estratega',
    description: 'Paciente y calculador: oculta bravas con slow-play y se adapta rápido al rival.',
    aggression: 1.0,
    bluffRate: 0.9,
    callThresholdShift: 0.02,
    riskTolerance: 0.95,
    slowPlayBias: 0.85,
    adaptationWeight: 1.25,
  },
  bluffer: {
    id: 'bluffer',
    name: 'Bluffer',
    description: 'Alta frecuencia de mentiras creíbles y presión en momentos de máxima duda rival.',
    aggression: 1.2,
    bluffRate: 1.75,
    callThresholdShift: -0.03,
    riskTolerance: 1.2,
    slowPlayBias: 0.6,
    adaptationWeight: 1.0,
  },
  impredecible: {
    id: 'impredecible',
    name: 'Impredecible',
    description: 'Cambia de ritmo cada 3 a 5 manos combinando pasajes cautos con ráfagas agresivas.',
    aggression: 1.05,
    bluffRate: 1.15,
    callThresholdShift: 0.0,
    riskTolerance: 1.15,
    slowPlayBias: 0.5,
    adaptationWeight: 0.6,
  },
};

export function getPersonalitySpec(id: PersonalityId): PersonalityProfile {
  return PERSONALITY_SPECS[id];
}

export function isPersonalityId(value: string | null): value is PersonalityId {
  return value !== null && Object.prototype.hasOwnProperty.call(PERSONALITY_SPECS, value);
}

/**
 * Resolves the effective personality profile for a given hand.
 * For 'impredecible', deterministically re-samples controlled biases every 3-5 hands
 * from (handNumber, regimeSeed) without touching any private state.
 */
export function resolveEffectivePersonality(
  personalityId: PersonalityId,
  handNumber: number,
  regimeSeed: number,
): PersonalityProfile {
  const base = PERSONALITY_SPECS[personalityId];
  if (personalityId !== 'impredecible') {
    return base;
  }

  // Deterministic 3-5 hand regime blocks derived strictly from handNumber and public match/context seed.
  let blockCursor = 1;
  let blockIndex = 0;
  const rngInit = createMulberry32((regimeSeed ^ 0x517cc1b7) >>> 0);
  let blockLen = 3 + Math.floor(rngInit() * 3); // 3..5

  while (handNumber >= blockCursor + blockLen && blockIndex < 200) {
    blockCursor += blockLen;
    blockIndex += 1;
    blockLen = 3 + Math.floor(rngInit() * 3);
  }

  const blockRng = createMulberry32(((regimeSeed >>> 0) ^ Math.imul(blockIndex + 1, 0x9e3779b9)) >>> 0);
  const aggDelta = (blockRng() * 2 - 1) * 0.3;
  const bluffDelta = (blockRng() * 2 - 1) * 0.5;
  const shiftDelta = (blockRng() * 2 - 1) * 0.07;

  return {
    ...base,
    aggression: Math.max(0.65, Math.min(1.5, base.aggression + aggDelta)),
    bluffRate: Math.max(0.4, Math.min(1.85, base.bluffRate + bluffDelta)),
    callThresholdShift: Math.max(-0.08, Math.min(0.08, base.callThresholdShift + shiftDelta)),
  };
}
