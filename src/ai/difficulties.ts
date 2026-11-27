import { DifficultyId, DifficultySpec } from './types.js';

export const DEFAULT_DIFFICULTY: DifficultyId = 'normal';

export const DIFFICULTY_ORDER: readonly DifficultyId[] = [
  'muy_facil',
  'facil',
  'normal',
  'dificil',
  'experto',
];

export const DIFFICULTY_SPECS: Readonly<Record<DifficultyId, DifficultySpec>> = {
  muy_facil: {
    id: 'muy_facil',
    level: 1,
    name: 'Novato',
    shortLabel: 'Novato',
    description: 'Juego simple e impulsivo: sobrevalora figuras, paga tantos chicos y no cuida la Mano.',
    budgetMs: 5,
    nominalSims: 0,
    minSims: 0,
    maxSims: 0,
    baseBluffRate: 0.015,
    temperature: 0.25,
    usesIsmcts: false,
    usesBeliefTracker: false,
    usesOpponentModel: false,
  },
  facil: {
    id: 'facil',
    level: 2,
    name: 'Aficionado',
    shortLabel: 'Aficionado',
    description: 'Conoce la jerarquía y bravas recientes, pero ignora Mano/Pie y se achica ante Retruco.',
    budgetMs: 10,
    nominalSims: 0,
    minSims: 0,
    maxSims: 0,
    baseBluffRate: 0.065,
    temperature: 0.14,
    usesIsmcts: false,
    usesBeliefTracker: false,
    usesOpponentModel: false,
  },
  normal: {
    id: 'normal',
    level: 3,
    name: 'Parroquiano',
    shortLabel: 'Parroquiano',
    description: 'Evalúa Mano vs Pie, recuerda cartas jugadas y optimiza el orden de bazas sin quemar bravas.',
    budgetMs: 20,
    nominalSims: 0,
    minSims: 0,
    maxSims: 0,
    baseBluffRate: 0.125,
    temperature: 0.06,
    usesIsmcts: false,
    usesBeliefTracker: false,
    usesOpponentModel: false,
  },
  dificil: {
    id: 'dificil',
    level: 4,
    name: 'Baqueano',
    shortLabel: 'Baqueano',
    description: 'Inferencia bayesiana de manos posibles, búsqueda ISMCTS (300 sims) y lectura de malas/buenas.',
    budgetMs: 75,
    nominalSims: 275,
    minSims: 250,
    maxSims: 360,
    baseBluffRate: 0.18,
    temperature: 0.08,
    usesIsmcts: true,
    usesBeliefTracker: true,
    usesOpponentModel: false,
  },
  experto: {
    id: 'experto',
    level: 5,
    name: 'Maestro',
    shortLabel: 'Maestro',
    description: 'ISMCTS profundo (900 sims), expectimax de Envido, cierre exacto en 3.ª y adaptación al rival.',
    budgetMs: 135,
    nominalSims: 900,
    minSims: 600,
    maxSims: 1200,
    baseBluffRate: 0.22,
    temperature: 0.02,
    usesIsmcts: true,
    usesBeliefTracker: true,
    usesOpponentModel: true,
  },
};

export function getDifficultySpec(id: DifficultyId): DifficultySpec {
  return DIFFICULTY_SPECS[id];
}

export function isDifficultyId(value: string | null): value is DifficultyId {
  return value !== null && Object.prototype.hasOwnProperty.call(DIFFICULTY_SPECS, value);
}
