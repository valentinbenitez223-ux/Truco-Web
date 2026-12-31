export type SoundEffect =
  | 'card_deal'
  | 'card_play'
  | 'call_accent'
  | 'call_accept'
  | 'call_reject'
  | 'score_tick'
  | 'match_win'
  | 'match_loss';

export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): unknown;
  linearRampToValueAtTime(value: number, endTime: number): unknown;
  exponentialRampToValueAtTime(value: number, endTime: number): unknown;
  cancelScheduledValues?(cancelTime: number): unknown;
  setTargetAtTime?(target: number, startTime: number, timeConstant: number): unknown;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): AudioNodeLike;
  disconnect(): void;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface OscillatorNodeLike extends AudioNodeLike {
  type: OscillatorType;
  readonly frequency: AudioParamLike;
  readonly detune?: AudioParamLike;
  onended: (() => void) | null;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface BiquadFilterNodeLike extends AudioNodeLike {
  type: BiquadFilterType;
  readonly frequency: AudioParamLike;
  readonly Q: AudioParamLike;
}

export interface AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

export interface AudioBufferSourceNodeLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  onended: (() => void) | null;
  start(when?: number, offset?: number, duration?: number): void;
  stop(when?: number): void;
}

export interface AudioContextLike {
  readonly state: 'suspended' | 'running' | 'closed' | 'interrupted' | string;
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly destination: AudioNodeLike;
  createGain(): GainNodeLike;
  createOscillator(): OscillatorNodeLike;
  createBiquadFilter(): BiquadFilterNodeLike;
  createBuffer(numOfChannels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  resume(): Promise<void>;
  suspend?(): Promise<void>;
  close(): Promise<void>;
}

export interface EventTargetLike {
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;
}

export interface VisibilityTargetLike extends EventTargetLike {
  readonly visibilityState: string;
}

export interface SoundEngineOptions {
  readonly enabled?: boolean;
  readonly volume?: number;
  readonly createAudioContext?: () => AudioContextLike | null;
  readonly gestureTarget?: EventTargetLike | null;
  readonly visibilityTarget?: VisibilityTargetLike | null;
}

function defaultCreateAudioContext(): AudioContextLike | null {
  try {
    const g = globalThis as unknown as {
      AudioContext?: new () => AudioContextLike;
      webkitAudioContext?: new () => AudioContextLike;
    };
    const Ctor = g.AudioContext ?? g.webkitAudioContext;
    if (!Ctor) {
      return null;
    }
    return new Ctor();
  } catch {
    return null;
  }
}

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) {
    return 0.75;
  }
  return Math.max(0, Math.min(1, value));
}

function disconnectSafely(nodes: readonly AudioNodeLike[]): void {
  for (const node of nodes) {
    try {
      node.disconnect();
    } catch {
      // Ignore already disconnected node errors
    }
  }
}

/**
 * Procedural Web Audio API synthesizer with lazy Safari iOS unlock,
 * visibilitychange resume, single cached noise buffer, and strict node cleanup.
 */
export class SoundEngine {
  private static readonly GESTURE_EVENTS = [
    'pointerdown',
    'touchend',
    'click',
    'keydown',
  ] as const;

  private enabled: boolean;
  private volume: number;
  private readonly createContext: () => AudioContextLike | null;
  private readonly gestureTarget: EventTargetLike | null;
  private readonly visibilityTarget: VisibilityTargetLike | null;

  private ctx: AudioContextLike | null = null;
  private masterGain: GainNodeLike | null = null;
  private cachedNoiseBuffer: AudioBufferLike | null = null;
  private noiseBufferContext: AudioContextLike | null = null;
  private unlockedOnce = false;
  private gestureListenersAttached = false;
  private disposed = false;

  public constructor(options: SoundEngineOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.volume = clampVolume(options.volume ?? 0.75);
    this.createContext = options.createAudioContext ?? defaultCreateAudioContext;
    this.gestureTarget =
      options.gestureTarget !== undefined
        ? options.gestureTarget
        : typeof window !== 'undefined'
          ? window
          : null;
    this.visibilityTarget =
      options.visibilityTarget !== undefined
        ? options.visibilityTarget
        : typeof document !== 'undefined'
          ? document
          : null;

    this.attachLifecycleListeners();
  }

