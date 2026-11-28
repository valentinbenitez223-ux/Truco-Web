import {
  Action,
  ALL_CARDS,
  Card,
  CardId,
  MatchState,
  RulesConfig,
  SeatId,
} from '../engine/index.js';

export const TUTORIAL_RIVAL_NAME = 'Don Segundo (Guía)';
export const TUTORIAL_TOTAL_HANDS = 4;

export const TUTORIAL_RULES_CONFIG: RulesConfig = {
  targetScore: 15,
  withFlor: false,
  faltaEnvidoMode: 'estandar_malas_partido',
  mazoPrimeraValeDos: true,
  florScoringMode: 'standard_ar_1v1',
  allowTrucoOnFourInThird: false,
  playerCount: 2,
};

export function cardById(id: CardId): Card {
  const found = ALL_CARDS.find((c) => c.id === id);
  if (!found) {
    throw new Error(`Unknown tutorial card id: ${id}`);
  }
  return found;
}

export interface TutorialHandSetup {
  readonly manoSeatId: SeatId;
  readonly hands: readonly [
    readonly [Card, Card, Card],
    readonly [Card, Card, Card],
  ];
  readonly topic: string;
}

export const TUTORIAL_HAND_SETUPS: readonly [
  TutorialHandSetup,
  TutorialHandSetup,
  TutorialHandSetup,
  TutorialHandSetup,
] = [
  {
    manoSeatId: 1,
    topic: 'Las Cartas y las Bazas',
    hands: [
      [cardById('1_espada'), cardById('3_oro'), cardById('5_basto')],
      [cardById('12_copa'), cardById('2_basto'), cardById('6_oro')],
    ],
  },
  {
    manoSeatId: 0,
    topic: 'El Envido y ser Mano',
    hands: [
      [cardById('7_oro'), cardById('4_oro'), cardById('1_basto')],
      [cardById('5_copa'), cardById('2_copa'), cardById('11_espada')],
    ],
  },
  {
    manoSeatId: 1,
    topic: 'La Parda',
    hands: [
      [cardById('3_copa'), cardById('7_espada'), cardById('5_oro')],
      [cardById('3_basto'), cardById('12_espada'), cardById('4_copa')],
    ],
  },
  {
    manoSeatId: 0,
    topic: 'Truco, Retruco y Cierre',
    hands: [
      [cardById('1_espada'), cardById('7_oro'), cardById('2_copa')],
      [cardById('3_espada'), cardById('11_basto'), cardById('6_copa')],
    ],
  },
];

export interface TutorialStepGuidance {
  readonly topic: string;
  readonly message: string;
  readonly nudgeMessage: string;
  readonly highlightCardId: CardId | null;
  readonly highlightActionType: Action['type'] | null;
  readonly allowedHumanActions: readonly Action[];
}

