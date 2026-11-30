import { createAiAgent } from './agent.js';
import { getHandTable } from './hand-table.js';
import { AiAgent, AiWorkerRequest, AiWorkerResponse } from './types.js';

interface WorkerScopeLike {
  postMessage(message: AiWorkerResponse): void;
  onmessage: ((event: MessageEvent<AiWorkerRequest>) => void) | null;
}

const workerScope = globalThis as unknown as WorkerScopeLike;

// Pre-warm the 9,880-hand TypedArray table when the worker boots.
getHandTable();

const agentCache = new Map<string, AiAgent>();

function getOrCreateAgent(request: AiWorkerRequest): AiAgent {
  const key = `${request.config.difficulty}:${request.config.personality}`;
  let agent = agentCache.get(key);
  if (!agent) {
    agent = createAiAgent(request.config);
    agentCache.set(key, agent);
  }
  return agent;
}

workerScope.onmessage = (event: MessageEvent<AiWorkerRequest>): void => {
  const msg = event.data;
  if (!msg || msg.type !== 'DECIDE') {
    return;
  }

  const t0 = performance.now();
  try {
    const agent = getOrCreateAgent(msg);
    const action = agent.decide(msg.observation, {
      seed: msg.seed,
      matchHistoryEvents: msg.matchHistoryEvents,
      partnerSignals: msg.partnerSignals,
    });
    const elapsedMs = performance.now() - t0;
    workerScope.postMessage({
      type: 'DECISION',
      requestId: msg.requestId,
      action,
      elapsedMs,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown worker AI error';
    workerScope.postMessage({
      type: 'ERROR',
      requestId: msg.requestId,
      message,
    });
  }
};
