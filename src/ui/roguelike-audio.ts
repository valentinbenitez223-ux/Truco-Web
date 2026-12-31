import type {
  AudioBufferLike,
  AudioContextLike,
  AudioNodeLike,
  BiquadFilterNodeLike,
  GainNodeLike,
  SoundEngine,
} from '../audio/sound-engine.js';

export const ROGUELIKE_BGM_MUTED_KEY = 'truco_roguelike_bgm_muted';

export type RoguelikeMusicMode = 'table' | 'shop' | 'boss' | 'silent';

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.11;
const BGM_MASTER_GAIN = 0.14;
const DUCK_FACTOR = 0.65; // ~35% reduction during score explosions / fanfares
const TOTAL_STEPS = 64; // 8 bars * 8 eighth-notes

const MODE_CONFIG: Readonly<
  Record<
    Exclude<RoguelikeMusicMode, 'silent'>,
    {
      readonly bpm: number;
      readonly filterHz: number;
      readonly melodyGain: number;
      readonly chordGain: number;
      readonly bossArp: boolean;
    }
  >
> = {
  table: {
    bpm: 116,
    filterHz: 4200,
    melodyGain: 1,
    chordGain: 1,
    bossArp: false,
  },
  shop: {
    bpm: 106,
    filterHz: 650,
    melodyGain: 0.42,
    chordGain: 0.72,
    bossArp: false,
  },
  boss: {
    bpm: 126,
    filterHz: 4800,
    melodyGain: 1.05,
    chordGain: 1.05,
    bossArp: true,
  },
};

// Classic 8-bar tango progression in A harmonic minor: Am - Am - Dm - Dm - E7 - E7 - Am - E7
type ChordSymbol = 'Am' | 'Dm' | 'E7';

const BAR_CHORDS: readonly ChordSymbol[] = [
  'Am',
  'Am',
  'Dm',
  'Dm',
  'E7',
  'E7',
  'Am',
  'E7',
];

const CHORD_BASS_ROOTS: Readonly<Record<ChordSymbol, readonly [number, number, number]>> = {
  // MIDI roots for 3-3-2 marcato (tonic, fifth, passing tone)
  Am: [45, 52, 48], // A2, E3, C3
  Dm: [50, 45, 53], // D3, A2, F3
  E7: [40, 47, 44], // E2, B2, G#2
};

const CHORD_VOICINGS: Readonly<Record<ChordSymbol, readonly [number, number, number]>> = {
  Am: [57, 60, 64], // A3, C4, E4
  Dm: [62, 65, 69], // D4, F4, A4
  E7: [56, 59, 62], // G#3, B3, D4
};

const BOSS_ARP_NOTES: Readonly<Record<ChordSymbol, readonly [number, number, number, number]>> = {
  Am: [69, 72, 76, 81], // A4, C5, E5, A5
  Dm: [74, 77, 81, 86], // D5, F5, A5, D6
  E7: [68, 71, 74, 76], // G#4, B4, D5, E5
};

// 64 eighth-note steps (MIDI notes, 0 = rest). Syncopated A harmonic minor bandoneón melody with chromatic leading tones.
const BANDONEON_MELODY: readonly number[] = [
  // Bar 1 (Am)
  69, 0, 72, 76, 0, 75, 76, 0,
  // Bar 2 (Am)
  74, 0, 72, 69, 0, 68, 69, 0,
  // Bar 3 (Dm)
  74, 0, 77, 81, 0, 80, 81, 0,
  // Bar 4 (Dm)
  79, 0, 77, 74, 0, 72, 74, 0,
  // Bar 5 (E7)
  76, 0, 75, 76, 71, 0, 74, 0,
  // Bar 6 (E7)
  72, 0, 71, 68, 0, 71, 76, 0,
  // Bar 7 (Am)
  81, 0, 79, 76, 0, 72, 69, 0,
  // Bar 8 (E7 turnaround with G# leading back to A)
  71, 0, 74, 72, 71, 0, 68, 0,
];

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function readBgmMutedPref(): boolean {
  try {
    if (typeof localStorage === 'undefined') {
      return false;
    }
    return localStorage.getItem(ROGUELIKE_BGM_MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeBgmMutedPref(muted: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ROGUELIKE_BGM_MUTED_KEY, muted ? '1' : '0');
    }
  } catch {
    // Tolerate Safari Private Mode and QuotaExceededError cleanly.
  }
}

