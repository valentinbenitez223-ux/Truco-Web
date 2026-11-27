export interface RngStep {
  readonly value: number;
  readonly nextState: number;
}

/**
 * Advances a 32-bit Mulberry32 PRNG state without side effects.
 */
export function nextFloat(state: number): RngStep {
  const nextState = (state + 0x6d2b79f5) >>> 0;
  let r = Math.imul(nextState ^ (nextState >>> 15), 1 | nextState);
  r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
  const value = ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  return { value, nextState };
}

/**
 * Creates a deterministic stateful Mulberry32 generator in [0, 1).
 */
export function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    const step = nextFloat(state);
    state = step.nextState;
    return step.value;
  };
}
