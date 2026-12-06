-- =============================================================================
-- Truco Argentino PWA — Fase 2: Torneos Online (4/8/16 + bots Leyenda) y Ligas Online
--
-- Modelo de seguridad (Zero-Cheating & Autoridad de Servidor):
--   * public.competitions         -> SELECT sólo para miembros (truco_private.is_competition_member).
--   * public.competition_members  -> SELECT sólo para miembros de la misma competencia.
--   * Todas las mutaciones ocurren vía RPCs atómicas (service_role únicamente).
--   * public.rooms añade vínculo opcional a competencia/cruce y `allowed_user_ids`
--     para restringir salas de cruce 1v1 únicamente a los dos jugadores asignados.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Tablas principales
-- -----------------------------------------------------------------------------

create table if not exists public.competitions (
  id           uuid primary key default gen_random_uuid(),
  code         text unique not null check (code ~ '^[A-HJ-NP-Z2-9]{4}$'),
  kind         text not null check (kind in ('tournament', 'league')),
  status       text not null default 'WAITING' check (status in ('WAITING', 'ACTIVE', 'FINISHED')),
  name         text not null check (
                 char_length(name) between 1 and 32
                 and name !~ '[<>&"''`]'
               ),
  config       jsonb not null check (
                 jsonb_typeof(config) = 'object'
                 and jsonb_typeof(config -> 'targetScore') = 'number'
                 and (config ->> 'targetScore') in ('15', '30')
                 and jsonb_typeof(config -> 'withFlor') = 'boolean'
               ),
  host_user_id uuid not null,
  state        jsonb not null,
  version      int not null default 0 check (version >= 0),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists public.competition_members (
  competition_id uuid not null references public.competitions (id) on delete cascade,
  user_id        uuid not null,
  display_name   text not null check (
                   char_length(display_name) between 1 and 24
                   and display_name !~ '[<>&"''`]'
                 ),
  joined_at      timestamptz not null default now(),
  primary key (competition_id, user_id)
);

-- Índices
create index if not exists competitions_code_idx on public.competitions (code);
create index if not exists competitions_updated_at_idx on public.competitions (updated_at desc);
create index if not exists competition_members_user_id_idx on public.competition_members (user_id);

-- Trigger updated_at
drop trigger if exists competitions_touch_updated_at on public.competitions;
create trigger competitions_touch_updated_at
  before update on public.competitions
  for each row execute function public.truco_touch_updated_at();

-- -----------------------------------------------------------------------------
-- Extensión de public.rooms para salas vinculadas a un cruce de torneo/liga
-- -----------------------------------------------------------------------------

alter table public.rooms
  add column if not exists competition_id uuid references public.competitions (id) on delete set null;

alter table public.rooms
  add column if not exists competition_match_id text;

alter table public.rooms
  add column if not exists allowed_user_ids uuid[];

create index if not exists rooms_competition_match_idx
  on public.rooms (competition_id, competition_match_id)
  where competition_id is not null;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------

alter table public.competitions enable row level security;
alter table public.competition_members enable row level security;

revoke all on table public.competitions from public, anon, authenticated;
revoke all on table public.competition_members from public, anon, authenticated;

grant select on table public.competitions to authenticated;
grant select on table public.competition_members to authenticated;
grant all on table public.competitions, public.competition_members to service_role;

create or replace function truco_private.is_competition_member(p_competition_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.competition_members m
     where m.competition_id = p_competition_id
       and m.user_id = (select auth.uid())
  );
$$;

revoke all on function truco_private.is_competition_member(uuid) from public, anon;
grant execute on function truco_private.is_competition_member(uuid) to authenticated, service_role;

drop policy if exists competitions_select_members on public.competitions;
create policy competitions_select_members
  on public.competitions
  for select
  to authenticated
  using (truco_private.is_competition_member(id));

drop policy if exists competition_members_select_members on public.competition_members;
create policy competition_members_select_members
  on public.competition_members
  for select
  to authenticated
  using (truco_private.is_competition_member(competition_id));

-- -----------------------------------------------------------------------------
-- Realtime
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
       and tablename = 'competitions'
  ) then
    alter publication supabase_realtime add table public.competitions;
  end if;
  if not exists (
    select 1
      from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'competition_members'
  ) then
    alter publication supabase_realtime add table public.competition_members;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- RPCs atómicas (service_role únicamente)