export function getTutorialHumanGuidance(
  handIndex: 0 | 1 | 2 | 3,
  state: MatchState,
): TutorialStepGuidance {
  const setup = TUTORIAL_HAND_SETUPS[handIndex];

  if (state.phase === 'HAND_OVER') {
    const finishMsg =
      handIndex === 0
        ? '¡Ganaste 2 a 0 sin gastar el 5! Tocá «Siguiente mano» para aprender el Envido.'
        : handIndex === 1
          ? '¡Excelente! Sumaste 2 puntos del Envido y 1 de la mano. Seguimos con la Parda.'
          : handIndex === 2
            ? 'Como empataron la 1.ª y ganaste la 2.ª, cerrás sin jugar la 3.ª carta. Vamos al cierre.'
            : '¡Dominaste las bazas, el Envido, la Parda y el Retruco! Tocá «Finalizar tutorial».';
    return {
      topic: setup.topic,
      message: finishMsg,
      nudgeMessage: 'Tocá el botón para avanzar a la siguiente etapa.',
      highlightCardId: null,
      highlightActionType: 'START_NEXT_HAND',
      allowedHumanActions: [{ type: 'START_NEXT_HAND' }],
    };
  }

  if (state.activeSeatId !== 0) {
    return {
      topic: setup.topic,
      message: 'Observá qué carta o canto elige el rival…',
      nudgeMessage: 'Esperá un instante a que juegue el rival.',
      highlightCardId: null,
      highlightActionType: null,
      allowedHumanActions: [],
    };
  }

  switch (handIndex) {
    case 0: {
      if (state.trickIndex === 0) {
        return {
          topic: setup.topic,
          message:
            'El rival tiró un 12 de Copa. Superalo con tu 3 de Oro y guardá el Ancho de Espada (1E) para la segunda.',
          nudgeMessage: 'Para esta lección, jugá el 3 de Oro así ahorrás tu carta más fuerte.',
          highlightCardId: '3_oro',
          highlightActionType: null,
          allowedHumanActions: [{ type: 'PLAY_CARD', seatId: 0, cardId: '3_oro' }],
        };
      }
      return {
        topic: setup.topic,
        message:
          'Ganaste la 1.ª baza. Ahora cerrá la mano ganando la 2.ª con el 1 de Espada (la carta más alta del mazo).',
        nudgeMessage: 'Jugá el 1 de Espada para asegurar la segunda baza al instante.',
        highlightCardId: '1_espada',
        highlightActionType: null,
        allowedHumanActions: [{ type: 'PLAY_CARD', seatId: 0, cardId: '1_espada' }],
      };
    }

    case 1: {
      if (state.envido.status === 'OPEN') {
        return {
          topic: setup.topic,
          message:
            'Tenés 7 y 4 de Oro: 7 + 4 + 20 = 31 de Envido. Además sos MANO y ganás cualquier empate. ¡Cantá Envido!',
          nudgeMessage: 'Tocá el botón «Envido» antes de tirar una carta para probar el tanto.',
          highlightCardId: null,
          highlightActionType: 'CALL_ENVIDO',
          allowedHumanActions: [{ type: 'CALL_ENVIDO', seatId: 0 }],
        };
      }
      if (state.trickIndex === 0) {
        return {
          topic: setup.topic,
          message: '¡Envido adentro! Ahora jugá el 7 de Oro para empezar fuerte la primera baza.',
          nudgeMessage: 'Jugá el 7 de Oro para seguir la mano guiada.',
          highlightCardId: '7_oro',
          highlightActionType: null,
          allowedHumanActions: [{ type: 'PLAY_CARD', seatId: 0, cardId: '7_oro' }],
        };
      }
      return {
        topic: setup.topic,
        message: 'Rematá la mano con tu Ancho de Basto (1B), la segunda brava del juego.',
        nudgeMessage: 'Jugá el 1 de Basto para llevarte también los puntos de la mano.',
        highlightCardId: '1_basto',
        highlightActionType: null,
        allowedHumanActions: [{ type: 'PLAY_CARD', seatId: 0, cardId: '1_basto' }],
      };
    }

    case 2: {
      if (state.trickIndex === 0) {
        return {
          topic: setup.topic,
          message:
            'El rival puso un 3 de Basto. Tirando tu 3 de Copa empatás la primera («Parda») y todo se define en la segunda.',
          nudgeMessage: 'Jugá el 3 de Copa para empatar esta baza y ver cómo funciona la Parda.',
          highlightCardId: '3_copa',
          highlightActionType: null,
          allowedHumanActions: [{ type: 'PLAY_CARD', seatId: 0, cardId: '3_copa' }],
        };
      }
      return {
        topic: setup.topic,
        message:
          'Al empatar 1.ª («Parda»), el ganador de la 2.ª se lleva toda la mano. ¡Ganá con el 7 de Espada!',
        nudgeMessage: 'Jugá el 7 de Espada para ganar la mano al instante tras la Parda.',
        highlightCardId: '7_espada',
        highlightActionType: null,
        allowedHumanActions: [{ type: 'PLAY_CARD', seatId: 0, cardId: '7_espada' }],
      };
    }

    case 3: {
      if (state.phase === 'AWAITING_TRUCO_RESPONSE') {
        return {
          topic: setup.topic,
          message:
            'El rival cantó Truco. Quien responde se queda con el derecho de subir: podés decir «Quiero» o subir a «Retruco» por 3 pts.',
          nudgeMessage: 'Respondé con «Retruco» o «Quiero» (no te achiques teniendo 7 de Oro y 1 de Espada).',
          highlightCardId: null,
          highlightActionType: 'CALL_RETRUCO',
          allowedHumanActions: [
            { type: 'CALL_RETRUCO', seatId: 0 },
            { type: 'ACCEPT_TRUCO', seatId: 0 },
          ],
        };
      }
      if (state.trickIndex === 0) {
        return {
          topic: setup.topic,
          message:
            'Sos Mano con dos cartas fuertes guardadas (7 de Oro y 1 de Espada). Abrí tanteando con el 2 de Copa.',
          nudgeMessage: 'Jugá el 2 de Copa para abrir esta última mano.',
          highlightCardId: '2_copa',
          highlightActionType: null,
          allowedHumanActions: [{ type: 'PLAY_CARD', seatId: 0, cardId: '2_copa' }],
        };
      }
      if (state.trickIndex === 1) {
        const canStillRetruco = state.truco.level === 1 && state.truco.quieroOwner === 0;
        const allowed: Action[] = [{ type: 'PLAY_CARD', seatId: 0, cardId: '7_oro' }];
        if (canStillRetruco) {
          allowed.push({ type: 'CALL_RETRUCO', seatId: 0 });
        }
        return {
          topic: setup.topic,
          message: canStillRetruco
            ? 'Como sos dueño del Quiero podés cantar «Retruco», o ganar directo la 2.ª baza con el 7 de Oro.'
            : 'Perdiste 1.ª frente al 3 de Espada, pero remontás seguro: ganá 2.ª con el 7 de Oro.',
          nudgeMessage: 'Jugá el 7 de Oro (o subí a Retruco si tenés el Quiero) para remontar en 2.ª.',
          highlightCardId: '7_oro',
          highlightActionType: null,
          allowedHumanActions: allowed,
        };
      }
      return {
        topic: setup.topic,
        message: '1.ª para el rival, 2.ª tuya. ¡Definí la tercera baza y el partido con el 1 de Espada!',
        nudgeMessage: 'Jugá tu última carta: el 1 de Espada.',
        highlightCardId: '1_espada',
        highlightActionType: null,
        allowedHumanActions: [{ type: 'PLAY_CARD', seatId: 0, cardId: '1_espada' }],
      };
    }
  }
}