function disconnectSafely(nodes: readonly AudioNodeLike[]): void {
  for (const node of nodes) {
    try {
      node.disconnect();
    } catch {
      // Ignore already-disconnected nodes.
    }
  }
}

/**
 * 100% procedural Web Audio API engine for Trucolatro:
 * - Adaptive 8-bit tango soundtrack (A harmonic minor, 3-3-2 marcato, lookahead scheduler)
 * - Combo- and multiplier-scaling SFX
 * Reuses SoundEngine's single unlocked AudioContext (critical for iOS Safari).
 */
export class RoguelikeAudioEngine {
  private readonly sound: SoundEngine;
  private bgmMuted: boolean;
  private mode: RoguelikeMusicMode = 'silent';
  private activeMode: Exclude<RoguelikeMusicMode, 'silent'> = 'table';
  private startedByGesture = false;
  private disposed = false;

  private ctx: AudioContextLike | null = null;
  private bgmSubBus: GainNodeLike | null = null;
  private bgmFilter: BiquadFilterNodeLike | null = null;
  private bgmDuckGain: GainNodeLike | null = null;
  private bgmMasterGain: GainNodeLike | null = null;
  private sfxMasterGain: GainNodeLike | null = null;
  private noiseBuffer: AudioBufferLike | null = null;

  private schedulerTimer: number | null = null;
  private fadeStopTimer: number | null = null;
  private duckTimer: number | null = null;
  private nextNoteTime = 0;
  private stepIndex = 0;

  public constructor(sound: SoundEngine) {
    this.sound = sound;
    this.bgmMuted = readBgmMutedPref();

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
  }

  public isBgmMuted(): boolean {
    return this.bgmMuted;
  }

  public setBgmMuted(muted: boolean): void {
    this.bgmMuted = muted;
    writeBgmMutedPref(muted);

    if (muted) {
      this.fadeOutAndStop(140);
    } else if (this.startedByGesture && this.mode !== 'silent') {
      this.ensureGraph();
      this.startSchedulerIfNeeded();
      this.applyModeMix(this.mode);
    }
  }

  public toggleBgmMute(): boolean {
    this.setBgmMuted(!this.bgmMuted);
    return this.bgmMuted;
  }

  /**
   * Unlocks the shared AudioContext inside an explicit user gesture and starts BGM.
   */
  public unlockAndStart(mode: RoguelikeMusicMode): void {
    if (this.disposed) {
      return;
    }
    this.startedByGesture = true;
    this.sound.unlock();
    this.ensureGraph();
    this.setMusicMode(mode);
  }

  public setMusicMode(mode: RoguelikeMusicMode): void {
    if (this.disposed) {
      return;
    }
    this.mode = mode;
    if (mode !== 'silent') {
      this.activeMode = mode;
    }

    if (!this.startedByGesture || this.bgmMuted) {
      if (mode === 'silent') {
        this.fadeOutAndStop(180);
      }
      return;
    }

    const ctx = this.ensureGraph();
    if (!ctx) {
      return;
    }

    if (mode === 'silent') {
      this.fadeOutAndStop(180);
      return;
    }

    this.clearFadeStopTimer();
    this.applyModeMix(mode);
    this.startSchedulerIfNeeded();
  }

