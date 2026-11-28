import { describe, expect, it } from 'vitest';
import {
  ALL_CARDS,
  applyAction,
  createScriptedMatch,
  dealScriptedNextHand,
  IllegalActionError,
} from '../../src/engine/index.js';
import { cardById, TutorialController } from '../../src/tutorial/index.js';

function playThroughGuidedTutorial(hand4Choice: 'CALL_RETRUCO' | 'ACCEPT_TRUCO'): {
  readonly statesVisited: number;
  readonly completed: boolean;
} {
  const tut = new TutorialController();
  tut.start();
  let statesVisited = 0;

  while (!tut.isCompleted()) {
    const state = tut.getState();
    if (state.phase === 'MATCH_OVER') {
      throw new Error('Tutorial reached MATCH_OVER unexpectedly early');
    }

    if (state.activeSeatId === 1) {
      const botRes = tut.stepScriptedBot();
      expect(botRes).not.toBeNull();
      statesVisited += 1;
      continue;
    }

    if (state.phase === 'HAND_OVER') {
      const nextRes = tut.tryHumanAction({ type: 'START_NEXT_HAND' });
      expect(nextRes.accepted).toBe(true);
      statesVisited += 1;
      continue;
    }

    const prompt = tut.getCoachPrompt();
    if (tut.getHandIndex() === 3 && state.phase === 'AWAITING_TRUCO_RESPONSE') {
      const res = tut.tryHumanAction({ type: hand4Choice, seatId: 0 });
      expect(res.accepted).toBe(true);
      statesVisited += 1;
      continue;
    }

    if (prompt.highlightActionType) {
      const res = tut.tryHumanAction({
        type: prompt.highlightActionType as 'CALL_ENVIDO' | 'CALL_RETRUCO',
        seatId: 0,
      });
      expect(res.accepted).toBe(true);
      statesVisited += 1;
      continue;
    }

    if (prompt.highlightCardId) {
      const res = tut.tryHumanAction({
        type: 'PLAY_CARD',
        seatId: 0,
        cardId: prompt.highlightCardId as ReturnType<typeof cardById>['id'],
      });
      expect(res.accepted).toBe(true);
      statesVisited += 1;
      continue;
    }

    throw new Error(`No guided move on hand ${tut.getHandIndex()} phase ${state.phase}`);
  }

  return { statesVisited, completed: tut.isCompleted() };
}

describe('U-22: Helpers de manos guionadas en motor y Partida Guiada (4 manos)', () => {
  it('createScriptedMatch y dealScriptedNextHand validan manos, duplicados y fase', () => {
    const h0 = [cardById('1_espada'), cardById('3_oro'), cardById('5_basto')] as const;
    const h1 = [cardById('12_copa'), cardById('2_basto'), cardById('6_oro')] as const;

    const created = createScriptedMatch([h0, h1], { targetScore: 15 }, 1);
    expect(created.state.manoSeatId).toBe(1);
    expect(created.state.seats[0]?.hand.map((c) => c.id)).toEqual(['1_espada', '3_oro', '5_basto']);
    expect(created.state.seats[1]?.hand.map((c) => c.id)).toEqual(['12_copa', '2_basto', '6_oro']);

    // Rechaza cantidad incorrecta de manos, cartas duplicadas o manoSeatId inválido
    expect(() => createScriptedMatch([h0], { playerCount: 2 })).toThrow(IllegalActionError);
    expect(() =>
      createScriptedMatch([h0, [cardById('1_espada'), cardById('4_oro'), cardById('5_oro')]]),
    ).toThrow(IllegalActionError);
    expect(() => createScriptedMatch([h0, h1], { playerCount: 2 }, 5)).toThrow(IllegalActionError);

    // No se puede repartir siguiente mano desde PLAYING
    expect(() => dealScriptedNextHand(created.state, [h0, h1])).toThrow(IllegalActionError);

    // Desde HAND_OVER (tras mazo) sí reparte la siguiente mano conservando tanteador
    const afterMazo = applyAction(created.state, { type: 'GO_TO_MAZO', seatId: 1 }).state;
    expect(afterMazo.phase).toBe('HAND_OVER');
    const nextH0 = [ALL_CARDS[0]!, ALL_CARDS[1]!, ALL_CARDS[2]!] as const;
    const nextH1 = [ALL_CARDS[3]!, ALL_CARDS[4]!, ALL_CARDS[5]!] as const;
    const dealt = dealScriptedNextHand(afterMazo, [nextH0, nextH1]);
    expect(dealt.state.handNumber).toBe(2);
    expect(dealt.state.manoSeatId).toBe(0);
    expect(dealt.state.teams[0].score).toBeGreaterThanOrEqual(1);
  });

  it('completa las 4 manos guiadas sin IllegalActionError por ruta Retruco y por ruta Quiero', () => {
    const resRetruco = playThroughGuidedTutorial('CALL_RETRUCO');
    expect(resRetruco.completed).toBe(true);
    expect(resRetruco.statesVisited).toBeGreaterThanOrEqual(18);

    const resQuiero = playThroughGuidedTutorial('ACCEPT_TRUCO');
    expect(resQuiero.completed).toBe(true);
    expect(resQuiero.statesVisited).toBeGreaterThanOrEqual(18);
  });

  it('muestra aviso amable ante jugada fuera de guía sin romper el estado ni lanzar errores', () => {
    const tut = new TutorialController();
    tut.start();
    // Bot abre Mano 1 con 12_copa
    tut.stepScriptedBot();
    expect(tut.getState().activeSeatId).toBe(0);

    // Usuario intenta tirar 1_espada antes de tiempo en lugar de 3_oro
    const wrongPlay = tut.tryHumanAction({
      type: 'PLAY_CARD',
      seatId: 0,
      cardId: '1_espada',
    });
    expect(wrongPlay.accepted).toBe(false);
    expect(wrongPlay.completed).toBe(false);
    expect(tut.getCoachPrompt().nudge).toContain('3 de Oro');

    // Luego juega la recomendada (3_oro) y se limpia el aviso
    const rightPlay = tut.tryHumanAction({
      type: 'PLAY_CARD',
      seatId: 0,
      cardId: '3_oro',
    });
    expect(rightPlay.accepted).toBe(true);
    expect(tut.getCoachPrompt().nudge).toBeNull();
  });
});
