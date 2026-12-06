/**
 * Pure Web Fetch HTTP wrapper for the Truco Edge Functions.
 *
 * Handles CORS preflight/origin enforcement, Bearer JWT extraction and
 * verification (`auth.getUser`), payload size limits, JSON parsing, security
 * headers, and `RoomServiceError` -> HTTP status mapping.
 *
 * No Deno globals here so the full HTTP pipeline can be tested in Vitest.
 */
import { isUuid, type RoomErrorCode, type RoomErrorPayload } from './engine/protocol.ts';
import { resolveCorsHeaders, type CorsConfig } from './cors.ts';
import { RoomServiceError } from './room-logic.ts';
import type { RoomHandler, RoomServiceDeps } from './room-service.ts';

export const MAX_REQUEST_BODY_BYTES = 16_384;

export interface AuthenticatedUser {
  readonly id: string;
}

export type AuthVerifier = (jwt: string) => Promise<AuthenticatedUser | null>;

export interface AuthenticatedHttpDeps<D> {
  readonly verifyJwt: AuthVerifier;
  readonly createServiceDeps: () => D;
  readonly cors?: CorsConfig;
}

export type EdgeHttpDeps = AuthenticatedHttpDeps<RoomServiceDeps>;

const BEARER_REGEX = /^[Bb]earer\s+(\S+)$/;
const TEXT_ENCODER = new TextEncoder();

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

function errorResponse(
  status: number,
  code: RoomErrorCode,
  message: string,
  corsHeaders: Record<string, string>,
  currentVersion?: number,
): Response {
  const error: RoomErrorPayload =
    currentVersion === undefined ? { code, message } : { code, message, currentVersion };
  return jsonResponse(status, { ok: false, error }, corsHeaders);
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.get('authorization');
  if (!authHeader) {
    return null;
  }
  const match = BEARER_REGEX.exec(authHeader.trim());
  return match?.[1] ?? null;
}

export function createAuthenticatedHttpHandler<R, D>(
  handler: (deps: D, userId: string, body: unknown) => Promise<R>,
  edgeDeps: AuthenticatedHttpDeps<D>,
): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    const cors = resolveCorsHeaders(req, edgeDeps.cors);
    if (!cors.allowed) {
      return errorResponse(403, 'UNAUTHORIZED', 'Origin no permitido', cors.headers);
    }

    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors.headers });
    }

    if (req.method !== 'POST') {
      return errorResponse(405, 'INVALID_REQUEST', 'Método no permitido (usar POST)', cors.headers);
    }

    const token = extractBearerToken(req);
    if (!token) {
      return errorResponse(401, 'UNAUTHORIZED', 'Token de autorización requerido', cors.headers);
    }

    let user: AuthenticatedUser | null;
    try {
      user = await edgeDeps.verifyJwt(token);
    } catch {
      return errorResponse(401, 'UNAUTHORIZED', 'No se pudo verificar la sesión', cors.headers);
    }
    if (!user || !isUuid(user.id)) {
      return errorResponse(401, 'UNAUTHORIZED', 'Sesión inválida o expirada', cors.headers);
    }

    let rawBody: string;
    try {
      rawBody = await req.text();
    } catch {
      return errorResponse(400, 'INVALID_REQUEST', 'No se pudo leer el cuerpo de la petición', cors.headers);
    }

    if (TEXT_ENCODER.encode(rawBody).byteLength > MAX_REQUEST_BODY_BYTES) {
      return errorResponse(400, 'INVALID_REQUEST', 'El cuerpo excede el tamaño máximo permitido', cors.headers);
    }

    let parsedBody: unknown;
    try {
      parsedBody = rawBody.trim().length === 0 ? {} : JSON.parse(rawBody);
    } catch {
      return errorResponse(400, 'INVALID_REQUEST', 'JSON inválido', cors.headers);
    }

    try {
      const data = await handler(edgeDeps.createServiceDeps(), user.id.toLowerCase(), parsedBody);
      return jsonResponse(200, { ok: true, data }, cors.headers);
    } catch (err) {
      if (err instanceof RoomServiceError) {
        const payload = err.toPayload();
        return errorResponse(
          err.httpStatus,
          payload.code,
          payload.message,
          cors.headers,
          payload.currentVersion,
        );
      }
      return errorResponse(500, 'INTERNAL_ERROR', 'Error interno del servidor', cors.headers);
    }
  };
}

export function createRoomHttpHandler<R>(
  handler: RoomHandler<R>,
  edgeDeps: EdgeHttpDeps,
): (req: Request) => Promise<Response> {
  return createAuthenticatedHttpHandler(handler, edgeDeps);
}
