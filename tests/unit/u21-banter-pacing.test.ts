import { describe, expect, it } from 'vitest';
import { PERSONALITY_ORDER } from '../../src/ai/index.js';
import {
  computeBotPacingDelay,
  createInitialBanterState,
  pickAmbientBanterLine,
  pickCallFlavorLine,
  pickCompetitiveClosingQuote,
  pickCompetitiveGreeting,
  pickThinkingMurmur,
} from '../../src/ui/banter.js';

describe('U-21: Motor de frases criollas por personalidad y cadencia humana', () => {
  it('devuelve repertorios diferenciados por personalidad y evita repeticiones inmediatas', () => {
    const setsByPersonality = new Map<string, Set<string>>();

    for (const personality of PERSONALITY_ORDER) {
      let state = createInitialBanterState(100);
      const collected: string[] = [];
      for (let i = 0; i < 30; i += 1) {
        const res = pickAmbientBanterLine(
          { ...state, cooldownSteps: 0 },
          personality,
          'won_trick',
          true,
          1,
        );
        state = res.nextState;
        if (res.line) {
          if (collected.length > 0) {
            expect(res.line).not.toBe(collected[collected.length - 1]);
          }
          collected.push(res.line);
        }
      }
      expect(collected.length).toBeGreaterThanOrEqual(4);
      setsByPersonality.set(personality, new Set(collected));
    }

    // Cada personalidad debe poseer un conjunto de frases distinto
    const signatures = Array.from(setsByPersonality.values()).map((s) =>
      Array.from(s).sort().join('|'),
    );
    expect(new Set(signatures).size).toBe(PERSONALITY_ORDER.length);
  });

  it('respeta cooldown entre frases ambientales y desactiva frases cuando enabled=false', () => {
    let state = createInitialBanterState(77);
    const first = pickAmbientBanterLine(state, 'bluffer', 'decisive_hand', true, 1);
    expect(first.line).not.toBeNull();
    expect(first.nextState.cooldownSteps).toBeGreaterThanOrEqual(1);

    // Con cooldown activo no emite frase inmediatamente
    state = first.nextState;
    const suppressedByCooldown = pickAmbientBanterLine(state, 'bluffer', 'won_trick', true, 1);
    expect(suppressedByCooldown.line).toBeNull();

    // Con enabled=false no emite líneas ni en cantos, ambiente ni murmullos
    expect(pickCallFlavorLine(state, 'agresivo', 'truco', false).line).toBeNull();
    expect(
      pickAmbientBanterLine({ ...state, cooldownSteps: 0 }, 'agresivo', 'won_trick', false, 1).line,
    ).toBeNull();
    expect(pickThinkingMurmur(state, 'estratega', false).text).toBeNull();
  });

  it('genera saludos y cierres deterministas por opponentId del roster', () => {
    const g1 = pickCompetitiveGreeting('bot_29', 'bluffer');
    const g2 = pickCompetitiveGreeting('bot_29', 'bluffer');
    expect(g1).toBe(g2);
    expect(g1.length).toBeGreaterThan(5);

    const cWin = pickCompetitiveClosingQuote('bot_30', 'agresivo', true);
    const cLose = pickCompetitiveClosingQuote('bot_30', 'agresivo', false);
    expect(cWin).not.toBe(cLose);
    expect(cWin.length).toBeGreaterThan(5);
    expect(cLose.length).toBeGreaterThan(5);
  });

  it('calcula cadencia humana en normal vs fast respetando rangos y cero timing tells', () => {
    let fastRng = 12345;
    for (let i = 0; i < 40; i += 1) {
      const fast = computeBotPacingDelay({
        speed: 'fast',
        decisionKind: i % 2 === 0 ? 'play_card' : 'respond_call',
        hadRecentCallOrReveal: true,
        personality: 'estratega',
        rngState: fastRng,
      });
      fastRng = fast.nextRngState;
      expect(fast.readingPauseMs).toBe(0);
      expect(fast.totalDelayMs).toBeGreaterThanOrEqual(150);
      expect(fast.totalDelayMs).toBeLessThanOrEqual(220);
    }

    // Normal: play_card equilibrado en [900, 1500] sin pausa previa; agresivo más rápido que estratega
    let rngEq = 999;
    let sumAgresivo = 0;
    let sumEstratega = 0;
    for (let i = 0; i < 40; i += 1) {
      const eqPlay = computeBotPacingDelay({
        speed: 'normal',
        decisionKind: 'play_card',
        hadRecentCallOrReveal: false,
        personality: 'equilibrado',
        rngState: rngEq,
      });
      expect(eqPlay.thinkingDelayMs).toBeGreaterThanOrEqual(900);
      expect(eqPlay.thinkingDelayMs).toBeLessThanOrEqual(1500);
      expect(eqPlay.readingPauseMs).toBe(0);

      const eqResp = computeBotPacingDelay({
        speed: 'normal',
        decisionKind: 'respond_call',
        hadRecentCallOrReveal: true,
        personality: 'equilibrado',
        rngState: rngEq,
      });
      expect(eqResp.thinkingDelayMs).toBeGreaterThanOrEqual(1100);
      expect(eqResp.thinkingDelayMs).toBeLessThanOrEqual(1850);
      expect(eqResp.readingPauseMs).toBe(0);

      const eqAfterCall = computeBotPacingDelay({
        speed: 'normal',
        decisionKind: 'play_card',
        hadRecentCallOrReveal: true,
        personality: 'equilibrado',
        rngState: rngEq,
      });
      expect(eqAfterCall.readingPauseMs).toBeGreaterThanOrEqual(450);
      expect(eqAfterCall.readingPauseMs).toBeLessThanOrEqual(650);

      sumAgresivo += computeBotPacingDelay({
        speed: 'normal',
        decisionKind: 'play_card',
        hadRecentCallOrReveal: false,
        personality: 'agresivo',
        rngState: rngEq,
      }).totalDelayMs;
      sumEstratega += computeBotPacingDelay({
        speed: 'normal',
        decisionKind: 'play_card',
        hadRecentCallOrReveal: false,
        personality: 'estratega',
        rngState: rngEq,
      }).totalDelayMs;

      rngEq = eqPlay.nextRngState;
    }
    expect(sumAgresivo).toBeLessThan(sumEstratega);
  });

  it('acelera el ritmo por bot ~45–55% en mesas 2v2 y 3v3 frente a 1v1', () => {
    let rng = 2468;
    let sum2 = 0;
    let sum4 = 0;
    let sum6 = 0;

    for (let i = 0; i < 40; i += 1) {
      const r2 = computeBotPacingDelay({
        speed: 'normal',
        decisionKind: i % 2 === 0 ? 'play_card' : 'respond_call',
        hadRecentCallOrReveal: i % 3 === 0,
        personality: 'equilibrado',
        rngState: rng,
        playerCount: 2,
      });
      const r4 = computeBotPacingDelay({
        speed: 'normal',
        decisionKind: i % 2 === 0 ? 'play_card' : 'respond_call',
        hadRecentCallOrReveal: i % 3 === 0,
        personality: 'equilibrado',
        rngState: rng,
        playerCount: 4,
      });
      const r6 = computeBotPacingDelay({
        speed: 'normal',
        decisionKind: i % 2 === 0 ? 'play_card' : 'respond_call',
        hadRecentCallOrReveal: i % 3 === 0,
        personality: 'equilibrado',
        rngState: rng,
        playerCount: 6,
      });

      sum2 += r2.totalDelayMs;
      sum4 += r4.totalDelayMs;
      sum6 += r6.totalDelayMs;
      rng = r2.nextRngState;
    }

    const ratio4 = sum4 / sum2;
    const ratio6 = sum6 / sum2;
    expect(ratio4).toBeGreaterThanOrEqual(0.5);
    expect(ratio4).toBeLessThanOrEqual(0.6);
    expect(ratio6).toBeGreaterThanOrEqual(0.43);
    expect(ratio6).toBeLessThanOrEqual(0.53);
    expect(sum6).toBeLessThan(sum4);
  });
});
