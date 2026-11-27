import { describe, expect, it } from 'vitest';
import { createMulberry32, dealHands } from '../../src/engine/index.js';

describe('U-02: 500 repartos deterministas con Mulberry32(42)', () => {
  it('reparte 500 manos válidas sin cartas repetidas ni 8/9 y con reproducibilidad bit a bit', () => {
    let rngA = 42;
    let rngB = 42;
    const streamA = createMulberry32(42);
    const streamB = createMulberry32(42);

    for (let i = 0; i < 500; i += 1) {
      expect(streamA()).toBe(streamB());

      const dealA = dealHands(2, rngA);
      const dealB = dealHands(2, rngB);

      expect(dealA).toEqual(dealB);
      rngA = dealA.nextRngState;
      rngB = dealB.nextRngState;

      const allSix = [...dealA.hands[0]!, ...dealA.hands[1]!];
      expect(allSix).toHaveLength(6);

      const uniqueIds = new Set(allSix.map((card) => card.id));
      expect(uniqueIds.size).toBe(6);

      for (const card of allSix) {
        expect(['espada', 'basto', 'oro', 'copa']).toContain(card.suit);
        expect([1, 2, 3, 4, 5, 6, 7, 10, 11, 12]).toContain(card.rank);
      }
    }
  });

  it('soporta repartos para 4 y 6 jugadores y rechaza pedidos sin cartas suficientes', () => {
    const deal4 = dealHands(4, 42);
    expect(deal4.hands).toHaveLength(4);
    expect(new Set(deal4.hands.flat().map((c) => c.id)).size).toBe(12);

    const deal6 = dealHands(6, 42);
    expect(deal6.hands).toHaveLength(6);
    expect(new Set(deal6.hands.flat().map((c) => c.id)).size).toBe(18);

    expect(() => dealHands(14, 42)).toThrow();
  });
});
