import {
  applyAction,
  createMatch,
  MatchState,
  PlayerObservation,
  RulesConfig,
  SeatId,
  TeamId,
  toPlayerObservation,
  TransitionResult,
} from '../engine/index.js';
import {
  ActionDispatchResult,
  MatchTransport,
  PlayerAction,
  TeamSignalType,
  TransportUpdate,
} from './types.js';

export interface LocalMatchTransportOptions {
  readonly viewerSeatId?: SeatId;
  readonly initialState?: MatchState | null;
  readonly seatNames?: Readonly<Record<number, string>>;
}

function buildDefaultSeatNames(playerCount: 2 | 4 | 6, viewerSeatId: SeatId): Record<number, string> {
  const result: Record<number, string> = {};
  for (let seatId = 0; seatId < playerCount; seatId += 1) {
    const offset = (((seatId - viewerSeatId) % playerCount) + playerCount) % playerCount;
    if (playerCount === 2) {
      result[seatId] = offset === 0 ? 'Vos' : 'IA';
    } else if (playerCount === 4) {
      result[seatId] =
        offset === 0 ? 'Vos' : offset === 1 ? 'Oeste' : offset === 2 ? 'Compañero' : 'Este';
    } else {
      result[seatId] =
        offset === 0
          ? 'Vos'
          : offset === 1
            ? 'Rival 1'
            : offset === 2
              ? 'Comp. 2'
              : offset === 3
                ? 'Rival 3'
                : offset === 4
                  ? 'Comp. 4'
                  : 'Rival 5';
    }
  }
  return result;
}

export class LocalMatchTransport implements MatchTransport {
  public readonly kind = 'local' as const;

  private viewerSeatId: SeatId;
  private state: MatchState | null;
  private customSeatNames: Record<number, string>;
  private readonly listeners = new Set<(update: TransportUpdate) => void>();
  private disposed = false;

  public constructor(options: LocalMatchTransportOptions = {}) {
    this.viewerSeatId = options.viewerSeatId ?? 0;
    this.state = options.initialState ?? null;
    this.customSeatNames = options.seatNames ? { ...options.seatNames } : {};
  }

  public getViewerSeatId(): SeatId {
    return this.viewerSeatId;
  }

  public getState(): MatchState | null {
    return this.state;
  }

  public getObservation(): PlayerObservation | null {
    if (!this.state) {
      return null;
    }
    return toPlayerObservation(this.state, this.viewerSeatId);
  }

  public getObservationForSeat(seatId: SeatId): PlayerObservation | null {
    if (!this.state) {
      return null;
    }
    return toPlayerObservation(this.state, seatId);
  }

  public getSeatNames(): Record<number, string> {
    const playerCount = this.state?.config.playerCount ?? 2;
    const defaults = buildDefaultSeatNames(playerCount, this.viewerSeatId);
    for (const [k, v] of Object.entries(this.customSeatNames)) {
      const seatId = Number(k);
      if (Number.isInteger(seatId) && typeof v === 'string' && v.trim().length > 0) {
        defaults[seatId] = v.trim();
      }
    }
    return defaults;
  }

  public setSeatNames(seatNames: Readonly<Record<number, string>>): void {
    this.customSeatNames = { ...seatNames };
  }

  public startMatch(
    configOverrides: Partial<RulesConfig> = {},
    seed?: number,
    options?: { readonly silent?: boolean },
  ): TransitionResult {
    const res = createMatch(configOverrides, seed);
    this.state = res.state;
    if (!options?.silent) {
      this.notify({
        type: 'STATE_SYNC',
        observation: this.getObservation(),
        events: res.events,
        source: 'init',
      });
    }
    return res;
  }

  public loadState(
    state: MatchState | null,
    options?: { readonly viewerSeatId?: SeatId; readonly silent?: boolean },
  ): void {
    if (options?.viewerSeatId !== undefined) {
      this.viewerSeatId = options.viewerSeatId;
    }
    this.state = state;
    if (!options?.silent) {
      this.notify({
        type: 'STATE_SYNC',
        observation: this.getObservation(),
        events: [],
        source: state ? 'restore' : 'reset',
      });
    }
  }

  public applyActionInternal(
    action: PlayerAction,
    options?: { readonly silent?: boolean },
  ): ActionDispatchResult {
    if (this.disposed || !this.state) {
      return {
        accepted: false,
        observation: this.getObservation(),
        events: [],
        error: this.disposed ? 'Transport disposed' : 'No active match state',
      };
    }

    try {
      const result = applyAction(this.state, action);
      this.state = result.state;
      const obs = this.getObservation();
      if (!options?.silent) {
        this.notify({
          type: 'STATE_SYNC',
          observation: obs,
          events: result.events,
          source: 'action',
        });
      }
      return {
        accepted: true,
        observation: obs,
        events: result.events,
      };
    } catch (err) {
      return {
        accepted: false,
        observation: this.getObservation(),
        events: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public async dispatchAction(action: PlayerAction): Promise<ActionDispatchResult> {
    return this.applyActionInternal(action);
  }

  public async sendTeamSignal(signal: TeamSignalType): Promise<void> {
    if (
      this.disposed ||
      !this.state ||
      this.state.phase === 'MATCH_OVER' ||
      this.state.config.playerCount <= 2 ||
      this.state.handMode === 'PICA_PICA'
    ) {
      return;
    }
    const teamId = ((((this.viewerSeatId % 2) + 2) % 2) as TeamId);
    this.notify({
      type: 'TEAM_SIGNAL',
      payload: {
        seatId: this.viewerSeatId,
        teamId,
        signal,
        handNumber: this.state.handNumber,
      },
    });
  }

  public subscribe(listener: (update: TransportUpdate) => void): () => void {
    if (this.disposed) {
      return () => undefined;
    }
    this.listeners.add(listener);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      this.listeners.delete(listener);
    };
  }

  public dispose(): void {
    this.disposed = true;
    this.listeners.clear();
    this.state = null;
  }

  private notify(update: TransportUpdate): void {
    for (const listener of Array.from(this.listeners)) {
      listener(update);
    }
  }
}
