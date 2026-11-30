import { Action, PlayerObservation } from '../engine/index.js';
import { createAiAgent } from './agent.js';
import {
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

/**
 * Manages the dedicated AI Web Worker with clean request cancellation,
 * timeout safety, and synchronous fallback if Worker is unavailable.
 */
export class AiWorkerClient {
  private worker: Worker | null = null;
  private runtimeMode: AiRuntimeMode = 'fallback';
  private nextRequestId = 1;
  private pending: PendingRequest | null = null;

  public constructor() {
    this.initWorker();
  }

  private initWorker(): void {
    if (typeof Worker === 'undefined') {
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
        this.fallbackCurrentPending();
      };
      this.worker = worker;
      this.runtimeMode = 'worker';
    } catch {
      this.worker = null;
      this.runtimeMode = 'fallback';
    }
  }

  public getRuntimeMode(): AiRuntimeMode {
    return this.runtimeMode;
  }

  private handleWorkerMessage(response: AiWorkerResponse): void {
    const req = this.pending;
    if (!req || response.requestId !== req.requestId) {
      return;
    }

    globalThis.clearTimeout(req.timeoutId);
    this.pending = null;

    if (response.type === 'DECISION') {
      req.resolve({
        action: response.action,
        elapsedMs: response.elapsedMs,
        runtime: 'worker',
      });
      return;
    }

    // Worker reported error -> fallback synchronously
    const action = this.runSyncFallback(
      req.observation,
      req.config,
      req.matchHistoryEvents,
      req.seed,
      req.partnerSignals,
    );
    req.resolve(action);
  }

  private fallbackCurrentPending(): void {
    const req = this.pending;
    this.pending = null;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.runtimeMode = 'fallback';

    if (req) {
      globalThis.clearTimeout(req.timeoutId);
      const res = this.runSyncFallback(
        req.observation,
        req.config,
        req.matchHistoryEvents,
        req.seed,
        req.partnerSignals,
      );
      req.resolve(res);
    }
  }

  private runSyncFallback(
    observation: PlayerObservation,
    config: AiAgentConfig,
    matchHistoryEvents: readonly PublicAiEvent[],
    seed: number,
    partnerSignals?: readonly TeamSignalId[],
  ): AiDecisionResult {
    const t0 = performance.now();
    const agent = createAiAgent(config);
    const action = agent.decide(observation, { seed, matchHistoryEvents, partnerSignals });
    const elapsedMs = performance.now() - t0;
    return { action, elapsedMs, runtime: 'fallback' };
  }

  public cancelPending(): void {
    if (this.pending) {
      globalThis.clearTimeout(this.pending.timeoutId);
      const resolve = this.pending.resolve;
      this.pending = null;
      resolve(null);
    }
  }

  public decide(
    observation: PlayerObservation,
    config: AiAgentConfig,
    matchHistoryEvents: readonly PublicAiEvent[],
    seed: number,
    partnerSignals?: readonly TeamSignalId[],
  ): Promise<AiDecisionResult | null> {
    this.cancelPending();

    if (!this.worker || this.runtimeMode === 'fallback') {
      return Promise.resolve(
        this.runSyncFallback(observation, config, matchHistoryEvents, seed, partnerSignals),
      );
    }

    const requestId = this.nextRequestId;
    this.nextRequestId += 1;

    return new Promise<AiDecisionResult | null>((resolve) => {
      const timeoutId = globalThis.setTimeout(() => {
        if (this.pending?.requestId === requestId) {
          this.fallbackCurrentPending();
        }
      }, WORKER_TIMEOUT_MS);

      this.pending = {
        requestId,
        observation,
        config,
        matchHistoryEvents,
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
        matchHistoryEvents,
        seed,
        partnerSignals,
      };

      try {
        this.worker!.postMessage(message);
      } catch {
        this.fallbackCurrentPending();
      }
    });
  }

  public dispose(): void {
    this.cancelPending();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