export function getTutorialBotAction(
  handIndex: 0 | 1 | 2 | 3,
  state: MatchState,
): Action | null {
  if (state.activeSeatId !== 1 || state.phase === 'HAND_OVER' || state.phase === 'MATCH_OVER') {
    return null;
  }

  switch (handIndex) {
    case 0:
      if (state.trickIndex === 0) {
        return { type: 'PLAY_CARD', seatId: 1, cardId: '12_copa' };
      }
      return { type: 'PLAY_CARD', seatId: 1, cardId: '2_basto' };

    case 1:
      if (state.phase === 'AWAITING_ENVIDO_RESPONSE') {
        return { type: 'ACCEPT_ENVIDO', seatId: 1 };
      }
      if (state.trickIndex === 0) {
        return { type: 'PLAY_CARD', seatId: 1, cardId: '11_espada' };
      }
      return { type: 'PLAY_CARD', seatId: 1, cardId: '2_copa' };

    case 2:
      if (state.trickIndex === 0) {
        return { type: 'PLAY_CARD', seatId: 1, cardId: '3_basto' };
      }
      return { type: 'PLAY_CARD', seatId: 1, cardId: '12_espada' };

    case 3:
      if (state.phase === 'AWAITING_TRUCO_RESPONSE') {
        return { type: 'ACCEPT_TRUCO', seatId: 1 };
      }
      if (state.trickIndex === 0) {
        if (state.truco.level === 0) {
          return { type: 'CALL_TRUCO', seatId: 1 };
        }
        return { type: 'PLAY_CARD', seatId: 1, cardId: '3_espada' };
      }
      if (state.trickIndex === 1) {
        return { type: 'PLAY_CARD', seatId: 1, cardId: '11_basto' };
      }
      return { type: 'PLAY_CARD', seatId: 1, cardId: '6_copa' };
  }
}
