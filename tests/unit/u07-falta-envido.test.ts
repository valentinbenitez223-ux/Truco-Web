import { describe, expect, it } from 'vitest';
import {
  calculateFaltaEnvidoPoints,
  DEFAULT_RULES_CONFIG,
  FaltaEnvidoMode,
  isInBuenas,
} from '../../src/engine/index.js';

describe('U-07: Los 3 modos de Falta Envido y regla Buenas/Malas', () => {
  const cases: ReadonlyArray<{
    targetScore: 15 | 30;
    mode: FaltaEnvidoMode;
    scores: readonly [number, number];
    expected: number;
  }> = [
    // Target 30 - estandar_malas_partido
    { targetScore: 30, mode: 'estandar_malas_partido', scores: [10, 8], expected: 30 },
    { targetScore: 30, mode: 'estandar_malas_partido', scores: [14, 14], expected: 30 },
    { targetScore: 30, mode: 'estandar_malas_partido', scores: [15, 10], expected: 15 },
    { targetScore: 30, mode: 'estandar_malas_partido', scores: [24, 18], expected: 6 },
    // Target 30 - siempre_al_puntero
    { targetScore: 30, mode: 'siempre_al_puntero', scores: [10, 8], expected: 20 },
    { targetScore: 30, mode: 'siempre_al_puntero', scores: [14, 14], expected: 16 },
    { targetScore: 30, mode: 'siempre_al_puntero', scores: [15, 10], expected: 15 },
    { targetScore: 30, mode: 'siempre_al_puntero', scores: [24, 18], expected: 6 },
    // Target 30 - dos_faltas_litoral
    { targetScore: 30, mode: 'dos_faltas_litoral', scores: [10, 8], expected: 5 },
    { targetScore: 30, mode: 'dos_faltas_litoral', scores: [14, 14], expected: 1 },
    { targetScore: 30, mode: 'dos_faltas_litoral', scores: [15, 10], expected: 15 },
    { targetScore: 30, mode: 'dos_faltas_litoral', scores: [24, 18], expected: 6 },
    // Target 15 (los 3 modos dan 15 - maxS)
    { targetScore: 15, mode: 'estandar_malas_partido', scores: [11, 7], expected: 4 },
    { targetScore: 15, mode: 'siempre_al_puntero', scores: [11, 7], expected: 4 },
    { targetScore: 15, mode: 'dos_faltas_litoral', scores: [11, 7], expected: 4 },
  ];

  it.each(cases)(
    'target=$targetScore mode=$mode scores=$scores -> $expected',
    ({ targetScore, mode, scores, expected }) => {
      const config = { ...DEFAULT_RULES_CONFIG, targetScore, faltaEnvidoMode: mode };
      expect(calculateFaltaEnvidoPoints(scores, config)).toBe(expected);
    },
  );

  it('valida isInBuenas en 15 y 30 puntos', () => {
    expect(isInBuenas(14, 30)).toBe(false);
    expect(isInBuenas(15, 30)).toBe(true);
    expect(isInBuenas(14, 15)).toBe(false);
  });
});
