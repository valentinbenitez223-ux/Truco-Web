-- =============================================================================
-- Truco Argentino PWA — Endurecimiento de auditoría backend (migración 0005)
--
-- Cambios incrementales sobre 0001..0004 (sin modificar migraciones previas):
--   1. public.truco_send_room_chat(): rate limit separado por kind
--      ('text': máx. 12 / 10 s; 'audio': máx. 3 / 30 s) por usuario y sala.
--   2. public.truco_commit_room(): concatena v.team_signals || excluded.team_signals
--      (con tope de 24 elementos) cuando p_reset_signals = false y
--      excluded.team_signals no está vacío, y registra abandoned_by_seat_id.
--   3. public.rooms.abandoned_by_seat_id (int nullable, check 0..5) +
--      actualización de truco_leave_lobby() y truco_commit_room() para guardarlo
--      cuando una sala pasa a 'ABANDONED'.
--   4. public.truco_cleanup_stale_competitions(): purga de competencias vencidas
--      en estado WAITING o FINISHED (ejecutable únicamente por service_role).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Columna rooms.abandoned_by_seat_id (nullable, 0..5)
-- -----------------------------------------------------------------------------

alter table public.rooms
  add column if not exists abandoned_by_seat_id int;

do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conname = 'rooms_abandoned_by_seat_id_chk'
       and conrelid = 'public.rooms'::regclass
  ) then
    alter table public.rooms
      add constraint rooms_abandoned_by_seat_id_chk
      check (abandoned_by_seat_id is null or abandoned_by_seat_id between 0 and 5);
  end if;
end;
$$;

comment on column public.rooms.abandoned_by_seat_id is
  'Asiento (0..5) que originó la transición de la sala a ABANDONED, si aplica.';

-- -----------------------------------------------------------------------------
-- 2. Índices de soporte para rate limit por kind y limpieza de competencias
-- -----------------------------------------------------------------------------

create index if not exists room_chat_messages_rate_kind_idx
  on public.room_chat_messages (room_id, user_id, kind, created_at desc);

create index if not exists competitions_stale_cleanup_idx
  on public.competitions (updated_at)
  where status in ('WAITING', 'FINISHED');

-- -----------------------------------------------------------------------------
-- 3. truco_leave_lobby(): persiste abandoned_by_seat_id si el lobby queda vacío
-- -----------------------------------------------------------------------------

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
  v_removed_seat_id int := null;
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
     and not is_bot
  returning seat_id into v_removed_seat_id;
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
           abandoned_by_seat_id = coalesce(v_removed_seat_id, abandoned_by_seat_id),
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