  private attachLifecycleListeners(): void {
    if (this.gestureTarget && !this.gestureListenersAttached) {
      for (const eventName of SoundEngine.GESTURE_EVENTS) {
        this.gestureTarget.addEventListener(eventName, this.handleUserGesture, {
          passive: true,
          capture: true,
        });
      }
      this.gestureListenersAttached = true;
    }
    if (this.visibilityTarget) {
      this.visibilityTarget.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
  }

  private detachGestureListeners(): void {
    if (!this.gestureTarget || !this.gestureListenersAttached) {
      return;
    }
    for (const eventName of SoundEngine.GESTURE_EVENTS) {
      this.gestureTarget.removeEventListener(eventName, this.handleUserGesture, true);
    }
    this.gestureListenersAttached = false;
  }

  private handleUserGesture = (): void => {
    this.unlock();
  };

  private handleVisibilityChange = (): void => {
    if (this.disposed || !this.visibilityTarget || !this.ctx) {
      return;
    }
    if (this.visibilityTarget.visibilityState === 'hidden') {
      if (this.ctx.state === 'running' && typeof this.ctx.suspend === 'function') {
        try {
          void this.ctx.suspend().catch(() => undefined);
        } catch {
          // Ignore suspend failure
        }
      }
      return;
    }
    if (this.visibilityTarget.visibilityState === 'visible') {
      const state = this.ctx.state;
      if (state === 'suspended' || state === 'interrupted') {
        try {
          void this.ctx.resume().catch(() => undefined);
        } catch {
          // Ignore resume failure
        }
      }
    }
  };

  public ensureContext(): AudioContextLike | null {
    if (this.disposed) {
      return null;
    }
    if (this.ctx && this.ctx.state !== 'closed') {
      return this.ctx;
    }
    const created = this.createContext();
    if (!created) {
      return null;
    }
    try {
      const gain = created.createGain();
      gain.gain.value = this.enabled ? this.volume : 0;
      gain.connect(created.destination);
      this.ctx = created;
      this.masterGain = gain;
      this.cachedNoiseBuffer = null;
      this.noiseBufferContext = null;
      return created;
    } catch {
      return null;
    }
  }

  public getMasterGain(): GainNodeLike | null {
    return this.masterGain;
  }

  public isMuted(): boolean {
    return !this.enabled || this.volume <= 0;
  }

  private getNoiseBuffer(ctx: AudioContextLike): AudioBufferLike | null {
    if (this.cachedNoiseBuffer && this.noiseBufferContext === ctx) {
      return this.cachedNoiseBuffer;
    }
    try {
      const sampleRate = Math.max(8000, ctx.sampleRate || 44100);
      const length = Math.max(1, Math.floor(sampleRate * 0.16));
      const buffer = ctx.createBuffer(1, length, sampleRate);
      const channel = buffer.getChannelData(0);
      // Deterministic PRNG noise to avoid extra allocations and keep buffer uniform
      let seed = 0x12345678;
      for (let i = 0; i < length; i += 1) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        channel[i] = (seed / 4294967296) * 2 - 1;
      }
      this.cachedNoiseBuffer = buffer;
      this.noiseBufferContext = ctx;
      return buffer;
    } catch {
      return null;
    }
  }

  private primeSilentBuffer(ctx: AudioContextLike): void {
    try {
      const silentBuf = ctx.createBuffer(1, 1, Math.max(8000, ctx.sampleRate || 44100));
      const src = ctx.createBufferSource();
      src.buffer = silentBuf;
      src.connect(ctx.destination);
      src.onended = () => {
        disconnectSafely([src]);
      };
      src.start(0);
    } catch {
      // Silent priming is best-effort
    }
  }

