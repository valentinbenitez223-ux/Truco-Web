-- =============================================================================
-- Truco Argentino PWA — Remote Config ("Traits") & Telemetría desacoplada
--
-- Modelo de seguridad:
--   * public.remote_traits    -> SELECT público (anon/authenticated) sólo para
--                                traits habilitados (enabled = true).
--                                Escritura bloqueada desde el cliente (sólo service_role).
--   * public.telemetry_events -> INSERT público (anon/authenticated) con validación
--                                de schema, tamaño máximo de payload (<= 4 KB),
--                                prevención de spoofing de user_id y rate limit
--                                por session_id en trigger BEFORE INSERT.
--                                Lectura/modificación/borrado bloqueados desde el cliente.
-- =============================================================================

create schema if not exists truco_private;

-- -----------------------------------------------------------------------------
-- 1. Remote Config ("Traits")
-- -----------------------------------------------------------------------------

create table if not exists public.remote_traits (
  key         text primary key check (char_length(trim(key)) between 1 and 128),
  value       jsonb not null,
  enabled     boolean not null default true,
  updated_at  timestamptz not null default now()
);

create or replace function truco_private.touch_remote_traits_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists remote_traits_touch_updated_at_trg on public.remote_traits;
create trigger remote_traits_touch_updated_at_trg
  before update on public.remote_traits
  for each row
  execute function truco_private.touch_remote_traits_updated_at();

-- Seed idempotente con defaults seguros
insert into public.remote_traits (key, value, enabled)
values
  ('interstitialEveryNMatches', '2'::jsonb, true),
  ('enablePveDda', 'true'::jsonb, true),
  ('churnRescueLossStreak', '3'::jsonb, true),
  ('churnRescueInactiveDays', '3'::jsonb, true),
  ('tournamentSecondChanceEnabled', 'true'::jsonb, true)
on conflict (key) do nothing;

-- RLS & Grants: lectura pública de traits habilitados; escritura sólo service_role
alter table public.remote_traits enable row level security;

revoke all on table public.remote_traits from public, anon, authenticated;
grant select on table public.remote_traits to anon, authenticated;
grant all on table public.remote_traits to service_role;

drop policy if exists remote_traits_select_public on public.remote_traits;
create policy remote_traits_select_public
  on public.remote_traits
  for select
  to anon, authenticated
  using (enabled = true);

-- -----------------------------------------------------------------------------
-- 2. Eventos de Telemetría
-- -----------------------------------------------------------------------------

create table if not exists public.telemetry_events (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid null,
  session_id  text not null check (char_length(session_id) between 8 and 128),
  event_name  text not null check (
                char_length(event_name) between 1 and 64
                and event_name ~ '^[a-z][a-z0-9_]{0,63}$'
              ),
  payload     jsonb not null default '{}'::jsonb check (
                jsonb_typeof(payload) = 'object'
                and octet_length(payload::text) <= 4096
              ),
  client_ts   timestamptz not null,
  received_at timestamptz not null default now()
);

create index if not exists telemetry_events_session_received_idx
  on public.telemetry_events (session_id, received_at desc);

create index if not exists telemetry_events_event_ts_idx
  on public.telemetry_events (event_name, client_ts desc);

create index if not exists telemetry_events_user_ts_idx
  on public.telemetry_events (user_id, client_ts desc)
  where user_id is not null;

-- Guard BEFORE INSERT: tamaño de payload, ventana temporal de client_ts y rate limit
create or replace function truco_private.enforce_telemetry_insert_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recent_count int;
begin
  if octet_length(coalesce(new.payload, '{}'::jsonb)::text) > 4096 then
    raise exception 'TELEMETRY_PAYLOAD_TOO_LARGE' using errcode = '22023';
  end if;

  if new.client_ts is null
     or new.client_ts < now() - interval '30 days'
     or new.client_ts > now() + interval '1 day' then
    raise exception 'TELEMETRY_INVALID_CLIENT_TS' using errcode = '22023';
  end if;

  -- Permite flush de catch-up offline completo (50 eventos) + tráfico en vivo sin abuso
  select count(*)
    into v_recent_count
    from public.telemetry_events e
   where e.session_id = new.session_id
     and e.received_at >= now() - interval '1 minute';

  if v_recent_count >= 120 then
    raise exception 'TELEMETRY_RATE_LIMITED' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

revoke all on function truco_private.enforce_telemetry_insert_guard() from public, anon, authenticated;

drop trigger if exists telemetry_events_insert_guard_trg on public.telemetry_events;
create trigger telemetry_events_insert_guard_trg
  before insert on public.telemetry_events
  for each row
  execute function truco_private.enforce_telemetry_insert_guard();

-- RLS & Grants: sólo INSERT validado desde cliente; lectura/edición/borrado sólo service_role
alter table public.telemetry_events enable row level security;

revoke all on table public.telemetry_events from public, anon, authenticated;
grant insert on table public.telemetry_events to anon, authenticated;
grant all on table public.telemetry_events to service_role;

drop policy if exists telemetry_events_insert_validated on public.telemetry_events;
create policy telemetry_events_insert_validated
  on public.telemetry_events
  for insert
  to anon, authenticated
  with check (
    (user_id is null or user_id = (select auth.uid()))
    and char_length(session_id) between 8 and 128
    and char_length(event_name) between 1 and 64
    and event_name ~ '^[a-z][a-z0-9_]{0,63}$'
    and jsonb_typeof(payload) = 'object'
    and octet_length(payload::text) <= 4096
  );
