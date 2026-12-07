-- =============================================================================
-- Truco Argentino PWA — Bots configurables por silla en salas online 2v2 y 3v3
--
-- Modelo de seguridad (Zero-Cheating):
--   * Bots ocupan filas en public.room_seats con is_bot = true y un UUID
--     sintético por silla (00000000-0000-4000-8000-000000000000..05).
--   * Ningún cliente humano puede coincidir con auth.uid() = bot_user_id, por
--     lo que RLS de public.room_seat_views impide leer manos de bots.
--   * Sólo service_role ejecuta truco_set_room_bot / truco_remove_room_bot /
--     truco_leave_lobby / truco_commit_room.
-- =============================================================================

alter table public.room_seats
  add column if not exists is_bot boolean not null default false;

alter table public.room_seats
  add column if not exists bot_id text;

alter table public.room_seats
  add column if not exists bot_difficulty text
    check (
      bot_difficulty is null
      or bot_difficulty in (
        'muy_facil',
        'facil',
        'normal',
        'dificil',
        'experto',
        'gran_maestro',
        'leyenda'
      )
    );

alter table public.room_seats
  add column if not exists bot_personality text
    check (
      bot_personality is null
      or bot_personality in (
        'equilibrado',
        'conservador',
        'agresivo',
        'estratega',
        'bluffer',
        'impredecible'
      )
    );

alter table public.room_seats
  drop constraint if exists room_seats_bot_fields_chk;

alter table public.room_seats
  add constraint room_seats_bot_fields_chk check (
    (not is_bot and bot_difficulty is null and bot_personality is null)
    or (is_bot and bot_difficulty is not null and bot_personality is not null)
  );

