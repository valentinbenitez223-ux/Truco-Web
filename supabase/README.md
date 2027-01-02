# Backend Multijugador Autoritativo — Supabase

Este directorio contiene el esquema Postgres/RLS (migraciones `0001` a `0005`) y las 7 Edge Functions de Deno para salas `1v1`, `2v2` y `3v3` (con bots configurables por silla, chat/audio y señalización WebRTC) y competencias online (torneos y ligas ELO / todos contra todos) de **Truco Argentino PWA**.

## Arquitectura y Garantías de Seguridad

1. **Única fuente de verdad (`src/engine/`, `src/ai/` y `src/transport/`):**
   - El motor de reglas (`src/engine/`), los protocolos de red (`src/transport/protocol.ts`, `src/transport/competition-protocol.ts`) y los módulos puros de IA (`src/ai/`) se sincronizan hacia `supabase/functions/_shared/engine/` y `supabase/functions/_shared/ai/` mediante:
     ```bash
     npm run sync:supabase-engine
     npm run check:supabase-engine
     ```
   - Nunca edites archivos dentro de `supabase/functions/_shared/engine/` ni `supabase/functions/_shared/ai/` a mano; cualquier cambio debe hacerse en `src/engine/`, `src/ai/` o `src/transport/` y re-sincronizarse con `npm run sync:supabase-engine`.
   - Todas las salas multijugador arrancan con `trucoResponderMode: 'team_pie'`, semilla criptográfica (`crypto.getRandomValues`) y asignación de asientos antihoraria (`seatId % 2` define el equipo).

2. **Zero-Cheating vía Postgres RLS:**
   - `public.rooms`: `ENABLE ROW LEVEL SECURITY` con **cero políticas** para `anon` y `authenticated`. Sólo `service_role` (desde las Edge Functions) lee/escribe `full_state` y `abandoned_by_seat_id`.
   - `public.room_seats`: `SELECT` permitido únicamente a miembros de la misma sala (`truco_private.is_room_member`). Bots ocupan sillas con `is_bot = true` y UUIDs sintéticos.
   - `public.room_seat_views`: `SELECT` permitido únicamente cuando `auth.uid() = user_id`. Contiene exclusivamente `toPlayerObservation(state, seatId)`.
   - `public.competitions` y `public.competition_members`: `SELECT` permitido únicamente a miembros de la competencia (`truco_private.is_competition_member`).
   - `public.room_chat_messages` y `public.room_chat_audio`: `SELECT` permitido sólo a miembros de la sala; toda escritura pasa por `public.truco_send_room_chat()` (`SECURITY DEFINER`, rate limit separado: 12 mensajes de texto cada 10 s y 3 notas de audio cada 30 s por usuario y sala).
   - `supabase_realtime` publica `room_seat_views`, `room_seats`, `competitions`, `competition_members` y `room_chat_messages` (nunca `rooms` ni `room_chat_audio`).
   - Las señas (`room-signal`) en `2v2`/`3v3` se escriben sólo en las filas de `room_seat_views` del mismo bando (`seat_id % 2 = sender_seat % 2`).

3. **Concurrencia (Optimistic Locking):**
   - Cada transición ejecuta `public.truco_commit_room`, que actualiza `rooms` con `WHERE id = $1 AND version = $2`, registra `abandoned_by_seat_id` en abandonos, concatena señas cuando corresponde (con tope de 24) y actualiza todas las vistas de `room_seat_views` en la misma transacción.
   - Si el cliente envía `expectedVersion` y la sala ya avanzó, responde `409 VERSION_CONFLICT` con `currentVersion`.

---

## Despliegue en Supabase