-- -----------------------------------------------------------------------------

create or replace function public.truco_create_competition(
  p_id uuid,
  p_code text,
  p_kind text,
  p_status text,
  p_name text,
  p_config jsonb,
  p_host_user_id uuid,
  p_display_name text,
  p_state jsonb
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_constraint text;
begin
  insert into public.competitions (id, code, kind, status, name, config, host_user_id, state, version)
  values (p_id, p_code, p_kind, p_status, p_name, p_config, p_host_user_id, p_state, 0);

  insert into public.competition_members (competition_id, user_id, display_name)
  values (p_id, p_host_user_id, p_display_name);

  return 'ok';
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'competitions_code_key' then
      return 'code_taken';
    end if;
    raise;
end;
$$;

create or replace function public.truco_commit_competition(
  p_id uuid,
  p_expected_version int,
  p_status text,
  p_state jsonb,
  p_host_user_id uuid default null,
  p_add_member_user_id uuid default null,
  p_add_member_display_name text default null,
  p_remove_member_user_id uuid default null
)
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_version int;
begin
  update public.competitions
     set status = p_status,
         state = p_state,
         host_user_id = coalesce(p_host_user_id, host_user_id),
         version = version + 1
   where id = p_id
     and version = p_expected_version
  returning version into v_version;

  if v_version is null then
    return null;
  end if;

  if p_add_member_user_id is not null and p_add_member_display_name is not null then
    insert into public.competition_members (competition_id, user_id, display_name)
    values (p_id, p_add_member_user_id, p_add_member_display_name)
    on conflict (competition_id, user_id) do update
      set display_name = excluded.display_name;
  end if;

  if p_remove_member_user_id is not null then
    delete from public.competition_members
     where competition_id = p_id
       and user_id = p_remove_member_user_id;
  end if;

  return v_version;
end;
$$;

create or replace function public.truco_delete_competition(
  p_id uuid,
  p_expected_version int
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_count int;
begin
  delete from public.competitions
   where id = p_id
     and version = p_expected_version;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

create or replace function public.truco_create_competition_room(
  p_room_id uuid,
  p_code text,
  p_config jsonb,
  p_host_user_id uuid,
  p_display_name text,
  p_competition_id uuid,
  p_competition_match_id text,
  p_allowed_user_ids uuid[]
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_constraint text;
begin
  insert into public.rooms (
    id,
    code,
    status,
    config,
    full_state,
    version,
    host_user_id,
    competition_id,
    competition_match_id,
    allowed_user_ids
  )
  values (
    p_room_id,
    p_code,
    'WAITING',
    p_config,
    null,
    0,
    p_host_user_id,
    p_competition_id,
    p_competition_match_id,
    p_allowed_user_ids
  );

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

revoke all on function public.truco_create_competition(uuid, text, text, text, text, jsonb, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.truco_commit_competition(uuid, int, text, jsonb, uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.truco_delete_competition(uuid, int) from public, anon, authenticated;
revoke all on function public.truco_create_competition_room(uuid, text, jsonb, uuid, text, uuid, text, uuid[]) from public, anon, authenticated;

grant execute on function public.truco_create_competition(uuid, text, text, text, text, jsonb, uuid, text, jsonb) to service_role;
grant execute on function public.truco_commit_competition(uuid, int, text, jsonb, uuid, uuid, text, uuid) to service_role;
grant execute on function public.truco_delete_competition(uuid, int) to service_role;
grant execute on function public.truco_create_competition_room(uuid, text, jsonb, uuid, text, uuid, text, uuid[]) to service_role;
