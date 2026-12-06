-- =============================================================================
-- Truco Argentino PWA — Sprint 6: backend autoritativo multijugador (1v1/2v2/3v3)
--
-- Modelo de seguridad (Zero-Cheating):
--   * public.rooms            -> RLS habilitado con CERO políticas para anon/authenticated.
--                                Sólo service_role (Edge Functions) lee/escribe full_state.
--   * public.room_seats       -> SELECT sólo para miembros de la misma sala (lobby).
--   * public.room_seat_views  -> SELECT sólo cuando auth.uid() = user_id (vista filtrada).
--   * Realtime publica room_seats y room_seat_views. NUNCA rooms.
--   * Toda escritura pasa por funciones SQL atómicas ejecutables sólo por service_role.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Tablas
-- -----------------------------------------------------------------------------

create table if not exists public.rooms (
  id            uuid primary key default gen_random_uuid(),
  -- 4 símbolos alfanuméricos sin ambiguos (sin O/0/I/1).
  code          text unique not null check (code ~ '^[A-HJ-NP-Z2-9]{4}$'),
  status        text not null default 'WAITING'
                check (status in ('WAITING', 'PLAYING', 'FINISHED', 'ABANDONED')),
  config        jsonb not null check (
                  jsonb_typeof(config) = 'object'
                  and jsonb_typeof(config -> 'playerCount') = 'number'
                  and (config ->> 'playerCount') in ('2', '4', '6')
                  and jsonb_typeof(config -> 'targetScore') = 'number'
                  and (config ->> 'targetScore') in ('15', '30')
                  and jsonb_typeof(config -> 'withFlor') = 'boolean'
                ),
  full_state    jsonb,
  version       int not null default 0 check (version >= 0),
  host_user_id  uuid not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

comment on table public.rooms is
  'Estado autoritativo completo (incluye manos ocultas y rngState). Sin políticas RLS: sólo service_role.';

create table if not exists public.room_seats (
  room_id       uuid not null references public.rooms (id) on delete cascade,
  seat_id       int not null check (seat_id between 0 and 5),
  user_id       uuid not null,
  display_name  text not null check (
                  char_length(display_name) between 1 and 24
                  and display_name !~ '[<>&"''`]'
                ),
  connected     boolean not null default true,
  last_seen_at  timestamptz not null default now(),
  primary key (room_id, seat_id),
  unique (room_id, user_id)
);

create table if not exists public.room_seat_views (
  room_id       uuid not null references public.rooms (id) on delete cascade,
  seat_id       int not null check (seat_id between 0 and 5),
  user_id       uuid not null,
  version       int not null,
  observation   jsonb not null,
  last_events   jsonb not null default '[]'::jsonb,
  team_signals  jsonb not null default '[]'::jsonb,
  updated_at    timestamptz not null default now(),
  primary key (room_id, seat_id)
);

comment on table public.room_seat_views is
  'PlayerObservation filtrada por asiento (toPlayerObservation). Única fuente de estado de partida para clientes.';

-- -----------------------------------------------------------------------------
-- Índices
-- -----------------------------------------------------------------------------

-- rooms(code): búsqueda por código de sala. Explícito para que no dependa de la
-- restricción UNIQUE (que además garantiza la unicidad).
create index if not exists rooms_code_idx on public.rooms (code);
-- rooms(updated_at): limpieza de salas viejas (truco_cleanup_stale_rooms).
create index if not exists rooms_updated_at_idx on public.rooms (updated_at);
-- Políticas RLS y suscripciones Realtime filtran por user_id.
create index if not exists room_seats_user_id_idx on public.room_seats (user_id);
create index if not exists room_seat_views_user_id_idx on public.room_seat_views (user_id);

-- -----------------------------------------------------------------------------
-- updated_at automático en rooms
-- -----------------------------------------------------------------------------

create or replace function public.truco_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists rooms_touch_updated_at on public.rooms;
create trigger rooms_touch_updated_at
  before update on public.rooms
  for each row execute function public.truco_touch_updated_at();

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------

alter table public.rooms enable row level security;
alter table public.room_seats enable row level security;
alter table public.room_seat_views enable row level security;

-- Defensa en profundidad: además de RLS, se retiran los privilegios por defecto
-- que Supabase concede a anon/authenticated sobre tablas nuevas de public.
revoke all on table public.rooms from public, anon, authenticated;
revoke all on table public.room_seats from public, anon, authenticated;
revoke all on table public.room_seat_views from public, anon, authenticated;

grant select on table public.room_seats to authenticated;
grant select on table public.room_seat_views to authenticated;
grant all on table public.rooms, public.room_seats, public.room_seat_views to service_role;

-- public.rooms: SIN políticas para anon/authenticated (ningún cliente lee full_state).

-- Helper de membresía en un schema privado (no expuesto por PostgREST).
-- SECURITY DEFINER evita la recursión de una política de room_seats que consulta room_seats.
create schema if not exists truco_private;
revoke all on schema truco_private from public, anon;
grant usage on schema truco_private to authenticated, service_role;

create or replace function truco_private.is_room_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.room_seats s
     where s.room_id = p_room_id
       and s.user_id = (select auth.uid())
  );
