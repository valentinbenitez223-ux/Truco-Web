/**
 * Persistence contract for online tournaments & leagues (pure TypeScript, no Deno/DOM).
 */
import type {
  CompetitionKind,
  CompetitionStatus,
  OnlineCompetitionConfig,
  OnlineCompetitionState,
} from './engine/competition-protocol.ts';

export interface CompetitionRow {
  readonly id: string;
  readonly code: string;
  readonly kind: CompetitionKind;
  readonly status: CompetitionStatus;
  readonly name: string;
  readonly config: OnlineCompetitionConfig;
  readonly host_user_id: string;
  readonly state: OnlineCompetitionState;
  readonly version: number;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface CompetitionMemberRow {
  readonly competition_id: string;
  readonly user_id: string;
  readonly display_name: string;
  readonly joined_at: string;
}

export interface CreateCompetitionInput {
  readonly id: string;
  readonly code: string;
  readonly kind: CompetitionKind;
  readonly status: CompetitionStatus;
  readonly name: string;
  readonly config: OnlineCompetitionConfig;
  readonly hostUserId: string;
  readonly hostDisplayName: string;
  readonly state: OnlineCompetitionState;
}

export interface CommitCompetitionInput {
  readonly id: string;
  readonly expectedVersion: number;
  readonly status: CompetitionStatus;
  readonly state: OnlineCompetitionState;
  readonly hostUserId?: string;
  readonly addMember?: { readonly userId: string; readonly displayName: string };
  readonly removeMemberUserId?: string;
}

export type CommitCompetitionOutcome =
  | { readonly ok: true; readonly version: number }
  | { readonly ok: false };

export interface CompetitionStore {
  createCompetition(input: CreateCompetitionInput): Promise<'ok' | 'code_taken'>;
  findCompetitionByCode(code: string): Promise<CompetitionRow | null>;
  findCompetitionById(id: string): Promise<CompetitionRow | null>;
  listCompetitionsForUser(userId: string, limit: number): Promise<readonly CompetitionRow[]>;
  commitCompetition(input: CommitCompetitionInput): Promise<CommitCompetitionOutcome>;
  deleteCompetition(id: string, expectedVersion: number): Promise<boolean>;
}
