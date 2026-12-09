import {
  normalizeWaveform,
  sanitizeAudioMime,
  uint8ArrayToBase64,
  VOICE_NOTE_MAX_BYTES,
  VOICE_NOTE_MAX_DURATION_MS,
  VOICE_NOTE_MIN_DURATION_MS,
} from '../transport/comms-protocol.js';

export interface RecordedVoiceNote {
  readonly blob: Blob;
  readonly base64: string;
  readonly mimeType: string;
  readonly durationMs: number;
  readonly sizeBytes: number;
  readonly waveform: readonly number[];
}

export interface RecorderCallbacks {
  readonly onTick: (elapsedMs: number, bars: readonly number[]) => void;
  readonly onAutoStop: (note: RecordedVoiceNote) => void;
  readonly onError: (message: string) => void;
}

const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
] as const;

export function isVoiceNoteRecordingSupported(): boolean {
  if (typeof navigator === 'undefined' || typeof MediaRecorder === 'undefined') {
    return false;
  }
  return typeof navigator.mediaDevices?.getUserMedia === 'function';
}

export function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  for (const candidate of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore MIME check errors on older WebKit builds
    }
  }
  return '';
}

export class OnlineAudioRecorder {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private rawSamples: number[] = [];
  private startedAtMs = 0;
  private selectedMimeType = '';
  private callbacks: RecorderCallbacks | null = null;
  private tickTimerId: number | null = null;
  private maxTimerId: number | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserData: Uint8Array<ArrayBuffer> | null = null;
  private active = false;
  private canceled = false;
  private stopPromise: Promise<RecordedVoiceNote> | null = null;

  public isRecording(): boolean {
    return this.active;
  }