$$;

revoke all on function truco_private.is_room_member(uuid) from public, anon;
grant execute on function truco_private.is_room_member(uuid) to authenticated, service_role;

drop policy if exists room_seats_select_members on public.room_seats;
create policy room_seats_select_members
  on public.room_seats
  for select
  to authenticated
  using (truco_private.is_room_member(room_id));

drop policy if exists room_seat_views_select_own on public.room_seat_views;
create policy room_seat_views_select_own
  on public.room_seat_views
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- Sin políticas de INSERT/UPDATE/DELETE: las escrituras sólo llegan vía service_role.

-- -----------------------------------------------------------------------------
-- Realtime: sólo vistas filtradas y lobby. NUNCA rooms.
-- -----------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (
    select 1
      from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'room_seats'
  ) then
    alter publication supabase_realtime add table public.room_seats;
  end if;
  if not exists (
    select 1
      from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'room_seat_views'
  ) then
    alter publication supabase_realtime add table public.room_seat_views;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Funciones atómicas (service_role únicamente)
-- -----------------------------------------------------------------------------

-- Crea la sala en WAITING y registra al host en seat_id = 0.
create or replace function public.truco_create_room(
  p_room_id uuid,
  p_code text,
  p_config jsonb,
  p_host_user_id uuid,
  p_display_name text
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_constraint text;
begin
  insert into public.rooms (id, code, status, config, full_state, version, host_user_id)
  values (p_room_id, p_code, 'WAITING', p_config, null, 0, p_host_user_id);

  insert into public.room_seats (room_id, seat_id, user_id, display_name, connected, last_seen_at)
  values (p_room_id, 0, p_host_user_id, p_display_name, true, now());

  return 'ok';
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'rooms_code_key' then
      return 'code_taken';
    end if;
    raise;
end;
$$;

-- Reclama un asiento libre con la fila de la sala bloqueada (serializa joins).
create or replace function public.truco_join_seat(
  p_room_id uuid,
  p_seat_id int,
  p_user_id uuid,
  p_display_name text
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_room public.rooms%rowtype;
  v_player_count int;
  v_count int;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then
    return 'room_not_found';
  end if;
  if v_room.status <> 'WAITING' then
    return 'room_not_waiting';
  end if;
  if exists (select 1 from public.room_seats where room_id = p_room_id and user_id = p_user_id) then
    return 'already_seated';
  end if;

  v_player_count := (v_room.config ->> 'playerCount')::int;
  select count(*) into v_count from public.room_seats where room_id = p_room_id;
  if v_count >= v_player_count then
    return 'room_full';
  end if;
  if p_seat_id < 0 or p_seat_id >= v_player_count then
    raise exception 'truco_join_seat: seat % out of range for % players', p_seat_id, v_player_count;
  end if;
  if exists (select 1 from public.room_seats where room_id = p_room_id and seat_id = p_seat_id) then
    return 'seat_taken';
  end if;

  insert into public.room_seats (room_id, seat_id, user_id, display_name, connected, last_seen_at)
  values (p_room_id, p_seat_id, p_user_id, p_display_name, true, now());

  update public.rooms set version = version + 1 where id = p_room_id;
  return 'ok';
end;
$$;

-- Salida del lobby: libera asiento, transfiere host y abandona salas vacías.
create or replace function public.truco_leave_lobby(
  p_room_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_room public.rooms%rowtype;
  v_removed boolean := false;
  v_remaining int;
  v_next_host uuid;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then
    return null;
  end if;
  if v_room.status <> 'WAITING' then
    return jsonb_build_object('status', v_room.status, 'version', v_room.version, 'removed', false);
  end if;

  delete from public.room_seats where room_id = p_room_id and user_id = p_user_id;
  v_removed := found;

  select count(*) into v_remaining from public.room_seats where room_id = p_room_id;
  if v_remaining = 0 then
    update public.rooms
       set status = 'ABANDONED', version = version + 1
     where id = p_room_id
    returning * into v_room;
  else
    v_next_host := v_room.host_user_id;
    if v_room.host_user_id = p_user_id then
      select s.user_id into v_next_host
        from public.room_seats s
       where s.room_id = p_room_id
       order by s.seat_id
       limit 1;
    end if;
    update public.rooms
       set host_user_id = v_next_host,
           version = version + (case when v_removed then 1 else 0 end)
     where id = p_room_id
    returning * into v_room;
  end if;

  return jsonb_build_object('status', v_room.status, 'version', v_room.version, 'removed', v_removed);
end;
$$;

-- Optimistic locking: UPDATE rooms ... WHERE id = $1 AND version = $2, y en la
-- MISMA transacción upsert de las N filas de room_seat_views con la nueva versión.
-- Devuelve la nueva versión, o NULL si otra escritura ganó la carrera.
create or replace function public.truco_commit_room(
  p_room_id uuid,
  p_expected_version int,
  p_status text,
  p_full_state jsonb,
  p_views jsonb,
  p_reset_signals boolean default false,
  p_actor_user_id uuid default null,
  p_actor_connected boolean default true
)
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_version int;
begin
  update public.rooms
     set status = p_status,
         full_state = p_full_state,
         version = version + 1
   where id = p_room_id
     and version = p_expected_version
  returning version into v_version;

  if v_version is null then
    return null;
  end if;

  -- Zero-Cheating: cada vista sólo puede escribirse para el dueño real del asiento.
  if exists (
    select 1
      from jsonb_array_elements(coalesce(p_views, '[]'::jsonb)) as e
     where not exists (
       select 1
         from public.room_seats s
        where s.room_id = p_room_id
          and s.seat_id = (e ->> 'seat_id')::int
          and s.user_id = (e ->> 'user_id')::uuid
     )
  ) then
    raise exception 'truco_commit_room: view owner mismatch for room %', p_room_id;
  end if;

  insert into public.room_seat_views as v
         (room_id, seat_id, user_id, version, observation, last_events, team_signals, updated_at)
  select p_room_id,
         (e ->> 'seat_id')::int,
         (e ->> 'user_id')::uuid,
         v_version,
         e -> 'observation',
         coalesce(e -> 'last_events', '[]'::jsonb),
         '[]'::jsonb,
         now()
    from jsonb_array_elements(coalesce(p_views, '[]'::jsonb)) as e
  on conflict (room_id, seat_id) do update
     set user_id = excluded.user_id,
         version = excluded.version,
         observation = excluded.observation,
         last_events = excluded.last_events,
         team_signals = case when p_reset_signals then '[]'::jsonb else v.team_signals end,
         updated_at = excluded.updated_at;

  if p_actor_user_id is not null then
    update public.room_seats
       set connected = p_actor_connected,
           last_seen_at = now()
     where room_id = p_room_id
       and user_id = p_actor_user_id;
  end if;

  return v_version;
end;
$$;

-- Señas de equipo: sólo filas del mismo bando (seat_id % 2 = sender % 2), re-validado en SQL.
create or replace function public.truco_append_team_signal(
  p_room_id uuid,
  p_sender_seat int,
  p_seat_ids int[],
  p_signal jsonb,
  p_max_kept int default 24
)
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_count int;
begin
  if (p_signal ->> 'seatId')::int is distinct from p_sender_seat
     or (p_signal ->> 'teamId')::int is distinct from (p_sender_seat % 2) then
    raise exception 'truco_append_team_signal: signal does not match sender seat/team';
  end if;

  update public.room_seat_views v
     set team_signals = (
           select coalesce(jsonb_agg(t.elem order by t.ord), '[]'::jsonb)
             from (
               select x.elem, x.ord
                 from jsonb_array_elements(v.team_signals || jsonb_build_array(p_signal))
                      with ordinality as x(elem, ord)
                order by x.ord desc
                limit greatest(p_max_kept, 1)
             ) as t
         ),
         updated_at = now()
   where v.room_id = p_room_id
     and v.seat_id = any (p_seat_ids)
     and v.seat_id % 2 = p_sender_seat % 2;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Limpieza de salas viejas (programable con pg_cron, ver supabase/README.md).
create or replace function public.truco_cleanup_stale_rooms(
  p_max_age interval default interval '48 hours'
)
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_count int;
begin
  delete from public.rooms where updated_at < now() - p_max_age;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Supabase concede EXECUTE por defecto a anon/authenticated: se retira explícitamente.
revoke all on function public.truco_touch_updated_at() from public, anon, authenticated;
revoke all on function public.truco_create_room(uuid, text, jsonb, uuid, text) from public, anon, authenticated;
revoke all on function public.truco_join_seat(uuid, int, uuid, text) from public, anon, authenticated;
revoke all on function public.truco_leave_lobby(uuid, uuid) from public, anon, authenticated;
revoke all on function public.truco_commit_room(uuid, int, text, jsonb, jsonb, boolean, uuid, boolean) from public, anon, authenticated;
revoke all on function public.truco_append_team_signal(uuid, int, int[], jsonb, int) from public, anon, authenticated;
revoke all on function public.truco_cleanup_stale_rooms(interval) from public, anon, authenticated;

grant execute on function public.truco_create_room(uuid, text, jsonb, uuid, text) to service_role;
grant execute on function public.truco_join_seat(uuid, int, uuid, text) to service_role;
grant execute on function public.truco_leave_lobby(uuid, uuid) to service_role;
grant execute on function public.truco_commit_room(uuid, int, text, jsonb, jsonb, boolean, uuid, boolean) to service_role;
grant execute on function public.truco_append_team_signal(uuid, int, int[], jsonb, int) to service_role;
grant execute on function public.truco_cleanup_stale_rooms(interval) to service_role;