revoke all on function public.truco_leave_lobby(uuid, uuid) from public, anon, authenticated;
grant execute on function public.truco_leave_lobby(uuid, uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 4. truco_commit_room(): preserva/concatena team_signals (tope 24) y guarda
--    abandoned_by_seat_id al cerrar por abandono. Se reemplaza la firma de
--    8 argumentos para evitar sobrecargas ambiguas en PostgREST/RPC.
-- -----------------------------------------------------------------------------

drop function if exists public.truco_commit_room(uuid, int, text, jsonb, jsonb, boolean, uuid, boolean);

create or replace function public.truco_commit_room(
  p_room_id uuid,
  p_expected_version int,
  p_status text,
  p_full_state jsonb,
  p_views jsonb,
  p_reset_signals boolean default false,
  p_actor_user_id uuid default null,
  p_actor_connected boolean default true,
  p_abandoned_by_seat_id int default null
)
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_version int;
  v_abandoned_by_seat_id int;
begin
  v_abandoned_by_seat_id := p_abandoned_by_seat_id;
  if p_status = 'ABANDONED' and v_abandoned_by_seat_id is null and p_actor_user_id is not null then
    select s.seat_id
      into v_abandoned_by_seat_id
      from public.room_seats s
     where s.room_id = p_room_id
       and s.user_id = p_actor_user_id
     limit 1;
  end if;

  update public.rooms
     set status = p_status,
         full_state = p_full_state,
         abandoned_by_seat_id = case
           when p_status = 'ABANDONED' then coalesce(v_abandoned_by_seat_id, abandoned_by_seat_id)
           else abandoned_by_seat_id
         end,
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
         case
           when jsonb_typeof(e -> 'team_signals') = 'array' then e -> 'team_signals'
           else '[]'::jsonb
         end,
         now()
    from jsonb_array_elements(coalesce(p_views, '[]'::jsonb)) as e
  on conflict (room_id, seat_id) do update
     set user_id = excluded.user_id,
         version = excluded.version,
         observation = excluded.observation,
         last_events = excluded.last_events,
         team_signals = case
           when p_reset_signals then
             case
               when jsonb_array_length(excluded.team_signals) = 0 then '[]'::jsonb
               else (
                 select coalesce(jsonb_agg(t.elem order by t.ord), '[]'::jsonb)
                   from (
                     select x.elem, x.ord
                       from jsonb_array_elements(excluded.team_signals)
                            with ordinality as x(elem, ord)
                      order by x.ord desc
                      limit 24
                   ) as t
               )
             end
           when jsonb_array_length(excluded.team_signals) > 0 then (
             select coalesce(jsonb_agg(t.elem order by t.ord), '[]'::jsonb)
               from (
                 select x.elem, x.ord
                   from jsonb_array_elements(
                          (
                            case
                              when jsonb_typeof(v.team_signals) = 'array' then v.team_signals
                              else '[]'::jsonb
                            end
                          ) || excluded.team_signals
                        )
                        with ordinality as x(elem, ord)
                  order by x.ord desc
                  limit 24
               ) as t
           )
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

revoke all on function public.truco_commit_room(uuid, int, text, jsonb, jsonb, boolean, uuid, boolean, int) from public, anon, authenticated;
grant execute on function public.truco_commit_room(uuid, int, text, jsonb, jsonb, boolean, uuid, boolean, int) to service_role;

-- -----------------------------------------------------------------------------
-- 5. truco_send_room_chat(): rate limit separado ('text' vs 'audio')
-- -----------------------------------------------------------------------------

create or replace function public.truco_send_room_chat(
  p_room_id uuid,
  p_kind text,
  p_body text default null,
  p_audio_base64 text default null,
  p_audio_mime text default null,
  p_audio_duration_ms int default null,
  p_audio_size_bytes int default null,
  p_audio_waveform jsonb default null
)
returns public.room_chat_messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_room_status text;
  v_seat_id int;
  v_sender_name text;
  v_recent_count int;
  v_clean_body text;
  v_clean_mime text;
  v_clean_b64 text;
  v_row public.room_chat_messages;
begin
  v_uid := (select auth.uid());
  if v_uid is null then
    raise exception 'UNAUTHORIZED' using errcode = '28000';
  end if;

  select r.status
    into v_room_status
    from public.rooms r
   where r.id = p_room_id;

  if v_room_status is null then
    raise exception 'ROOM_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_room_status not in ('WAITING', 'PLAYING', 'FINISHED') then
    raise exception 'ROOM_CLOSED' using errcode = 'P0001';
  end if;

  select s.seat_id, s.display_name
    into v_seat_id, v_sender_name
    from public.room_seats s
   where s.room_id = p_room_id
     and s.user_id = v_uid
     and s.is_bot = false
   limit 1;

  if v_seat_id is null then
    raise exception 'NOT_A_MEMBER' using errcode = '42501';
  end if;

  if p_kind = 'text' then
    select count(*)
      into v_recent_count
      from public.room_chat_messages m
     where m.room_id = p_room_id
       and m.user_id = v_uid
       and m.kind = 'text'
       and m.created_at >= now() - interval '10 seconds';

    if v_recent_count >= 12 then
      raise exception 'RATE_LIMITED' using errcode = 'P0001';
    end if;
  elsif p_kind = 'audio' then
    select count(*)
      into v_recent_count
      from public.room_chat_messages m
     where m.room_id = p_room_id
       and m.user_id = v_uid
       and m.kind = 'audio'
       and m.created_at >= now() - interval '30 seconds';

    if v_recent_count >= 3 then
      raise exception 'RATE_LIMITED' using errcode = 'P0001';
    end if;
  else
    raise exception 'INVALID_CHAT_KIND' using errcode = '22023';
  end if;

  if p_kind = 'text' then
    v_clean_body := trim(
      regexp_replace(coalesce(p_body, ''), E'[\\x01-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]', '', 'g')
    );
    if char_length(v_clean_body) < 1 or char_length(v_clean_body) > 280 then
      raise exception 'INVALID_TEXT_BODY' using errcode = '22023';
    end if;

    insert into public.room_chat_messages (
      room_id,
      seat_id,
      user_id,
      sender_name,
      kind,
      body
    )
    values (
      p_room_id,
      v_seat_id,
      v_uid,
      v_sender_name,
      'text',
      v_clean_body
    )
    returning * into v_row;
  elsif p_kind = 'audio' then
    v_clean_b64 := regexp_replace(coalesce(p_audio_base64, ''), '[[:space:]]+', '', 'g');
    v_clean_mime := regexp_replace(trim(coalesce(p_audio_mime, '')), '[[:space:]"]+', '', 'g');

    if char_length(v_clean_b64) < 4 or char_length(v_clean_b64) > 540000 then
      raise exception 'INVALID_AUDIO_PAYLOAD' using errcode = '22023';
    end if;
    if v_clean_mime !~* '^audio/[a-z0-9.+_-]{1,32}(;codecs=[a-z0-9.,_-]{1,40})?$' then
      raise exception 'INVALID_AUDIO_MIME' using errcode = '22023';
    end if;
    if p_audio_duration_ms is null or p_audio_duration_ms < 300 or p_audio_duration_ms > 30000 then
      raise exception 'INVALID_AUDIO_DURATION' using errcode = '22023';
    end if;
    if p_audio_size_bytes is null or p_audio_size_bytes < 1 or p_audio_size_bytes > 393216 then
      raise exception 'INVALID_AUDIO_SIZE' using errcode = '22023';
    end if;
    if p_audio_waveform is not null and (
      jsonb_typeof(p_audio_waveform) <> 'array'
      or jsonb_array_length(p_audio_waveform) < 1
      or jsonb_array_length(p_audio_waveform) > 40
    ) then
      raise exception 'INVALID_AUDIO_WAVEFORM' using errcode = '22023';
    end if;

    insert into public.room_chat_messages (
      room_id,
      seat_id,
      user_id,
      sender_name,
      kind,
      audio_mime,
      audio_duration_ms,
      audio_size_bytes,
      audio_waveform
    )
    values (
      p_room_id,
      v_seat_id,
      v_uid,
      v_sender_name,
      'audio',
      v_clean_mime,
      p_audio_duration_ms,
      p_audio_size_bytes,
      p_audio_waveform
    )
    returning * into v_row;

    insert into public.room_chat_audio (
      message_id,
      room_id,
      audio_base64
    )
    values (
      v_row.id,
      p_room_id,
      v_clean_b64
    );
  end if;

  delete from public.room_chat_messages m
   where m.room_id = p_room_id
     and m.id in (
       select old.id
         from public.room_chat_messages old
        where old.room_id = p_room_id
        order by old.created_at desc, old.id desc
        offset 120
     );

  return v_row;
end;
$$;

revoke all on function public.truco_send_room_chat(uuid, text, text, text, text, int, int, jsonb) from public, anon;
grant execute on function public.truco_send_room_chat(uuid, text, text, text, text, int, int, jsonb) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Limpieza periódica de competencias viejas (service_role únicamente)
-- -----------------------------------------------------------------------------

create or replace function public.truco_cleanup_stale_competitions(
  p_max_age interval default interval '30 days'
)
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_count int;
begin
  delete from public.competitions
   where status in ('WAITING', 'FINISHED')
     and updated_at < now() - p_max_age;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.truco_cleanup_stale_competitions(interval) from public, anon, authenticated;
grant execute on function public.truco_cleanup_stale_competitions(interval) to service_role;
