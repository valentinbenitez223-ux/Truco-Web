import { describe, expect, it } from 'vitest';
import {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioNodeLike,
  AudioParamLike,
  BiquadFilterNodeLike,
  EventTargetLike,
  GainNodeLike,
  OscillatorNodeLike,
  SoundEngine,
  VisibilityTargetLike,
} from '../../src/audio/sound-engine.js';

function createMockParam(initial = 0): AudioParamLike {
  return {
    value: initial,
    setValueAtTime(val: number) {
      this.value = val;
    },
    linearRampToValueAtTime(val: number) {
      this.value = val;
    },
    exponentialRampToValueAtTime(val: number) {
      this.value = val;
    },
  };
}

class MockEventTarget implements EventTargetLike, VisibilityTargetLike {
  public visibilityState = 'visible';
  private readonly listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

  public addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  public removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    this.listeners.get(type)?.delete(listener);
  }

  public dispatch(type: string): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const listener of set) {
      if (typeof listener === 'function') {
        listener({ type } as Event);
      } else {
        listener.handleEvent({ type } as Event);
      }
    }
  }
}

function createMockAudioContext() {
  let state: string = 'suspended';
  let resumeCalls = 0;
  let bufferCreations = 0;
  let closed = false;
  const activeSources: AudioBufferSourceNodeLike[] = [];
  const activeOscs: OscillatorNodeLike[] = [];
  const disconnectedNodes: AudioNodeLike[] = [];

  const trackDisconnect = <T extends AudioNodeLike>(node: T): T => {
    const orig = node.disconnect.bind(node);
    node.disconnect = () => {
      disconnectedNodes.push(node);
      orig();
    };
    return node;
  };

  const ctx: AudioContextLike = {
    get state() {
      return state;
    },
    currentTime: 10,
    sampleRate: 44100,
    destination: {
      connect(dest) {
        return dest;
      },
      disconnect() {},
    },
    createGain(): GainNodeLike {
      return trackDisconnect({
        gain: createMockParam(1),
        connect(dest) {
          return dest;
        },
        disconnect() {},
      });
    },
    createOscillator(): OscillatorNodeLike {
      const osc: OscillatorNodeLike = trackDisconnect({
        type: 'sine',
        frequency: createMockParam(440),
        onended: null,
        connect(dest) {
          return dest;
        },
        disconnect() {},
        start() {},
        stop() {},
      });
      activeOscs.push(osc);
      return osc;
    },
    createBiquadFilter(): BiquadFilterNodeLike {
      return trackDisconnect({
        type: 'lowpass',
        frequency: createMockParam(1000),
        Q: createMockParam(1),
        connect(dest) {
          return dest;
        },
        disconnect() {},
      });
    },
    createBuffer(_channels: number, length: number, sampleRate: number): AudioBufferLike {
      bufferCreations += 1;
      const data = new Float32Array(length);
      return {
        length,
        sampleRate,
        getChannelData() {
          return data;
        },
      };
    },
    createBufferSource(): AudioBufferSourceNodeLike {
      const src: AudioBufferSourceNodeLike = trackDisconnect({
        buffer: null,
        onended: null,
        connect(dest) {
          return dest;
        },
        disconnect() {},
        start() {},
        stop() {},
      });
      activeSources.push(src);
      return src;
    },
    async resume(): Promise<void> {
      resumeCalls += 1;
      state = 'running';
    },
    async close(): Promise<void> {
      closed = true;
      state = 'closed';
    },
  };

  return {
    ctx,
    setState(next: string) {
      state = next;
    },
    getMetrics() {
      return {
        state,
        resumeCalls,
        bufferCreations,
        closed,
        sourceCount: activeSources.length,
        oscCount: activeOscs.length,
        disconnectedCount: disconnectedNodes.length,
      };
    },
    flushEnded() {
      for (const s of activeSources) {
        s.onended?.();
      }
      for (const o of activeOscs) {
        o.onended?.();
      }
    },
  };
}

