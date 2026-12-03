import { Action, PlayerObservation } from '../engine/index.js';
import { trimPublicAiEvents } from './public-meta.js';
import {
  AiAgent,
  AiAgentConfig,
  AiRuntimeMode,
  AiWorkerRequest,
  AiWorkerResponse,
  PublicAiEvent,
  TeamSignalId,
} from './types.js';

export interface AiDecisionResult {
  readonly action: Action;
  readonly elapsedMs: number;
  readonly runtime: AiRuntimeMode;
}

interface PendingRequest {
  readonly requestId: number;
  readonly observation: PlayerObservation;
  readonly config: AiAgentConfig;
  readonly matchHistoryEvents: readonly PublicAiEvent[];
  readonly seed: number;
  readonly partnerSignals?: readonly TeamSignalId[];
  readonly timeoutId: number;
  readonly resolve: (result: AiDecisionResult | null) => void;
}

const WORKER_TIMEOUT_MS = 2500;
const MAX_CONSECUTIVE_WORKER_ERRORS = 2;

/**
 * Manages the dedicated AI Web Worker with clean request cancellation,
 * timeout recovery (recreating a clean Worker), event trimming, and dynamic
 * code-split fallback when Worker is unavailable.
 */
export class AiWorkerClient {
  private worker: Worker | null = null;
  private runtimeMode: AiRuntimeMode = 'fallback';
  private workerSupported = true;
  private consecutiveWorkerErrors = 0;
  private nextRequestId = 1;
  private cancelGeneration = 0;
  private pending: PendingRequest | null = null;

  private fallbackModulePromise: Promise<typeof import('./agent.js')> | null = null;
  private readonly fallbackAgentCache = new Map<string, AiAgent>();

  public constructor() {
    this.initWorker();
  }

  private initWorker(): void {
    if (typeof Worker === 'undefined') {
      this.workerSupported = false;
      this.runtimeMode = 'fallback';
      this.worker = null;
      return;
    }

    try {
      const worker = new Worker(new URL('./ai.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (event: MessageEvent<AiWorkerResponse>): void => {
        this.handleWorkerMessage(event.data);
      };
      worker.onerror = (): void => {
        this.handleWorkerError();
      };
      this.worker = worker;
      this.runtimeMode = 'worker';
    } catch {
      this.workerSupported = false;
      this.worker = null;
      this.runtimeMode = 'fallback';
    }
  }

  private terminateWorker(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  private recreateWorker(): void {
    this.terminateWorker();
    if (!this.workerSupported) {
      this.runtimeMode = 'fallback';
      return;
    }
    this.initWorker();
  }

  public getRuntimeMode(): AiRuntimeMode {
    return this.runtimeMode;
  }

  private async getOrCreateFallbackAgent(config: AiAgentConfig): Promise<AiAgent> {
    const key = `${config.difficulty}:${config.personality}`;
    const cached = this.fallbackAgentCache.get(key);
    if (cached) {
      return cached;
    }
    if (!this.fallbackModulePromise) {
      this.fallbackModulePromise = import('./agent.js');
    }
    const mod = await this.fallbackModulePromise;
    let agent = this.fallbackAgentCache.get(key);
    if (!agent) {
      agent = mod.createAiAgent(config);
      this.fallbackAgentCache.set(key, agent);
    }
    return agent;
  }

  private async runAsyncFallback(
    observation: PlayerObservation,
    config: AiAgentConfig,
    matchHistoryEvents: readonly PublicAiEvent[],
    seed: number,
    partnerSignals: readonly TeamSignalId[] | undefined,
    generation: number,
  ): Promise<AiDecisionResult | null> {
    const agent = await this.getOrCreateFallbackAgent(config);
    if (generation !== this.cancelGeneration) {
      return null;
    }
    const t0 = performance.now();
    const action = agent.decide(observation, { seed, matchHistoryEvents, partnerSignals });
    const elapsedMs = performance.now() - t0;
    return { action, elapsedMs, runtime: 'fallback' };
  }

  private resolvePendingWithFallback(req: PendingRequest): void {
    const gen = this.cancelGeneration;
    void this.runAsyncFallback(
      req.observation,
      req.config,
      req.matchHistoryEvents,
      req.seed,
      req.partnerSignals,
      gen,
    )
      .then((res) => req.resolve(res))
      .catch(() => req.resolve(null));
  }

  private handleWorkerMessage(response: AiWorkerResponse): void {
    const req = this.pending;
    if (!req || response.requestId !== req.requestId) {
      return;
    }

    globalThis.clearTimeout(req.timeoutId);
    this.pending = null;

    if (response.type === 'DECISION') {
      this.consecutiveWorkerErrors = 0;
      req.resolve({
        action: response.action,
        elapsedMs: response.elapsedMs,
        runtime: 'worker',
      });
      return;
    }

    this.resolvePendingWithFallback(req);
  }

  private handleWorkerTimeout(): void {
    const req = this.pending;
    this.pending = null;
    // Recreate a clean Worker for subsequent turns instead of permanently degrading to main thread.
    this.recreateWorker();

    if (req) {
      globalThis.clearTimeout(req.timeoutId);
      this.resolvePendingWithFallback(req);
    }
  }

  private handleWorkerError(): void {
    const req = this.pending;
    this.pending = null;
    this.consecutiveWorkerErrors += 1;

    if (this.consecutiveWorkerErrors < MAX_CONSECUTIVE_WORKER_ERRORS) {
      this.recreateWorker();
    } else {
      this.terminateWorker();
      this.runtimeMode = 'fallback';
    }

    if (req) {
      globalThis.clearTimeout(req.timeoutId);
      this.resolvePendingWithFallback(req);
    }
  }

  public cancelPending(recreateIfBusy = true): void {
    this.cancelGeneration += 1;
    if (this.pending) {
      globalThis.clearTimeout(this.pending.timeoutId);
      const resolve = this.pending.resolve;
      this.pending = null;
      resolve(null);
      if (recreateIfBusy && this.workerSupported) {
        this.recreateWorker();
      }
    }
  }

  public decide(
    observation: PlayerObservation,
    config: AiAgentConfig,
    matchHistoryEvents: readonly PublicAiEvent[],
    seed: number,
    partnerSignals?: readonly TeamSignalId[],
  ): Promise<AiDecisionResult | null> {
    this.cancelPending(true);
    const trimmedEvents = trimPublicAiEvents(matchHistoryEvents);

    if (!this.worker || this.runtimeMode === 'fallback') {
      const gen = this.cancelGeneration;
      return this.runAsyncFallback(
        observation,
        config,
        trimmedEvents,
        seed,
        partnerSignals,
        gen,
      );
    }

    const requestId = this.nextRequestId;
    this.nextRequestId += 1;

    return new Promise<AiDecisionResult | null>((resolve) => {
      const timeoutId = globalThis.setTimeout(() => {
        if (this.pending?.requestId === requestId) {
          this.handleWorkerTimeout();
        }
      }, WORKER_TIMEOUT_MS);

      this.pending = {
        requestId,
        observation,
        config,
        matchHistoryEvents: trimmedEvents,
        seed,
        partnerSignals,
        timeoutId,
        resolve,
      };

      const message: AiWorkerRequest = {
        type: 'DECIDE',
        requestId,
        observation,
        config,
        matchHistoryEvents: trimmedEvents,
        seed,
        partnerSignals,
      };

      try {
        this.worker!.postMessage(message);
      } catch {
        this.handleWorkerError();
      }
    });
  }

  public dispose(): void {
    this.cancelPending(false);
    this.terminateWorker();
  }
}