### Prerrequisitos
- [Supabase CLI](https://supabase.com/docs/guides/cli) instalado.
- Proyecto creado en Supabase con **Anonymous Sign-Ins** habilitado (**Authentication -> Providers -> Anonymous**), o autenticación estándar para emitir JWTs con `auth.uid()`.

### 1. Sincronizar y verificar el puente y las Edge Functions
Antes de desplegar, confirmá que Deno y el puente de motor/IA estén al día:
```bash
npm run sync:supabase-engine
npm run check:supabase-engine
npm run check:edge-functions
```

### 2. Vincular proyecto y aplicar migraciones
```bash
supabase login
supabase link --project-ref <TU_PROJECT_REF>
supabase db push
```
Esto aplica las migraciones incrementales en orden:
- `0001_truco_multiplayer.sql`: tablas base (`rooms`, `room_seats`, `room_seat_views`), RLS, publicación Realtime y RPCs base.
- `0002_online_competitions.sql`: tablas `competitions` y `competition_members`, salas vinculadas (`competition_id`, `competition_match_id`, `allowed_user_ids`) y RPCs de competencias.
- `0003_online_room_bots.sql`: bots configurables por silla en `2v2`/`3v3` (`truco_set_room_bot`, `truco_remove_room_bot`) y soporte de `team_signals` en `truco_commit_room`.
- `0004_online_room_comms.sql`: `room_chat_messages`, `room_chat_audio` y RPC `truco_send_room_chat()`.
- `0005_audit_hardening.sql`: rate limit separado por tipo (`audio` 3/30s vs `text` 12/10s), concatenación segura de `team_signals` (máx. 24) en `truco_commit_room`, columna `rooms.abandoned_by_seat_id` y `truco_cleanup_stale_competitions()`.

### 3. Configurar secretos de CORS (`ALLOWED_ORIGINS`)
Configurá los orígenes permitidos separados por coma para producción (sin `*` salvo que quieras permitir cualquier origen):
```bash
supabase secrets set ALLOWED_ORIGINS="https://tu-dominio.pages.dev,http://localhost:5173"
```
> **Empaquetado con Capacitor (Android / iOS):** recordá incluir explícitamente `https://localhost` y `capacitor://localhost` dentro de `ALLOWED_ORIGINS`, por ejemplo:
> ```bash
> supabase secrets set ALLOWED_ORIGINS="https://tu-dominio.pages.dev,https://localhost,capacitor://localhost"
> ```
> Si `ALLOWED_ORIGINS` no está definido, las funciones sólo permiten `http(s)://localhost[:puerto]` y `http(s)://127.0.0.1[:puerto]` en peticiones de navegador (no `capacitor://localhost`).

Las variables `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` ya son inyectadas automáticamente por Supabase Edge Runtime.

### 4. Desplegar las 7 Edge Functions
Cada función valida internamente el JWT con `auth.getUser()` (podés desplegar con verificación de gateway activa por defecto):
```bash
supabase functions deploy room-create
supabase functions deploy room-join
supabase functions deploy room-action
supabase functions deploy room-signal
supabase functions deploy room-leave
supabase functions deploy room-bots
supabase functions deploy competition-api
```

### 5. Limpieza periódica de salas y competencias viejas (Opcional)
Las migraciones incluyen `public.truco_cleanup_stale_rooms(p_max_age interval default interval '48 hours')` y `public.truco_cleanup_stale_competitions(p_max_age interval default interval '30 days')` (sólo ejecutables por `service_role`). Si habilitás `pg_cron` en Supabase, podés programar ambas:
```sql
select cron.schedule(
  'cleanup-stale-truco-rooms',
  '0 4 * * *',
  $$select public.truco_cleanup_stale_rooms(interval '48 hours');$$
);

select cron.schedule(
  'cleanup-stale-truco-competitions',
  '15 4 * * *',
  $$select public.truco_cleanup_stale_competitions(interval '30 days');$$
);
```

### 6. Variables del cliente (`.env.local`)
Copiá `.env.example` a `.env.local` y completá con los datos públicos de tu proyecto:
```bash
cp .env.example .env.local
```
- `VITE_SUPABASE_URL`: URL del proyecto Supabase.
- `VITE_SUPABASE_ANON_KEY`: clave pública `anon` del proyecto.
- `VITE_ICE_SERVERS_JSON`: *(opcional)* arreglo JSON de servidores `RTCIceServer` (`STUN`/`TURN`) para voz WebRTC. Si se omite, el cliente usa servidores STUN públicos por defecto.
