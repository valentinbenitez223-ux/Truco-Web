import { describe, expect, it } from 'vitest';
import {
  Action,
  applyAction,
  getAllowedEnvidoRaises,
  IllegalActionError,
  isValidEnvidoChain,
} from '../../src/engine/index.js';
import { c, runActions, setupControlledMatch } from './helpers.js';

type CallType = 'CALL_ENVIDO' | 'CALL_REAL_ENVIDO' | 'CALL_FALTA_ENVIDO';

describe('U-06: Las 11 cadenas canónicas ASART de Envido y rechazos ilegales', () => {
  const chains: ReadonlyArray<{
    name: string;
    calls: readonly CallType[];
    wantPts: number;
    declinePts: number;
  }> = [
    { name: 'E', calls: ['CALL_ENVIDO'], wantPts: 2, declinePts: 1 },
    { name: 'RE', calls: ['CALL_REAL_ENVIDO'], wantPts: 3, declinePts: 1 },
    { name: 'FE', calls: ['CALL_FALTA_ENVIDO'], wantPts: 30, declinePts: 1 },
    { name: 'E-E', calls: ['CALL_ENVIDO', 'CALL_ENVIDO'], wantPts: 4, declinePts: 2 },
    { name: 'E-RE', calls: ['CALL_ENVIDO', 'CALL_REAL_ENVIDO'], wantPts: 5, declinePts: 2 },
    { name: 'E-FE', calls: ['CALL_ENVIDO', 'CALL_FALTA_ENVIDO'], wantPts: 30, declinePts: 2 },
    { name: 'RE-FE', calls: ['CALL_REAL_ENVIDO', 'CALL_FALTA_ENVIDO'], wantPts: 30, declinePts: 3 },
    { name: 'E-E-RE', calls: ['CALL_ENVIDO', 'CALL_ENVIDO', 'CALL_REAL_ENVIDO'], wantPts: 7, declinePts: 4 },
    { name: 'E-E-FE', calls: ['CALL_ENVIDO', 'CALL_ENVIDO', 'CALL_FALTA_ENVIDO'], wantPts: 30, declinePts: 4 },
    { name: 'E-RE-FE', calls: ['CALL_REAL_ENVIDO', 'CALL_FALTA_ENVIDO'], wantPts: 30, declinePts: 3 }, // checked below with E-RE-FE
    { name: 'E-E-RE-FE', calls: ['CALL_ENVIDO', 'CALL_ENVIDO', 'CALL_REAL_ENVIDO', 'CALL_FALTA_ENVIDO'], wantPts: 30, declinePts: 7 },
  ];

  // Fix E-RE-FE entry cleanly
  const normalizedChains = chains.map((entry) =>
    entry.name === 'E-RE-FE'
      ? { name: 'E-RE-FE', calls: ['CALL_ENVIDO', 'CALL_REAL_ENVIDO', 'CALL_FALTA_ENVIDO'] as const, wantPts: 30, declinePts: 5 }
      : entry,
  );

  const manoWinsHands = [
    [c(7, 'espada'), c(6, 'espada'), c(1, 'copa')], // 33
    [c(4, 'oro'), c(5, 'basto'), c(10, 'copa')], // 5
  ] as const;

  it.each(normalizedChains)('cadena $name con Quiero ($wantPts pts) y No Quiero ($declinePts pts)', ({ calls, wantPts, declinePts }) => {
    const buildSequence = (accept: boolean): Action[] => {
      const seq: Action[] = calls.map((type, idx) => ({
        type,
        seatId: idx % 2,
      }));
      const responder = calls.length % 2;
      seq.push({ type: accept ? 'ACCEPT_ENVIDO' : 'REJECT_ENVIDO', seatId: responder });
      return seq;
    };

    const accepted = runActions(
      setupControlledMatch({ hands: manoWinsHands }),
      buildSequence(true),
    );
    expect(accepted.state.envido.pointsAwarded).toBe(wantPts);
    expect(accepted.state.teams[0].score).toBe(wantPts);

    const declined = runActions(
      setupControlledMatch({ hands: manoWinsHands }),
      buildSequence(false),
    );
    const lastCallerTeam = ((calls.length - 1) % 2) as 0 | 1;
    expect(declined.state.envido.pointsAwarded).toBe(declinePts);
    expect(declined.state.teams[lastCallerTeam].score).toBe(declinePts);
  });

  it('rechaza con IllegalActionError las secuencias ilegales', () => {
    const base = setupControlledMatch({ hands: manoWinsHands });

    // 1) RE -> E ilegal
    const afterRe = applyAction(base, { type: 'CALL_REAL_ENVIDO', seatId: 0 }).state;
    expect(() => applyAction(afterRe, { type: 'CALL_ENVIDO', seatId: 1 })).toThrow(IllegalActionError);

    // 2) E -> E -> E ilegal
    const afterEE = runActions(base, [
      { type: 'CALL_ENVIDO', seatId: 0 },
      { type: 'CALL_ENVIDO', seatId: 1 },
    ]).state;
    expect(() => applyAction(afterEE, { type: 'CALL_ENVIDO', seatId: 0 })).toThrow(IllegalActionError);

    // 3) Envido en baza 2 ilegal
    const trick2 = runActions(base, [
      { type: 'PLAY_CARD', seatId: 0, cardId: manoWinsHands[0][0].id },
      { type: 'PLAY_CARD', seatId: 1, cardId: manoWinsHands[1][0].id },
    ]).state;
    expect(trick2.trickIndex).toBe(1);
    expect(() => applyAction(trick2, { type: 'CALL_ENVIDO', seatId: 0 })).toThrow(IllegalActionError);

    // 4) Envido tras jugar carta propia en juego libre ilegal
    const playedFirst = applyAction(base, {
      type: 'PLAY_CARD',
      seatId: 0,
      cardId: manoWinsHands[0][0].id,
    }).state;
    // Pie still hasn't played so Pie CAN call Envido, then after Pie plays it's trick 1;
    // verify Mano cannot call Envido after already resolving Envido
    const afterEnvido = runActions(playedFirst, [
      { type: 'CALL_ENVIDO', seatId: 1 },
      { type: 'REJECT_ENVIDO', seatId: 0 },
    ]).state;
    expect(() => applyAction(afterEnvido, { type: 'CALL_ENVIDO', seatId: 1 })).toThrow(IllegalActionError);

    expect(isValidEnvidoChain(['ENVIDO', 'REAL_ENVIDO'])).toBe(true);
    expect(isValidEnvidoChain(['REAL_ENVIDO', 'ENVIDO'])).toBe(false);
    expect(getAllowedEnvidoRaises([])).toEqual(['ENVIDO', 'REAL_ENVIDO', 'FALTA_ENVIDO']);
    expect(getAllowedEnvidoRaises(['REAL_ENVIDO', 'ENVIDO'])).toEqual([]);
  });
});
