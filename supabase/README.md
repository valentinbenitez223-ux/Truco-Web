# Backend Multijugador Autoritativo — Supabase (Sprint 6)

Este directorio contiene el esquema Postgres/RLS y las Edge Functions de Deno para salas humanas `1v1`, `2v2` y `3v3` de **Truco Argentino PWA**.

## Arquitectura y Garantías de Seguridad

1. **Única fuente de verdad (`src/engine/`):**
   - El motor de reglas en `src/engine/` y el contrato de red en `src/transport/protocol.ts` se sincronizan hacia `supabase/functions/_shared/engine/` mediante:
     ```bash
     npm run sync:supabase-engine
     npm run check:supabase-engine
     ```
   - Nunca edites archivos dentro de `supabase/functions/_shared/engine/` a mano; cualquier cambio en reglas debe hacerse en `src/engine/` y re-sincronizarse.
   - Todas las salas multijugador arrancan con `trucoResponderMode: 'team_pie'`, semilla criptográfica (`crypto.getRandomValues`) y asignación de asientos antihoraria (`seatId % 2` define el equipo).

2. **Zero-Cheating vía Postgres RLS:**
   - `public.rooms`: `ENABLE ROW LEVEL SECURITY` con **cero políticas** para `anon` y `authenticated`. Sólo `service_role` (desde las Edge Functions) lee/escribe `full_state`.
   - `public.room_seats`: `SELECT` permitido únicamente a usuarios que ya pertenecen al `room_id`.
   - `public.room_seat_views`: `SELECT` permitido únicamente cuando `auth.uid() = user_id`. Contiene exclusivamente `toPlayerObservation(state, seatId)`.
   - `supabase_realtime` publica **únicamente** `room_seat_views` y `room_seats` (nunca `rooms`).
   - Las señas (`room-signal`) en `2v2`/`3v3` se escriben sólo en las filas de `room_seat_views` del mismo bando (`seat_id % 2 = sender_seat % 2`).

3. **Concurrencia (Optimistic Locking):**
   - Cada transición ejecuta `public.truco_commit_room`, que actualiza `rooms` con `WHERE id = $1 AND version = $2` y actualiza todas las vistas de `room_seat_views` en la misma transacción.
   - Si el cliente envía `expectedVersion` y la sala ya avanzó, responde `409 VERSION_CONFLICT` con `currentVersion`.

---

## Despliegue en Supabase

### Prerrequisitos
- [Supabase CLI](https://supabase.com/docs/guides/cli) instalado.
- Proyecto creado en Supabase con **Anonymous Sign-Ins** habilitado (**Authentication -> Providers -> Anonymous**), o autenticación estándar para emitir JWTs con `auth.uid()`.

### 1. Sincronizar y verificar el motor
Antes de desplegar, confirmá que Deno y el puente del motor estén al día:
```bash
npm run sync:supabase-engine
npm run check:supabase-engine
npm run check:edge-functions
```

### 2. Vincular proyecto y aplicar migración
```bash
supabase login
supabase link --project-ref <TU_PROJECT_REF>
supabase db push
```
Esto aplica `supabase/migrations/0001_truco_multiplayer.sql` (tablas, RLS, índices `rooms(code)` / `rooms(updated_at)`, publicación Realtime y RPCs de `service_role`).

### 3. Configurar secretos de CORS
Configurá los orígenes permitidos separados por coma para producción (sin `*` salvo que quieras permitir cualquier origen):
```bash
supabase secrets set ALLOWED_ORIGINS="https://tu-dominio.pages.dev,http://localhost:5173"
```
> Si `ALLOWED_ORIGINS` no está definido, las funciones sólo permiten `localhost` y `127.0.0.1` en peticiones de navegador.

Las variables `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` ya son inyectadas automáticamente por Supabase Edge Runtime.

### 4. Desplegar las 5 Edge Functions
Cada función valida internamente el JWT con `auth.getUser()` (podés desplegar con verificación de gateway activa por defecto):
```bash
supabase functions deploy room-create
supabase functions deploy room-join
supabase functions deploy room-action
supabase functions deploy room-signal
supabase functions deploy room-leave
```

### 5. Limpieza periódica de salas viejas (Opcional)
La migración incluye `public.truco_cleanup_stale_rooms(p_max_age interval default interval '48 hours')` apoyada en el índice `rooms(updated_at)`. Si habilitás `pg_cron` en Supabase, podés programarla cada día:
```sql
select cron.schedule(
  'cleanup-stale-truco-rooms',
  '0 4 * * *',
  $$select public.truco_cleanup_stale_rooms(interval '48 hours');$$
);
```

### 6. Variables del cliente (`.env.local`)
Copiá `.env.example` a `.env.local` y completá con los datos públicos de tu proyecto:
```bash
cp .env.example .env.local
```
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
