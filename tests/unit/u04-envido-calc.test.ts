import { describe, expect, it } from 'vitest';
import { calculateEnvidoPoints } from '../../src/engine/index.js';
import { c } from './helpers.js';

describe('U-04: Cálculo exacto de Envido', () => {
  it('calcula los 6 casos de referencia y casos adicionales', () => {
    expect(calculateEnvidoPoints([c(7, 'espada'), c(6, 'espada'), c(4, 'basto')])).toBe(33);
    expect(calculateEnvidoPoints([c(7, 'oro'), c(6, 'oro'), c(5, 'oro')])).toBe(33);
    expect(calculateEnvidoPoints([c(7, 'copa'), c(11, 'copa'), c(3, 'espada')])).toBe(27);
    expect(calculateEnvidoPoints([c(12, 'basto'), c(10, 'basto'), c(7, 'oro')])).toBe(20);
    expect(calculateEnvidoPoints([c(7, 'espada'), c(5, 'basto'), c(12, 'copa')])).toBe(7);
    expect(calculateEnvidoPoints([c(12, 'espada'), c(11, 'basto'), c(10, 'oro')])).toBe(0);
    // 3 cartas del mismo palo con 2 figuras: 20 + 5 + 0 = 25
    expect(calculateEnvidoPoints([c(12, 'copa'), c(10, 'copa'), c(5, 'copa')])).toBe(25);
  });
});