  private finalizeUnlockIfRunning(ctx: AudioContextLike): void {
    if (this.disposed || this.unlockedOnce || this.ctx !== ctx) {
      return;
    }
    if (ctx.state === 'running') {
      this.unlockedOnce = true;
      this.detachGestureListeners();
      this.primeSilentBuffer(ctx);
    }
  }

  /**
   * Synchronously creates and resumes AudioContext inside an explicit user gesture (Safari iOS).
   * Marks unlockedOnce and detaches global gesture listeners only once ctx.state === 'running'.
   */
  public unlock(): void {
    if (this.disposed) {
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx) {
      return;
    }
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
      try {
        const resumePromise = ctx.resume();
        this.finalizeUnlockIfRunning(ctx);
        if (resumePromise && typeof resumePromise.then === 'function') {
          void resumePromise
            .then(() => {
              this.finalizeUnlockIfRunning(ctx);
            })
            .catch(() => undefined);
        }
      } catch {
        // Tolerate blocked audio
      }
    } else {
      this.finalizeUnlockIfRunning(ctx);
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.syncMasterGain();
  }

  public getVolume(): number {
    return this.volume;
  }

  public setVolume(volume: number): void {
    this.volume = clampVolume(volume);
    this.syncMasterGain();
  }

  public toggleMute(): boolean {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  private syncMasterGain(): void {
    if (!this.ctx || !this.masterGain) {
      return;
    }
    const target = this.enabled ? this.volume : 0;
    try {
      this.masterGain.gain.setValueAtTime(target, this.ctx.currentTime);
    } catch {
      this.masterGain.gain.value = target;
    }
  }

  public hasContext(): boolean {
    return this.ctx !== null;
  }

  public play(effect: SoundEffect, repeatCount = 1): void {
    if (this.disposed || !this.enabled || this.volume <= 0 || !this.ctx || !this.masterGain) {
      return;
    }
    const ctx = this.ctx;
    if (ctx.state === 'closed') {
      return;
    }
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
      try {
        void ctx.resume().catch(() => undefined);
      } catch {
        return;
      }
    }

    const now = ctx.currentTime;
    switch (effect) {
      case 'card_deal':
        this.playCardDeal(ctx, now);
        break;
      case 'card_play':
        this.playCardDrop(ctx, now);
        break;
      case 'call_accent':
        this.playTableKnock(ctx, now, 168, 74, 0.095, 520, 0.24, 0.22);
        this.playTone(ctx, now + 0.012, 295, 190, 0.055, 0.08, 'sine');
        break;
      case 'call_accept':
        this.playTableKnock(ctx, now, 150, 82, 0.075, 560, 0.17, 0.16);
        this.playTableKnock(ctx, now + 0.078, 195, 96, 0.095, 620, 0.23, 0.21);
        break;
      case 'call_reject':
        this.playTableKnock(ctx, now, 132, 66, 0.09, 420, 0.16, 0.15);
        this.playTone(ctx, now + 0.065, 108, 60, 0.085, 0.1, 'sine');
        break;
      case 'score_tick': {
        const ticks = Math.max(1, Math.min(3, Math.floor(repeatCount)));
        for (let i = 0; i < ticks; i += 1) {
          this.playScoreTick(ctx, now + i * 0.055);
        }
        break;
      }
      case 'match_win':
        this.playWarmChordNote(ctx, now, 261.63, 0.42, 0.1);
        this.playWarmChordNote(ctx, now + 0.055, 329.63, 0.42, 0.095);
        this.playWarmChordNote(ctx, now + 0.11, 392.0, 0.46, 0.1);
        this.playWarmChordNote(ctx, now + 0.17, 523.25, 0.56, 0.11);
        break;
      case 'match_loss':
        this.playWarmChordNote(ctx, now, 329.63, 0.34, 0.09);
        this.playWarmChordNote(ctx, now + 0.085, 261.63, 0.38, 0.085);
        this.playWarmChordNote(ctx, now + 0.17, 220.0, 0.48, 0.095);
        break;
    }
  }