-- Asigna o actualiza un bot en una silla específica en salas 2v2 / 3v3 (WAITING).
-- Nunca pisa una silla ocupada por un jugador humano.
create or replace function public.truco_set_room_bot(
  p_room_id uuid,
  p_seat_id int,
  p_bot_user_id uuid,
  p_display_name text,
  p_bot_id text,
  p_bot_difficulty text,
  p_bot_personality text
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_room public.rooms%rowtype;
  v_player_count int;
  v_existing public.room_seats%rowtype;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then
    return 'room_not_found';
  end if;
  if v_room.status <> 'WAITING' then
    return 'room_not_waiting';
  end if;

  v_player_count := (v_room.config ->> 'playerCount')::int;
  if v_player_count <= 2 then
    return 'bots_not_allowed';
  end if;
  if p_seat_id < 0 or p_seat_id >= v_player_count then
    raise exception 'truco_set_room_bot: seat % out of range for % players', p_seat_id, v_player_count;
  end if;

  select * into v_existing
    from public.room_seats
   where room_id = p_room_id
     and seat_id = p_seat_id;

  if found and not v_existing.is_bot then
    return 'human_occupied';
  end if;

  insert into public.room_seats (
    room_id,
    seat_id,
    user_id,
    display_name,
    connected,
    last_seen_at,
    is_bot,
    bot_id,
    bot_difficulty,
    bot_personality
  )
  values (
    p_room_id,
    p_seat_id,
    p_bot_user_id,
    p_display_name,
    true,
    now(),
    true,
    p_bot_id,
    p_bot_difficulty,
    p_bot_personality
  )
  on conflict (room_id, seat_id) do update
    set user_id = excluded.user_id,
        display_name = excluded.display_name,
        connected = true,
        last_seen_at = now(),
        is_bot = true,
        bot_id = excluded.bot_id,
        bot_difficulty = excluded.bot_difficulty,
        bot_personality = excluded.bot_personality
   where public.room_seats.is_bot;

  if not found then
    return 'human_occupied';
  end if;

  update public.rooms set version = version + 1 where id = p_room_id;
  return 'ok';
end;
$$;

-- Quita un bot específico (p_seat_id) o todos los bots (p_seat_id is null) en WAITING.
create or replace function public.truco_remove_room_bot(
  p_room_id uuid,
  p_seat_id int default null
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_room public.rooms%rowtype;
  v_player_count int;
  v_existing public.room_seats%rowtype;
  v_deleted int := 0;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then
    return 'room_not_found';
  end if;
  if v_room.status <> 'WAITING' then
    return 'room_not_waiting';
  end if;

  if p_seat_id is null then
    delete from public.room_seats
     where room_id = p_room_id
       and is_bot;
    get diagnostics v_deleted = row_count;
    if v_deleted > 0 then
      update public.rooms set version = version + 1 where id = p_room_id;
    end if;
    return 'ok';
  end if;

  v_player_count := (v_room.config ->> 'playerCount')::int;
  if p_seat_id < 0 or p_seat_id >= v_player_count then
    raise exception 'truco_remove_room_bot: seat % out of range for % players', p_seat_id, v_player_count;
  end if;

  select * into v_existing
    from public.room_seats
   where room_id = p_room_id
     and seat_id = p_seat_id;

  if found and not v_existing.is_bot then
    return 'human_occupied';
  end if;

  delete from public.room_seats
   where room_id = p_room_id
     and seat_id = p_seat_id
     and is_bot;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    update public.rooms set version = version + 1 where id = p_room_id;
  end if;
  return 'ok';
end;
$$;

-- Salida del lobby: cuenta sólo humanos restantes, limpia bots si queda vacía y
-- transfiere host únicamente a un jugador humano.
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
  v_remaining_humans int;
  v_next_host uuid;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then
    return null;
  end if;
  if v_room.status <> 'WAITING' then
    return jsonb_build_object('status', v_room.status, 'version', v_room.version, 'removed', false);
  end if;

  delete from public.room_seats
   where room_id = p_room_id
     and user_id = p_user_id
     and not is_bot;
  v_removed := found;

  select count(*) into v_remaining_humans
    from public.room_seats
   where room_id = p_room_id
     and not is_bot;

  if v_remaining_humans = 0 then
    delete from public.room_seats
     where room_id = p_room_id
       and is_bot;
    update public.rooms
       set status = 'ABANDONED',
           version = version + 1
     where id = p_room_id
    returning * into v_room;
  else
    v_next_host := v_room.host_user_id;
    if v_room.host_user_id = p_user_id then
      select s.user_id into v_next_host
        from public.room_seats s
       where s.room_id = p_room_id
         and not s.is_bot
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

-- Soporta señas iniciales por equipo en p_views (e -> 'team_signals') al iniciar
-- o cambiar de mano, preservando señas existentes cuando no se resetean.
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
         coalesce(e -> 'team_signals', '[]'::jsonb),
         now()
    from jsonb_array_elements(coalesce(p_views, '[]'::jsonb)) as e
  on conflict (room_id, seat_id) do update
     set user_id = excluded.user_id,
         version = excluded.version,
         observation = excluded.observation,
         last_events = excluded.last_events,
         team_signals = case
           when p_reset_signals or jsonb_array_length(excluded.team_signals) > 0 then excluded.team_signals
           else v.team_signals
         end,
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

revoke all on function public.truco_set_room_bot(uuid, int, uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.truco_remove_room_bot(uuid, int) from public, anon, authenticated;
revoke all on function public.truco_leave_lobby(uuid, uuid) from public, anon, authenticated;
revoke all on function public.truco_commit_room(uuid, int, text, jsonb, jsonb, boolean, uuid, boolean) from public, anon, authenticated;

grant execute on function public.truco_set_room_bot(uuid, int, uuid, text, text, text, text) to service_role;
grant execute on function public.truco_remove_room_bot(uuid, int) to service_role;
grant execute on function public.truco_leave_lobby(uuid, uuid) to service_role;
grant execute on function public.truco_commit_room(uuid, int, text, jsonb, jsonb, boolean, uuid, boolean) to service_role;