describe('U-16: Procedural SoundEngine (iOS unlock, cached noise buffer, visibilitychange)', () => {
  it('lazily creates AudioContext on user gesture, caches single noise buffer, and disconnects nodes', async () => {
    const gestureTarget = new MockEventTarget();
    const visibilityTarget = new MockEventTarget();
    let mockRef: ReturnType<typeof createMockAudioContext> | null = null;

    const engine = new SoundEngine({
      enabled: true,
      volume: 0.8,
      gestureTarget,
      visibilityTarget,
      createAudioContext: () => {
        mockRef = createMockAudioContext();
        return mockRef.ctx;
      },
    });

    // No AudioContext before user gesture; play() is a safe no-op
    expect(engine.hasContext()).toBe(false);
    engine.play('card_play');
    expect(mockRef).toBeNull();

    // User gesture creates + resumes AudioContext synchronously
    gestureTarget.dispatch('pointerdown');
    expect(engine.hasContext()).toBe(true);
    expect(mockRef).not.toBeNull();
    const m = mockRef!;
    expect(m.getMetrics().resumeCalls).toBe(1);
    // Unlock primes 1-sample silent buffer once (bufferCreations === 1)
    expect(m.getMetrics().bufferCreations).toBe(1);

    // Repeated noise-based effects reuse a single cached noise buffer (bufferCreations rises from 1 to 2 only!)
    engine.play('card_play');
    engine.play('card_deal');
    engine.play('score_tick', 3);
    expect(m.getMetrics().bufferCreations).toBe(2);

    // All created nodes disconnect cleanly onended
    m.flushEnded();
    expect(m.getMetrics().disconnectedCount).toBeGreaterThanOrEqual(m.getMetrics().sourceCount);

    // Resume on visibilitychange from both 'suspended' and 'interrupted'
    m.setState('suspended');
    visibilityTarget.visibilityState = 'visible';
    visibilityTarget.dispatch('visibilitychange');
    expect(m.getMetrics().resumeCalls).toBe(2);

    m.setState('interrupted');
    visibilityTarget.dispatch('visibilitychange');
    expect(m.getMetrics().resumeCalls).toBe(3);

    engine.dispose();
    expect(m.getMetrics().closed).toBe(true);
  });

  it('respects mute/unmute, volume=0, and degrades cleanly when AudioContext is unavailable', () => {
    const gestureTarget = new MockEventTarget();
    const visibilityTarget = new MockEventTarget();
    const mock = createMockAudioContext();

    const engine = new SoundEngine({
      enabled: true,
      volume: 0.7,
      gestureTarget,
      visibilityTarget,
      createAudioContext: () => mock.ctx,
    });

    gestureTarget.dispatch('keydown');
    expect(engine.toggleMute()).toBe(false);
    const sourcesBefore = mock.getMetrics().sourceCount;
    const oscsBefore = mock.getMetrics().oscCount;

    engine.play('call_accent');
    engine.play('match_win');
    expect(mock.getMetrics().sourceCount).toBe(sourcesBefore);
    expect(mock.getMetrics().oscCount).toBe(oscsBefore);

    engine.setEnabled(true);
    engine.setVolume(0);
    engine.play('call_accept');
    expect(mock.getMetrics().oscCount).toBe(oscsBefore);

    engine.setVolume(0.5);
    engine.play('call_accept');
    expect(mock.getMetrics().oscCount).toBe(oscsBefore + 2);
    engine.dispose();

    // Unavailable Web Audio API never throws
    const noAudioEngine = new SoundEngine({
      gestureTarget: new MockEventTarget(),
      visibilityTarget: new MockEventTarget(),
      createAudioContext: () => null,
    });
    expect(() => {
      noAudioEngine.unlock();
      noAudioEngine.play('card_play');
      noAudioEngine.dispose();
    }).not.toThrow();
  });

  it('unlocks on touchend/click, detaches gesture listeners only once running, and synthesizes organic non-triangle audio', async () => {
    const gestureTarget = new MockEventTarget();
    const visibilityTarget = new MockEventTarget();
    let allowRunning = false;
    const oscTypes: OscillatorType[] = [];

    const mock = createMockAudioContext();
    const origCreateOsc = mock.ctx.createOscillator.bind(mock.ctx);
    mock.ctx.createOscillator = () => {
      const osc = origCreateOsc();
      let currentType: OscillatorType = osc.type;
      Object.defineProperty(osc, 'type', {
        get: () => currentType,
        set: (v: OscillatorType) => {
          currentType = v;
          oscTypes.push(v);
        },
        configurable: true,
      });
      return osc;
    };
    mock.ctx.resume = async () => {
      if (allowRunning) {
        mock.setState('running');
      }
    };

    const engine = new SoundEngine({
      enabled: true,
      volume: 0.8,
      gestureTarget,
      visibilityTarget,
      createAudioContext: () => mock.ctx,
    });

    // First gesture fails to transition AudioContext to running -> must NOT prime or detach listeners yet
    gestureTarget.dispatch('pointerdown');
    await Promise.resolve();
    expect(mock.getMetrics().bufferCreations).toBe(0);

    // Subsequent touchend succeeds in moving AudioContext to running -> primes once and detaches listeners
    allowRunning = true;
    gestureTarget.dispatch('touchend');
    await Promise.resolve();
    expect(mock.getMetrics().state).toBe('running');
    expect(mock.getMetrics().bufferCreations).toBe(1);

    // Further click gestures do not re-trigger unlock priming because listeners were detached
    const sourcesAfterUnlock = mock.getMetrics().sourceCount;
    gestureTarget.dispatch('click');
    await Promise.resolve();
    expect(mock.getMetrics().sourceCount).toBe(sourcesAfterUnlock);

    // Organic calls and warm match chords must not use retro triangle oscillators
    engine.play('call_accent');
    engine.play('call_accept');
    engine.play('call_reject');
    engine.play('match_win');
    engine.play('match_loss');
    expect(oscTypes.length).toBeGreaterThan(0);
    expect(oscTypes.every((t) => t === 'sine')).toBe(true);

    engine.dispose();
  });
});
