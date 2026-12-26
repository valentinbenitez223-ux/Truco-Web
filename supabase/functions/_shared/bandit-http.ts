/**
 * Web Fetch HTTP wrapper for `/functions/v1/bandit`, mirroring `_shared/http-handler.ts`.
 */
import {
  BanditServiceError,
  type BanditServiceDeps,
  handleBanditRequest,
} from './bandit-service.ts';
import { type CorsConfig, resolveCorsHeaders } from './cors.ts';

const MAX_BANDIT_BODY_BYTES = 4096;
const TEXT_ENCODER = new TextEncoder();

export interface BanditHttpDeps extends BanditServiceDeps {
  readonly cors?: CorsConfig;
}

function jsonResponse(
  status: number,
  body: unknown,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export function createBanditHttpHandler(
  deps: BanditHttpDeps,
): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    const cors = resolveCorsHeaders(req, deps.cors);
    if (!cors.allowed) {
      return jsonResponse(
        403,
        { ok: false, error: { code: 'FORBIDDEN_ORIGIN', message: 'Origin no permitido' } },
        cors.headers,
      );
    }

    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors.headers });
    }

    if (req.method !== 'POST') {
      return jsonResponse(
        405,
        { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Usar POST' } },
        cors.headers,
      );
    }

    let rawBody: string;
    try {
      rawBody = await req.text();
    } catch {
      return jsonResponse(
        400,
        { ok: false, error: { code: 'INVALID_REQUEST', message: 'No se pudo leer el cuerpo' } },
        cors.headers,
      );
    }

    if (TEXT_ENCODER.encode(rawBody).byteLength > MAX_BANDIT_BODY_BYTES) {
      return jsonResponse(
        400,
        { ok: false, error: { code: 'PAYLOAD_TOO_LARGE', message: 'Cuerpo excede 4 KB' } },
        cors.headers,
      );
    }

    let parsedBody: unknown;
    try {
      parsedBody = rawBody.trim().length === 0 ? {} : JSON.parse(rawBody);
    } catch {
      return jsonResponse(
        400,
        { ok: false, error: { code: 'INVALID_JSON', message: 'JSON inválido' } },
        cors.headers,
      );
    }

    try {
      const data = await handleBanditRequest(deps, parsedBody);
      return jsonResponse(200, { ok: true, data }, cors.headers);
    } catch (err) {
      if (err instanceof BanditServiceError) {
        return jsonResponse(
          err.httpStatus,
          { ok: false, error: { code: err.code, message: err.message } },
          cors.headers,
        );
      }
      return jsonResponse(
        500,
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' } },
        cors.headers,
      );
    }
  };
}
