/**
 * Pure Web Fetch CORS helper shared between Deno Edge Functions and Vitest.
 *
 * When `allowedOrigins` is configured (from `ALLOWED_ORIGINS` env var), only
 * listed origins are echoed in `Access-Control-Allow-Origin`. When unset/empty,
 * only loopback dev origins (`http(s)://localhost[:port]` / `127.0.0.1[:port]`)
 * are permitted. Requests without an `Origin` header (server-to-server / CLI)
 * are allowed without an `Access-Control-Allow-Origin` header.
 */

export interface CorsConfig {
  readonly allowedOrigins?: readonly string[];
}

export interface CorsResolution {
  readonly allowed: boolean;
  readonly headers: Record<string, string>;
}

const LOCALHOST_ORIGIN_REGEX = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

export function parseAllowedOrigins(raw: string | undefined): readonly string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(',')
    .map((entry) => entry.trim().replace(/\/+$/, ''))
    .filter((entry) => entry.length > 0);
}

export function isOriginAllowed(origin: string, config: CorsConfig = {}): boolean {
  const normalized = origin.trim().replace(/\/+$/, '');
  const list = config.allowedOrigins ?? [];
  if (list.length > 0) {
    return list.some((allowed) => allowed === '*' || allowed.replace(/\/+$/, '') === normalized);
  }
  return LOCALHOST_ORIGIN_REGEX.test(normalized);
}

export function resolveCorsHeaders(req: Request, config: CorsConfig = {}): CorsResolution {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };

  const origin = req.headers.get('origin');
  if (!origin) {
    return { allowed: true, headers };
  }

  if (!isOriginAllowed(origin, config)) {
    return { allowed: false, headers };
  }

  headers['Access-Control-Allow-Origin'] = origin;
  return { allowed: true, headers };
}
