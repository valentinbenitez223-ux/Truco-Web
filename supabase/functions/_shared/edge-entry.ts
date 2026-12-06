/**
 * Deno Edge Function bootstrap connecting `http-handler.ts`, `room-service.ts`,
 * and `supabase-room-store.ts`.
 */
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import {
  settleCompetitionMatchFromRoom,
  type CompetitionServiceDeps,
} from './competition-service.ts';
import { parseAllowedOrigins } from './cors.ts';
import { createAuthenticatedHttpHandler, createRoomHttpHandler } from './http-handler.ts';
import type { RoomHandler, RoomServiceDeps } from './room-service.ts';
import { createSupabaseCompetitionStore } from './supabase-competition-store.ts';
import { createSupabaseRoomStore } from './supabase-room-store.ts';

let cachedClient: SupabaseClient | null = null;
let cachedKey: string | null = null;

function getServiceClient(): SupabaseClient {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variable');
  }
  const cacheKey = `${supabaseUrl}::${serviceRoleKey}`;
  if (!cachedClient || cachedKey !== cacheKey) {
    cachedClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    cachedKey = cacheKey;
  }
  return cachedClient;
}

export function serveRoomFunction<R>(handler: RoomHandler<R>): (req: Request) => Promise<Response> {
  return (req: Request) => {
    const allowedOrigins = parseAllowedOrigins(Deno.env.get('ALLOWED_ORIGINS'));
    const client = getServiceClient();

    const httpHandler = createRoomHttpHandler(handler, {
      cors: { allowedOrigins },
      verifyJwt: async (jwt: string) => {
        const { data, error } = await client.auth.getUser(jwt);
        if (error || !data.user) {
          return null;
        }
        return { id: data.user.id };
      },
      createServiceDeps: (): RoomServiceDeps => ({
        store: createSupabaseRoomStore(client),
        randomBytes: (length: number) => crypto.getRandomValues(new Uint8Array(length)),
        generateId: () => crypto.randomUUID(),
        now: () => new Date().toISOString(),
        onRoomSettled: async (settlement) => {
          await settleCompetitionMatchFromRoom(
            {
              competitionStore: createSupabaseCompetitionStore(client),
              randomBytes: (length: number) => crypto.getRandomValues(new Uint8Array(length)),
              now: () => new Date().toISOString(),
            },
            settlement,
          );
        },
      }),
    });

    return httpHandler(req);
  };
}

export function serveCompetitionFunction<R>(
  handler: (deps: CompetitionServiceDeps, userId: string, body: unknown) => Promise<R>,
): (req: Request) => Promise<Response> {
  return (req: Request) => {
    const allowedOrigins = parseAllowedOrigins(Deno.env.get('ALLOWED_ORIGINS'));
    const client = getServiceClient();

    const httpHandler = createAuthenticatedHttpHandler(handler, {
      cors: { allowedOrigins },
      verifyJwt: async (jwt: string) => {
        const { data, error } = await client.auth.getUser(jwt);
        if (error || !data.user) {
          return null;
        }
        return { id: data.user.id };
      },
      createServiceDeps: (): CompetitionServiceDeps => ({
        competitionStore: createSupabaseCompetitionStore(client),
        roomStore: createSupabaseRoomStore(client),
        randomBytes: (length: number) => crypto.getRandomValues(new Uint8Array(length)),
        generateId: () => crypto.randomUUID(),
        now: () => new Date().toISOString(),
      }),
    });

    return httpHandler(req);
  };
}