  private playNoiseBurst(
    ctx: AudioContextLike,
    startTime: number,
    duration: number,
    filterType: BiquadFilterType,
    freq: number,
    q: number,
    peakGain: number,
  ): void {
    const buffer = this.getNoiseBuffer(ctx);
    if (!buffer || !this.masterGain) {
      return;
    }
    try {
      const src = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const env = ctx.createGain();

      src.buffer = buffer;
      filter.type = filterType;
      filter.frequency.setValueAtTime(freq, startTime);
      filter.Q.setValueAtTime(q, startTime);

      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(peakGain, startTime + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

      src.connect(filter);
      filter.connect(env);
      env.connect(this.masterGain);

      src.onended = () => {
        disconnectSafely([src, filter, env]);
      };

      src.start(startTime, 0, duration);
      src.stop(startTime + duration + 0.005);
    } catch {
      // Tolerate audio scheduling errors
    }
  }

  private playTone(
    ctx: AudioContextLike,
    startTime: number,
    startFreq: number,
    endFreq: number,
    duration: number,
    peakGain: number,
    type: OscillatorType,
  ): void {
    if (!this.masterGain) {
      return;
    }
    try {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(startFreq, startTime);
      if (endFreq !== startFreq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
      }

      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(peakGain, startTime + 0.008);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

      osc.connect(env);
      env.connect(this.masterGain);

      osc.onended = () => {
        disconnectSafely([osc, env]);
      };

      osc.start(startTime);
      osc.stop(startTime + duration + 0.01);
    } catch {
      // Tolerate audio scheduling errors
    }
  }

  private playTableKnock(
    ctx: AudioContextLike,
    startTime: number,
    startFreq: number,
    endFreq: number,
    duration: number,
    noiseCutoffHz: number,
    noiseGain: number,
    bodyGain: number,
  ): void {
    this.playNoiseBurst(
      ctx,
      startTime,
      Math.min(0.055, duration * 0.6),
      'lowpass',
      noiseCutoffHz,
      1.05,
      noiseGain,
    );
    this.playTone(ctx, startTime, startFreq, endFreq, duration, bodyGain, 'sine');
  }

  private playWarmChordNote(
    ctx: AudioContextLike,
    startTime: number,
    freq: number,
    duration: number,
    peakGain: number,
  ): void {
    if (!this.masterGain) {
      return;
    }
    try {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const env = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, startTime);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1350, startTime);
      filter.Q.setValueAtTime(0.7, startTime);

      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(peakGain, startTime + 0.032);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

      osc.connect(filter);
      filter.connect(env);
      env.connect(this.masterGain);

      osc.onended = () => {
        disconnectSafely([osc, filter, env]);
      };

      osc.start(startTime);
      osc.stop(startTime + duration + 0.015);
    } catch {
      // Tolerate audio scheduling errors
    }
  }

  private playCardDeal(ctx: AudioContextLike, startTime: number): void {
    for (let i = 0; i < 3; i += 1) {
      this.playNoiseBurst(ctx, startTime + i * 0.05, 0.035, 'bandpass', 1450, 1.8, 0.14);
    }
  }

  private playCardDrop(ctx: AudioContextLike, startTime: number): void {
    this.playNoiseBurst(ctx, startTime, 0.04, 'lowpass', 820, 0.9, 0.22);
    this.playTone(ctx, startTime, 170, 88, 0.05, 0.12, 'sine');
  }

  private playScoreTick(ctx: AudioContextLike, startTime: number): void {
    this.playNoiseBurst(ctx, startTime, 0.024, 'bandpass', 1900, 2.5, 0.16);
    this.playTone(ctx, startTime, 540, 420, 0.032, 0.08, 'sine');
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    this.detachGestureListeners();
    if (this.visibilityTarget) {
      this.visibilityTarget.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }

    this.cachedNoiseBuffer = null;
    this.noiseBufferContext = null;

    if (this.masterGain) {
      disconnectSafely([this.masterGain]);
      this.masterGain = null;
    }

    if (this.ctx) {
      try {
        if (this.ctx.state !== 'closed') {
          void this.ctx.close().catch(() => undefined);
        }
      } catch {
        // Ignore close errors
      }
      this.ctx = null;
    }
  }
}