  public duck(durationMs = 360): void {
    if (this.disposed || !this.ctx || !this.bgmDuckGain) {
      return;
    }
    const now = this.ctx.currentTime;
    const gainParam = this.bgmDuckGain.gain;
    try {
      gainParam.cancelScheduledValues?.(now);
      gainParam.setValueAtTime(Math.max(0.0001, gainParam.value), now);
      gainParam.linearRampToValueAtTime(DUCK_FACTOR, now + 0.03);
    } catch {
      gainParam.value = DUCK_FACTOR;
    }

    if (this.duckTimer !== null) {
      window.clearTimeout(this.duckTimer);
    }
    this.duckTimer = window.setTimeout(() => {
      this.duckTimer = null;
      if (this.disposed || !this.ctx || !this.bgmDuckGain) {
        return;
      }
      const recoverAt = this.ctx.currentTime;
      const g = this.bgmDuckGain.gain;
      try {
        g.cancelScheduledValues?.(recoverAt);
        g.setValueAtTime(Math.max(0.0001, g.value), recoverAt);
        g.linearRampToValueAtTime(1, recoverAt + 0.22);
      } catch {
        g.value = 1;
      }
    }, Math.max(80, Math.round(durationMs)));
  }

  private handleVisibilityChange = (): void => {
    if (this.disposed || typeof document === 'undefined') {
      return;
    }
    if (document.visibilityState === 'hidden') {
      this.stopScheduler();
    } else if (
      this.startedByGesture &&
      !this.bgmMuted &&
      this.mode !== 'silent'
    ) {
      const ctx = this.ensureGraph();
      if (ctx) {
        this.nextNoteTime = ctx.currentTime + 0.06;
        this.startSchedulerIfNeeded();
        this.applyModeMix(this.mode);
      }
    }
  };

  private ensureGraph(): AudioContextLike | null {
    const ctx = this.sound.ensureContext();
    if (!ctx || ctx.state === 'closed') {
      return null;
    }
    if (this.ctx === ctx && this.bgmMasterGain && this.sfxMasterGain) {
      return ctx;
    }

    this.disconnectBuses();
    this.ctx = ctx;

    try {
      const output: AudioNodeLike = this.sound.getMasterGain() ?? ctx.destination;

      const bgmSubBus = ctx.createGain();
      const bgmFilter = ctx.createBiquadFilter();
      const bgmDuckGain = ctx.createGain();
      const bgmMasterGain = ctx.createGain();
      const sfxMasterGain = ctx.createGain();

      bgmFilter.type = 'lowpass';
      bgmFilter.frequency.value = MODE_CONFIG[this.activeMode].filterHz;
      bgmFilter.Q.value = 0.7;

      bgmSubBus.gain.value = 1;
      bgmDuckGain.gain.value = 1;
      bgmMasterGain.gain.value = 0.0001;
      sfxMasterGain.gain.value = 1;

      bgmSubBus.connect(bgmFilter);
      bgmFilter.connect(bgmDuckGain);
      bgmDuckGain.connect(bgmMasterGain);
      bgmMasterGain.connect(output);
      sfxMasterGain.connect(output);

      this.bgmSubBus = bgmSubBus;
      this.bgmFilter = bgmFilter;
      this.bgmDuckGain = bgmDuckGain;
      this.bgmMasterGain = bgmMasterGain;
      this.sfxMasterGain = sfxMasterGain;
      this.noiseBuffer = this.buildNoiseBuffer(ctx);
      return ctx;
    } catch {
      this.disconnectBuses();
      return null;
    }
  }

