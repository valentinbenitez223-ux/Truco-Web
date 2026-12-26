import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { createBanditHttpHandler } from '../_shared/bandit-http.ts';
import { parseAllowedOrigins } from '../_shared/cors.ts';
import { createSupabaseBanditStore } from '../_shared/supabase-bandit-store.ts';

let cachedClient: SupabaseClient | null = null;
let cachedKey: string | null = null;

function getServiceClient(): SupabaseClient {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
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

function cryptoUniform(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return ((buf[0] ?? 0) + 0.5) / 0x1_0000_0000;
}

Deno.serve((req: Request) => {
  const allowedOrigins = parseAllowedOrigins(Deno.env.get('ALLOWED_ORIGINS'));
  const handler = createBanditHttpHandler({
    store: createSupabaseBanditStore(getServiceClient()),
    rng: cryptoUniform,
    cors: { allowedOrigins },
  });
  return handler(req);
});