  public async start(callbacks: RecorderCallbacks): Promise<void> {
    if (this.active) {
      return;
    }
    if (!isVoiceNoteRecordingSupported()) {
      throw new Error('Tu navegador no soporta grabación de notas de audio.');
    }

    this.cleanupMedia();
    this.canceled = false;
    this.chunks = [];
    this.rawSamples = [];
    this.callbacks = callbacks;

    // Create AudioContext synchronously within the user gesture stack (iOS/Safari rule)
    let ctx: AudioContext | null = null;
    try {
      const g = globalThis as unknown as {
        AudioContext?: new () => AudioContext;
        webkitAudioContext?: new () => AudioContext;
      };
      const Ctor = g.AudioContext ?? g.webkitAudioContext;
      if (Ctor) {
        ctx = new Ctor();
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => undefined);
        }
      }
    } catch {
      ctx = null;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      if (ctx) {
        void ctx.close().catch(() => undefined);
      }
      const domErr = err as { name?: string } | null;
      if (domErr?.name === 'NotAllowedError' || domErr?.name === 'PermissionDeniedError') {
        throw new Error('Permiso de micrófono denegado. Habilitalo para enviar audios.');
      }
      if (domErr?.name === 'NotFoundError' || domErr?.name === 'DevicesNotFoundError') {
        throw new Error('No se detectó ningún micrófono disponible.');
      }
      throw new Error('No se pudo acceder al micrófono.');
    }

    if (this.canceled) {
      stream.getTracks().forEach((t) => t.stop());
      if (ctx) {
        void ctx.close().catch(() => undefined);
      }
      return;
    }

    this.stream = stream;
    this.audioCtx = ctx;
    this.selectedMimeType = pickSupportedAudioMimeType();

    const recorder = this.createMediaRecorder(stream, this.selectedMimeType);
    this.recorder = recorder;
    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };

    if (ctx) {
      try {
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        this.analyser = analyser;
        this.analyserData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      } catch {
        this.analyser = null;
        this.analyserData = null;
      }
    }

    this.startedAtMs = Date.now();
    this.active = true;
    try {
      recorder.start(250);
    } catch {
      recorder.start();
    }

    this.tickTimerId = window.setInterval(() => {
      if (!this.active) {
        return;
      }
      const elapsedMs = Math.max(0, Date.now() - this.startedAtMs);
      const level = this.sampleMicLevel(elapsedMs);
      this.rawSamples.push(level);
      const recent = normalizeWaveform(this.rawSamples.slice(-16), 12);
      this.callbacks?.onTick(elapsedMs, recent);
    }, 120);

    this.maxTimerId = window.setTimeout(() => {
      if (!this.active) {
        return;
      }
      void this.stopAndExport()
        .then((note) => {
          this.callbacks?.onAutoStop(note);
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : 'No se pudo completar la nota de audio.';
          this.callbacks?.onError(msg);
        });
    }, VOICE_NOTE_MAX_DURATION_MS);
  }

  public async stopAndExport(): Promise<RecordedVoiceNote> {
    if (this.stopPromise) {
      return this.stopPromise;
    }
    const recorder = this.recorder;
    if (!this.active || !recorder) {
      throw new Error('No hay una grabación activa.');
    }

    const durationMs = Math.max(0, Date.now() - this.startedAtMs);
    const samplesSnapshot = [...this.rawSamples];
    const fallbackMime = recorder.mimeType || this.selectedMimeType || 'audio/webm';
    this.active = false;
    this.clearTimers();

    const executeStop = async (): Promise<RecordedVoiceNote> => {
      try {
        if (recorder.state !== 'inactive') {
          await new Promise<void>((resolve) => {
            let settled = false;
            const finish = (): void => {
              if (!settled) {
                settled = true;
                resolve();
              }
            };
            recorder.addEventListener('stop', finish, { once: true });
            recorder.addEventListener('error', finish, { once: true });
            try {
              if (typeof recorder.requestData === 'function') {
                recorder.requestData();
              }
            } catch {
              // Some Safari builds disallow requestData before stop
            }
            try {
              recorder.stop();
            } catch {
              finish();
            }
            window.setTimeout(finish, 1200);
          });
        }

        if (this.canceled) {
          throw new Error('Grabación cancelada.');
        }

        const rawType = this.chunks.find((c) => c.type)?.type || fallbackMime;
        const sanitizedMime = sanitizeAudioMime(rawType) ?? 'audio/webm';
        const blob = new Blob(this.chunks, { type: sanitizedMime });
        if (durationMs < VOICE_NOTE_MIN_DURATION_MS || blob.size === 0) {
          throw new Error('Mantené el audio al menos medio segundo para enviarlo.');
        }
        if (blob.size > VOICE_NOTE_MAX_BYTES) {
          throw new Error('La nota de audio superó el límite de 384 KB.');
        }

        const buffer = await blob.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        const base64 = uint8ArrayToBase64(bytes);
        const waveform = normalizeWaveform(samplesSnapshot, 20);

        return {
          blob,
          base64,
          mimeType: sanitizedMime,
          durationMs: Math.min(VOICE_NOTE_MAX_DURATION_MS, Math.max(VOICE_NOTE_MIN_DURATION_MS, Math.round(durationMs))),
          sizeBytes: blob.size,
          waveform,
        };
      } finally {
        this.cleanupMedia();
        this.stopPromise = null;
      }
    };

    this.stopPromise = executeStop();
    return this.stopPromise;
  }

  public cancel(): void {
    this.canceled = true;
    this.active = false;
    this.clearTimers();
    const rec = this.recorder;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // Ignore stop failure during cancel
      }
    }
    this.cleanupMedia();
  }

  public dispose(): void {
    this.cancel();
    this.callbacks = null;
  }

  private createMediaRecorder(stream: MediaStream, preferredMime: string): MediaRecorder {
    if (preferredMime) {
      try {
        return new MediaRecorder(stream, {
          mimeType: preferredMime,
          audioBitsPerSecond: 24_000,
        });
      } catch {
        try {
          return new MediaRecorder(stream, { mimeType: preferredMime });
        } catch {
          // Fall through to default MediaRecorder constructor
        }
      }
    }
    try {
      return new MediaRecorder(stream, { audioBitsPerSecond: 24_000 });
    } catch {
      return new MediaRecorder(stream);
    }
  }

  private sampleMicLevel(elapsedMs: number): number {
    if (this.analyser && this.analyserData) {
      try {
        this.analyser.getByteTimeDomainData(this.analyserData);
        let sumSq = 0;
        for (let i = 0; i < this.analyserData.length; i += 1) {
          const centered = ((this.analyserData[i] ?? 128) - 128) / 128;
          sumSq += centered * centered;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, this.analyserData.length));
        return Math.max(0.05, Math.min(1, rms * 3.4));
      } catch {
        // Fallback pulse when analyser fails
      }
    }
    return 0.25 + 0.25 * Math.abs(Math.sin(elapsedMs / 160));
  }

  private clearTimers(): void {
    if (this.tickTimerId !== null) {
      window.clearInterval(this.tickTimerId);
      this.tickTimerId = null;
    }
    if (this.maxTimerId !== null) {
      window.clearTimeout(this.maxTimerId);
      this.maxTimerId = null;
    }
  }

  private cleanupMedia(): void {
    this.clearTimers();
    if (this.stream) {
      this.stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      this.stream = null;
    }
    if (this.audioCtx) {
      const ctx = this.audioCtx;
      this.audioCtx = null;
      try {
        void ctx.close().catch(() => undefined);
      } catch {
        // Ignore close errors
      }
    }
    this.analyser = null;
    this.analyserData = null;
    this.recorder = null;
    this.chunks = [];
  }
}