  private buildNoiseBuffer(ctx: AudioContextLike): AudioBufferLike | null {
    try {
      const sampleRate = Math.max(8000, ctx.sampleRate || 44100);
      const length = Math.max(1, Math.floor(sampleRate * 0.12));
      const buffer = ctx.createBuffer(1, length, sampleRate);
      const data = buffer.getChannelData(0);
      let seed = 0x5f3759df;
      for (let i = 0; i < length; i += 1) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        data[i] = (seed / 4294967296) * 2 - 1;
      }
      return buffer;
    } catch {
      return null;
    }
  }

  private applyModeMix(mode: Exclude<RoguelikeMusicMode, 'silent'>): void {
    if (!this.ctx || !this.bgmFilter || !this.bgmMasterGain) {
      return;
    }
    const cfg = MODE_CONFIG[mode];
    const now = this.ctx.currentTime;
    try {
      this.bgmFilter.frequency.cancelScheduledValues?.(now);
      this.bgmFilter.frequency.setValueAtTime(
        Math.max(120, this.bgmFilter.frequency.value),
        now,
      );
      this.bgmFilter.frequency.linearRampToValueAtTime(cfg.filterHz, now + 0.24);

      this.bgmMasterGain.gain.cancelScheduledValues?.(now);
      this.bgmMasterGain.gain.setValueAtTime(
        Math.max(0.0001, this.bgmMasterGain.gain.value),
        now,
      );
      this.bgmMasterGain.gain.linearRampToValueAtTime(BGM_MASTER_GAIN, now + 0.18);
    } catch {
      this.bgmFilter.frequency.value = cfg.filterHz;
      this.bgmMasterGain.gain.value = BGM_MASTER_GAIN;
    }
  }

  private clearFadeStopTimer(): void {
    if (this.fadeStopTimer !== null) {
      window.clearTimeout(this.fadeStopTimer);
      this.fadeStopTimer = null;
    }
  }

  private fadeOutAndStop(fadeMs: number): void {
    this.clearFadeStopTimer();
    if (!this.ctx || !this.bgmMasterGain) {
      this.stopScheduler();
      return;
    }
    const now = this.ctx.currentTime;
    const sec = Math.max(0.05, fadeMs / 1000);
    try {
      this.bgmMasterGain.gain.cancelScheduledValues?.(now);
      this.bgmMasterGain.gain.setValueAtTime(
        Math.max(0.0001, this.bgmMasterGain.gain.value),
        now,
      );
      this.bgmMasterGain.gain.linearRampToValueAtTime(0.0001, now + sec);
    } catch {
      this.bgmMasterGain.gain.value = 0.0001;
    }
    this.fadeStopTimer = window.setTimeout(() => {
      this.fadeStopTimer = null;
      this.stopScheduler();
    }, fadeMs + 20);
  }

  private startSchedulerIfNeeded(): void {
    if (this.schedulerTimer !== null || this.disposed || !this.ctx) {
      return;
    }
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return;
    }
    this.nextNoteTime = this.ctx.currentTime + 0.04;
    this.schedulerTimer = window.setInterval(() => {
      this.tickScheduler();
    }, LOOKAHEAD_MS);
  }

  private stopScheduler(): void {
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private tickScheduler(): void {
    if (
      this.disposed ||
      this.bgmMuted ||
      this.mode === 'silent' ||
      !this.ctx ||
      !this.bgmSubBus
    ) {
      return;
    }
    if (this.ctx.state !== 'running') {
      return;
    }

    const cfg = MODE_CONFIG[this.mode];
    const eighthSec = 60 / cfg.bpm / 2;

    if (this.nextNoteTime < this.ctx.currentTime - 0.15) {
      this.nextNoteTime = this.ctx.currentTime + 0.03;
    }

    while (this.nextNoteTime < this.ctx.currentTime + SCHEDULE_AHEAD_SEC) {
      this.scheduleStep(this.stepIndex, this.nextNoteTime, eighthSec, cfg);
      this.nextNoteTime += eighthSec;
      this.stepIndex = (this.stepIndex + 1) % TOTAL_STEPS;
    }
  }

  private scheduleStep(
    step: number,
    time: number,
    eighthSec: number,
    cfg: (typeof MODE_CONFIG)[Exclude<RoguelikeMusicMode, 'silent'>],
  ): void {
    const ctx = this.ctx;
    const bus = this.bgmSubBus;
    if (!ctx || !bus) {
      return;
    }
    const barIdx = Math.floor(step / 8);
    const stepInBar = step % 8;
    const chord = BAR_CHORDS[barIdx] ?? 'Am';

    // 1. Contrabajo marcato on 3-3-2 accents (eighth-notes 1, 4, 7 -> indices 0, 3, 6)
    const bassRoots = CHORD_BASS_ROOTS[chord];
    if (stepInBar === 0 || stepInBar === 3 || stepInBar === 6) {
      const midi =
        stepInBar === 0 ? bassRoots[0] : stepInBar === 3 ? bassRoots[1] : bassRoots[2];
      this.playVoice(
        ctx,
        bus,
        time,
        midiToHz(midi),
        eighthSec * 1.15,
        'triangle',
        stepInBar === 0 ? 0.56 : 0.44,
      );
      // 4. Subtle chiptune percussion on 3-3-2 accents
      this.playNoise(
        ctx,
        bus,
        time,
        0.028,
        stepInBar === 0 ? 2200 : 2900,
        stepInBar === 0 ? 0.16 : 0.1,
      );
    }

    // 2. Bandoneón 8-bit melody (square through dedicated 1800 Hz lowpass + slight detune)
    const melodyMidi = BANDONEON_MELODY[step] ?? 0;
    if (melodyMidi > 0) {
      const accent = stepInBar === 0 || stepInBar === 3 || stepInBar === 6 ? 1.08 : 0.9;
      this.playFilteredSquare(
        ctx,
        bus,
        time,
        midiToHz(melodyMidi),
        eighthSec * 1.45,
        1800,
        0.24 * cfg.melodyGain * accent,
        stepInBar % 2 === 0 ? 5 : -4,
      );
    }

    // 3. Staccato off-beat accompaniment chord dyads
    if (stepInBar === 2 || stepInBar === 5 || stepInBar === 7) {
      const voicing = CHORD_VOICINGS[chord];
      const gain = 0.095 * cfg.chordGain;
      this.playFilteredSquare(
        ctx,
        bus,
        time,
        midiToHz(voicing[0]),
        eighthSec * 0.42,
        1200,
        gain,
        0,
      );
      this.playFilteredSquare(
        ctx,
        bus,
        time,
        midiToHz(voicing[1]),
        eighthSec * 0.42,
        1200,
        gain * 0.85,
        0,
      );
    }

    // 5. Boss tension layer: soft high 16th-note harmonic-minor arpeggio
    if (cfg.bossArp) {
      const arp = BOSS_ARP_NOTES[chord];
      const n0 = arp[stepInBar % arp.length]!;
      const n1 = arp[(stepInBar + 1) % arp.length]!;
      this.playVoice(ctx, bus, time, midiToHz(n0), eighthSec * 0.44, 'triangle', 0.13);
      this.playVoice(
        ctx,
        bus,
        time + eighthSec * 0.5,
        midiToHz(n1),
        eighthSec * 0.4,
        'triangle',
        0.1,
      );
    }
  }

  private playVoice(
    ctx: AudioContextLike,
    dest: AudioNodeLike,
    startTime: number,
    freq: number,
    duration: number,
    type: OscillatorType,
    peakGain: number,
    endFreq?: number,
  ): void {
    try {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, startTime);
      if (endFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(
          Math.max(20, endFreq),
          startTime + duration,
        );
      }

      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(peakGain, startTime + 0.008);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

      osc.connect(env);
      env.connect(dest);
      osc.onended = () => disconnectSafely([osc, env]);

      osc.start(startTime);
      osc.stop(startTime + duration + 0.015);
    } catch {
      // Tolerate scheduling errors cleanly.
    }
  }

  private playFilteredSquare(
    ctx: AudioContextLike,
    dest: AudioNodeLike,
    startTime: number,
    freq: number,
    duration: number,
    filterHz: number,
    peakGain: number,
    detuneCents: number,
  ): void {
    try {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const env = ctx.createGain();

      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, startTime);
      if (osc.detune && detuneCents !== 0) {
        osc.detune.setValueAtTime(detuneCents, startTime);
      }

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(filterHz, startTime);
      filter.Q.setValueAtTime(0.8, startTime);

      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(peakGain, startTime + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

      osc.connect(filter);
      filter.connect(env);
      env.connect(dest);
      osc.onended = () => disconnectSafely([osc, filter, env]);

      osc.start(startTime);
      osc.stop(startTime + duration + 0.015);
    } catch {
      // Tolerate scheduling errors cleanly.
    }
  }

  private playNoise(
    ctx: AudioContextLike,
    dest: AudioNodeLike,
    startTime: number,
    duration: number,
    filterHz: number,
    peakGain: number,
  ): void {
    if (!this.noiseBuffer) {
      return;
    }
    try {
      const src = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const env = ctx.createGain();

      src.buffer = this.noiseBuffer;
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(filterHz, startTime);
      filter.Q.setValueAtTime(1.8, startTime);

      env.gain.setValueAtTime(peakGain, startTime);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

      src.connect(filter);
      filter.connect(env);
      env.connect(dest);
      src.onended = () => disconnectSafely([src, filter, env]);

      src.start(startTime);
      src.stop(startTime + duration + 0.01);
    } catch {
      // Tolerate noise scheduling errors.
    }
  }

  private getSfxTarget(): { readonly ctx: AudioContextLike; readonly dest: AudioNodeLike } | null {
    if (this.disposed || this.sound.isMuted()) {
      return null;
    }
    const ctx = this.ensureGraph();
    if (!ctx || !this.sfxMasterGain || ctx.state !== 'running') {
      return null;
    }
    return { ctx, dest: this.sfxMasterGain };
  }

  // --- Scalable Trucolatro SFX ---

  /**
   * Bright chiptune ping ascending +1 semitone per comboStep (capped at +18).
   */
  public playTantosHit(comboStep: number): void {
    const t = this.getSfxTarget();
    if (!t) return;
    const semi = Math.max(0, Math.min(18, Math.floor(comboStep)));
    const freq = midiToHz(69 + semi); // A4 ascending
    const now = t.ctx.currentTime;
    this.playFilteredSquare(t.ctx, t.dest, now, freq, 0.075, 2400, 0.14, 0);
    this.playVoice(t.ctx, t.dest, now, freq * 2, 0.06, 'sine', 0.08);
  }

  /**
   * Warm harmonic hit (root + fifth + octave) scaling pitch & brightness.
   */
  public playAddMultiHit(comboStep: number, currentMulti: number): void {
    const t = this.getSfxTarget();
    if (!t) return;
    const semi = Math.max(0, Math.min(16, Math.floor(comboStep)));
    const rootMidi = 64 + semi; // E4 ascending
    const cutoff = Math.min(4800, 1500 + currentMulti * 95);
    const now = t.ctx.currentTime;
    this.playFilteredSquare(t.ctx, t.dest, now, midiToHz(rootMidi), 0.12, cutoff, 0.13, 0);
    this.playVoice(t.ctx, t.dest, now + 0.015, midiToHz(rootMidi + 7), 0.11, 'triangle', 0.12);
    this.playVoice(t.ctx, t.dest, now + 0.03, midiToHz(rootMidi + 12), 0.14, 'sine', 0.09);
  }

  /**
   * Signature multiplier impact scaled across 3 tiers (resultingMulti & factor).
   */
  public playXMultiHit(
    factor: number,
    resultingMulti: number,
    comboStep: number,
  ): void {
    const t = this.getSfxTarget();
    if (!t) return;
    const now = t.ctx.currentTime;
    const baseMidi = 69 + Math.max(0, Math.min(7, Math.floor(comboStep / 2)));

    // Sub punch on every xMulti
    this.playVoice(t.ctx, t.dest, now, 110, 0.14, 'sine', 0.28, 45);

    const isTier3 = resultingMulti >= 25 || factor >= 2.5;
    const isTier2 = !isTier3 && resultingMulti >= 10;

    if (isTier3) {
      this.duck(450);
      const chord = [baseMidi, baseMidi + 4, baseMidi + 7, baseMidi + 11, baseMidi + 12];
      chord.forEach((m, i) => {
        this.playFilteredSquare(
          t.ctx,
          t.dest,
          now + i * 0.032,
          midiToHz(m),
          0.24,
          4400,
          0.14,
          i % 2 === 0 ? 4 : -4,
        );
      });
      this.playVoice(t.ctx, t.dest, now + 0.14, midiToHz(baseMidi + 24), 0.26, 'sine', 0.13);
      return;
    }

    if (isTier2) {
      const notes = [baseMidi, baseMidi + 4, baseMidi + 7, baseMidi + 12];
      notes.forEach((m, i) => {
        this.playFilteredSquare(
          t.ctx,
          t.dest,
          now + i * 0.034,
          midiToHz(m),
          0.16,
          3600,
          0.13,
          0,
        );
      });
      this.playVoice(t.ctx, t.dest, now + 0.11, midiToHz(baseMidi + 19), 0.16, 'sine', 0.1);
      return;
    }

    const notes = [baseMidi, baseMidi + 3, baseMidi + 7];
    notes.forEach((m, i) => {
      this.playFilteredSquare(
        t.ctx,
        t.dest,
        now + i * 0.036,
        midiToHz(m),
        0.13,
        2800,
        0.12,
        0,
      );
    });
  }

  /**
   * Classic crisp 8-bit coin (B5 -> E6).
   */
  public playGoldSeal(): void {
    const t = this.getSfxTarget();
    if (!t) return;
    const now = t.ctx.currentTime;
    this.playFilteredSquare(t.ctx, t.dest, now, midiToHz(83), 0.06, 3800, 0.12, 0);
    this.playFilteredSquare(t.ctx, t.dest, now + 0.055, midiToHz(88), 0.14, 4200, 0.14, 0);
  }

  /**
   * Quick double ascending metallic spark before MARKED retrigger.
   */
  public playMarkedRetrigger(): void {
    const t = this.getSfxTarget();
    if (!t) return;
    const now = t.ctx.currentTime;
    this.playVoice(t.ctx, t.dest, now, midiToHz(81), 0.055, 'triangle', 0.14, midiToHz(88));
    this.playNoise(t.ctx, t.dest, now, 0.035, 3600, 0.12);
    this.playVoice(t.ctx, t.dest, now + 0.065, midiToHz(86), 0.07, 'triangle', 0.16, midiToHz(93));
  }

  /**
   * Final scoreboard impact scaled to handScore / stageTarget ratio.
   */
  public playScoreImpact(handScore: number, stageTarget: number): void {
    const t = this.getSfxTarget();
    if (!t) return;
    const now = t.ctx.currentTime;
    const ratio = stageTarget > 0 ? handScore / stageTarget : 0;

    if (handScore <= 0) {
      this.playVoice(t.ctx, t.dest, now, 180, 0.18, 'triangle', 0.14, 90);
      return;
    }

    if (ratio >= 0.5) {
      this.duck(460);
      this.playVoice(t.ctx, t.dest, now, 118, 0.22, 'sine', 0.3, 48);
      const chord = [57, 64, 69, 72, 76]; // Am full triumphant chord
      chord.forEach((m, i) => {
        this.playFilteredSquare(t.ctx, t.dest, now + i * 0.025, midiToHz(m), 0.34, 3800, 0.11, 0);
      });
      this.playNoise(t.ctx, t.dest, now, 0.055, 2200, 0.15);
      return;
    }

    if (ratio >= 0.2) {
      this.playVoice(t.ctx, t.dest, now, 130, 0.14, 'sine', 0.22, 62);
      this.playFilteredSquare(t.ctx, t.dest, now, midiToHz(69), 0.16, 2600, 0.12, 0);
      this.playVoice(t.ctx, t.dest, now + 0.04, midiToHz(76), 0.18, 'triangle', 0.14);
      return;
    }

    this.playVoice(t.ctx, t.dest, now, 155, 0.09, 'sine', 0.15, 92);
    this.playVoice(t.ctx, t.dest, now + 0.02, midiToHz(69), 0.1, 'triangle', 0.1);
  }

  /**
   * Cantar Truco stingers: tense E7 armed, golden fanfare success, chromatic drop fail.
   */
  public playCantarTruco(outcome: 'armed' | 'success' | 'fail'): void {
    const t = this.getSfxTarget();
    if (!t) return;
    const now = t.ctx.currentTime;

    if (outcome === 'armed') {
      this.duck(280);
      const notes = [64, 68, 71, 74]; // E7 tension
      notes.forEach((m, i) => {
        this.playFilteredSquare(t.ctx, t.dest, now + i * 0.04, midiToHz(m), 0.18, 2800, 0.12, 0);
      });
      return;
    }

    if (outcome === 'success') {
      this.duck(500);
      const fanfare = [69, 73, 76, 81];
      fanfare.forEach((m, i) => {
        this.playFilteredSquare(
          t.ctx,
          t.dest,
          now + i * 0.055,
          midiToHz(m),
          i === fanfare.length - 1 ? 0.34 : 0.14,
          4200,
          0.14,
          0,
        );
      });
      this.playVoice(t.ctx, t.dest, now + 0.165, midiToHz(93), 0.3, 'sine', 0.1);
      return;
    }

    // Descending chromatic 8-bit fall
    const fall = [64, 63, 62, 60, 57];
    fall.forEach((m, i) => {
      this.playFilteredSquare(t.ctx, t.dest, now + i * 0.055, midiToHz(m), 0.14, 1500, 0.13, -6);
    });
  }

  /**
   * Triumphant 8-bit tango cadence (E7 -> Am) for stage clear.
   */
  public playStageClear(): void {
    const t = this.getSfxTarget();
    if (!t) return;
    this.duck(750);
    const now = t.ctx.currentTime;
    const e7 = [64, 68, 71, 74];
    e7.forEach((m, i) => {
      this.playFilteredSquare(t.ctx, t.dest, now + i * 0.055, midiToHz(m), 0.16, 3200, 0.11, 0);
    });
    const am = [69, 72, 76, 81];
    am.forEach((m, i) => {
      this.playFilteredSquare(t.ctx, t.dest, now + 0.28 + i * 0.035, midiToHz(m), 0.42, 3800, 0.13, 0);
    });
    this.playVoice(t.ctx, t.dest, now + 0.28, midiToHz(45), 0.46, 'triangle', 0.24);
  }

  /**
   * Grand tango finale for Mesa 6 conquest.
   */
  public playRunVictory(): void {
    const t = this.getSfxTarget();
    if (!t) return;
    this.duck(1100);
    const now = t.ctx.currentTime;
    const phrase = [68, 71, 74, 76, 80, 81];
    phrase.forEach((m, i) => {
      this.playFilteredSquare(
        t.ctx,
        t.dest,
        now + i * 0.075,
        midiToHz(m),
        i === phrase.length - 1 ? 0.6 : 0.18,
        4200,
        0.13,
        0,
      );
    });
    const finalChord = [57, 69, 72, 76, 81];
    finalChord.forEach((m) => {
      this.playVoice(t.ctx, t.dest, now + 0.48, midiToHz(m), 0.65, 'triangle', 0.11);
    });
  }

  /**
   * Brisk shop cash/chip chime.
   */
  public playShopBuy(): void {
    const t = this.getSfxTarget();
    if (!t) return;
    const now = t.ctx.currentTime;
    this.playFilteredSquare(t.ctx, t.dest, now, midiToHz(76), 0.055, 3600, 0.12, 0);
    this.playFilteredSquare(t.ctx, t.dest, now + 0.05, midiToHz(81), 0.11, 4000, 0.13, 0);
  }

  /**
   * Quick shuffle flutter for shop reroll.
   */
  public playShopReroll(): void {
    const t = this.getSfxTarget();
    if (!t) return;
    const now = t.ctx.currentTime;
    for (let i = 0; i < 4; i += 1) {
      this.playNoise(t.ctx, t.dest, now + i * 0.04, 0.03, 1600 + i * 280, 0.14);
    }
  }

  private disconnectBuses(): void {
    const nodes: AudioNodeLike[] = [];
    if (this.bgmSubBus) nodes.push(this.bgmSubBus);
    if (this.bgmFilter) nodes.push(this.bgmFilter);
    if (this.bgmDuckGain) nodes.push(this.bgmDuckGain);
    if (this.bgmMasterGain) nodes.push(this.bgmMasterGain);
    if (this.sfxMasterGain) nodes.push(this.sfxMasterGain);
    disconnectSafely(nodes);
    this.bgmSubBus = null;
    this.bgmFilter = null;
    this.bgmDuckGain = null;
    this.bgmMasterGain = null;
    this.sfxMasterGain = null;
    this.noiseBuffer = null;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.stopScheduler();
    this.clearFadeStopTimer();
    if (this.duckTimer !== null) {
      window.clearTimeout(this.duckTimer);
      this.duckTimer = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.disconnectBuses();
    this.ctx = null;
  }
}
