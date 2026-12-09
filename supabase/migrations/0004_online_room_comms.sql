-- =============================================================================
-- Truco Argentino PWA — Chat en vivo, notas de audio y señalización de voz
--
-- Modelo de seguridad:
--   * public.room_chat_messages -> SELECT sólo miembros activos de la sala.
--                                  Publicada en supabase_realtime (sin audio crudo).
--   * public.room_chat_audio    -> SELECT sólo miembros activos de la sala.
--                                  Fuera de supabase_realtime para no inflar WAL.
--   * Toda inserción pasa por truco_send_room_chat() (SECURITY DEFINER + rate limit).
-- =============================================================================

create table if not exists public.room_chat_messages (
  id              uuid primary key default gen_random_uuid(),
  room_id         uuid not null references public.rooms (id) on delete cascade,
  seat_id         int not null check (seat_id between 0 and 5),
  user_id         uuid not null,
  sender_name     text not null check (char_length(sender_name) between 1 and 24),
  kind            text not null check (kind in ('text', 'audio')),
  body            text check (body is null or char_length(body) between 1 and 280),
  audio_mime      text check (
                    audio_mime is null
                    or audio_mime ~* '^audio/[a-z0-9.+_-]{1,32}(;[ ]*codecs=[a-z0-9.,_-]{1,40})?$'
                  ),
  audio_duration_ms int check (audio_duration_ms is null or audio_duration_ms between 300 and 30000),
  audio_size_bytes  int check (audio_size_bytes is null or audio_size_bytes between 1 and 393216),
  audio_waveform  jsonb check (
                    audio_waveform is null
                    or (
                      jsonb_typeof(audio_waveform) = 'array'
                      and jsonb_array_length(audio_waveform) between 1 and 40
                    )
                  ),
  created_at      timestamptz not null default now(),
  constraint room_chat_messages_kind_payload_chk check (
    (
      kind = 'text'
      and body is not null
      and audio_mime is null
      and audio_duration_ms is null
      and audio_size_bytes is null
    )
    or (
      kind = 'audio'
      and audio_mime is not null
      and audio_duration_ms is not null
      and audio_size_bytes is not null
    )
  )
);

create table if not exists public.room_chat_audio (
  message_id    uuid primary key references public.room_chat_messages (id) on delete cascade,
  room_id       uuid not null references public.rooms (id) on delete cascade,
  audio_base64  text not null check (char_length(audio_base64) between 4 and 540000),
  created_at    timestamptz not null default now()
);

create index if not exists room_chat_messages_room_created_idx
  on public.room_chat_messages (room_id, created_at desc);

create index if not exists room_chat_messages_rate_idx
  on public.room_chat_messages (room_id, user_id, created_at desc);

create index if not exists room_chat_audio_room_idx
  on public.room_chat_audio (room_id);

-- -----------------------------------------------------------------------------
-- Row Level Security & Grants
-- -----------------------------------------------------------------------------

alter table public.room_chat_messages enable row level security;
alter table public.room_chat_audio enable row level security;

revoke all on table public.room_chat_messages, public.room_chat_audio from public, anon, authenticated;
grant select on table public.room_chat_messages, public.room_chat_audio to authenticated;
grant all on table public.room_chat_messages, public.room_chat_audio to service_role;

drop policy if exists room_chat_messages_select_members on public.room_chat_messages;
create policy room_chat_messages_select_members
  on public.room_chat_messages
  for select
  to authenticated
  using (truco_private.is_room_member(room_id));

drop policy if exists room_chat_audio_select_members on public.room_chat_audio;
create policy room_chat_audio_select_members
  on public.room_chat_audio
  for select
  to authenticated
  using (truco_private.is_room_member(room_id));

-- -----------------------------------------------------------------------------
-- Realtime: sólo mensajes (metadatos + texto). room_chat_audio queda fuera.
-- -----------------------------------------------------------------------------

do $$
begin
  if not exists (
    select 1
      from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'room_chat_messages'
  ) then
    alter publication supabase_realtime add table public.room_chat_messages;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- RPC atómica con validación de membresía, anti-spam y límite de historial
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

  select count(*)
    into v_recent_count
    from public.room_chat_messages m
   where m.room_id = p_room_id
     and m.user_id = v_uid
     and m.created_at >= now() - interval '10 seconds';

  if v_recent_count >= 12 then
    raise exception 'RATE_LIMITED' using errcode = 'P0001';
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
  else
    raise exception 'INVALID_CHAT_KIND' using errcode = '22023';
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
