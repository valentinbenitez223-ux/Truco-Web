-- =============================================================================
-- Truco Argentino PWA — Multi-Armed Bandit (Thompson Sampling)
--
-- Modelo de seguridad:
--   * public.bandit_experiments -> sin acceso directo para anon/authenticated.
--                                  Sólo service_role (Edge Function /bandit).
--   * public.bandit_assignments -> sin acceso directo para anon/authenticated.
--                                  Consistencia por sesión vía UNIQUE(experiment_id, session_id).
--   * Mutaciones atómicas e idempotentes vía RPCs SECURITY DEFINER restringidas
--     exclusivamente a service_role.
-- =============================================================================

create table if not exists public.bandit_experiments (
  id          text not null check (char_length(trim(id)) between 1 and 64 and id ~ '^[a-z][a-z0-9_]{0,63}$'),
  arm_id      text not null check (char_length(trim(arm_id)) between 1 and 64 and arm_id ~ '^[a-z][a-z0-9_]{0,63}$'),
  config      jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object'),
  alpha       double precision not null default 1.0 check (alpha > 0),
  beta        double precision not null default 1.0 check (beta > 0),
  impressions bigint not null default 0 check (impressions >= 0),
  active      boolean not null default true,
  updated_at  timestamptz not null default now(),
  primary key (id, arm_id)
);

create index if not exists bandit_experiments_active_idx
  on public.bandit_experiments (id)
  where active = true;

-- Seed idempotente de experimentos iniciales
insert into public.bandit_experiments (id, arm_id, config, alpha, beta, impressions, active)
values
  ('interstitial_cadence', 'every_1', '{"interstitialEveryNMatches": 1}'::jsonb, 1.0, 1.0, 0, true),
  ('interstitial_cadence', 'every_2', '{"interstitialEveryNMatches": 2}'::jsonb, 1.0, 1.0, 0, true),
  ('interstitial_cadence', 'every_3', '{"interstitialEveryNMatches": 3}'::jsonb, 1.0, 1.0, 0, true),
  ('interstitial_cadence', 'none',    '{"interstitialEveryNMatches": 0}'::jsonb, 1.0, 1.0, 0, true),
  ('rewarded_offer_type', 'second_chance_and_cosmetic', '{"tournamentSecondChanceEnabled": true}'::jsonb,  1.0, 1.0, 0, true),
  ('rewarded_offer_type', 'cosmetic_only',              '{"tournamentSecondChanceEnabled": false}'::jsonb, 1.0, 1.0, 0, true)
on conflict (id, arm_id) do nothing;

create table if not exists public.bandit_assignments (
  id             uuid primary key default gen_random_uuid(),
  session_id     text not null check (char_length(session_id) between 8 and 128),
  experiment_id  text not null,
  arm_id         text not null,
  assigned_at    timestamptz not null default now(),
  reward_logged  boolean not null default false,
  reward_value   double precision null check (reward_value is null or (reward_value >= 0 and reward_value <= 1)),
  rewarded_at    timestamptz null,
  constraint bandit_assignments_exp_arm_fk
    foreign key (experiment_id, arm_id)
    references public.bandit_experiments (id, arm_id)
    on delete cascade,
  constraint bandit_assignments_exp_session_uniq
    unique (experiment_id, session_id)
);

create index if not exists bandit_assignments_session_exp_idx
  on public.bandit_assignments (session_id, experiment_id);

create index if not exists bandit_assignments_exp_arm_idx
  on public.bandit_assignments (experiment_id, arm_id);

-- -----------------------------------------------------------------------------
-- Row Level Security & Grants (zero direct client access)
-- -----------------------------------------------------------------------------

alter table public.bandit_experiments enable row level security;
alter table public.bandit_assignments enable row level security;

revoke all on table public.bandit_experiments, public.bandit_assignments from public, anon, authenticated;
grant all on table public.bandit_experiments, public.bandit_assignments to service_role;

-- -----------------------------------------------------------------------------
-- RPC 1: Upsert atómico de asignación (consistencia por sesión bajo concurrencia)
-- -----------------------------------------------------------------------------

create or replace function public.truco_bandit_upsert_assignment(
  p_experiment_id text,
  p_session_id text,
  p_arm_id text
)
returns table (
  assignment_id uuid,
  experiment_id text,
  arm_id text,
  config jsonb,
  assigned_at timestamptz,
  reward_logged boolean,
  reused boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inserted_id uuid;
begin
  insert into public.bandit_assignments (experiment_id, session_id, arm_id)
  values (p_experiment_id, p_session_id, p_arm_id)
  on conflict (experiment_id, session_id) do nothing
  returning id into v_inserted_id;

  return query
  select
    a.id,
    a.experiment_id,
    a.arm_id,
    e.config,
    a.assigned_at,
    a.reward_logged,
    (v_inserted_id is null) as reused
  from public.bandit_assignments a
  join public.bandit_experiments e
    on e.id = a.experiment_id
   and e.arm_id = a.arm_id
  where a.experiment_id = p_experiment_id
    and a.session_id = p_session_id
  limit 1;
end;
$$;

revoke all on function public.truco_bandit_upsert_assignment(text, text, text) from public, anon, authenticated;
grant execute on function public.truco_bandit_upsert_assignment(text, text, text) to service_role;

-- -----------------------------------------------------------------------------
-- RPC 2: Reporte atómico e idempotente de recompensa (Beta posterior update)
-- -----------------------------------------------------------------------------

create or replace function public.truco_bandit_report_outcome(
  p_assignment_id uuid,
  p_reward double precision
)
returns table (
  applied boolean,
  assignment_id uuid,
  experiment_id text,
  arm_id text,
  alpha double precision,
  beta double precision,
  impressions bigint
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_exp_id text;
  v_arm_id text;
  v_alpha double precision;
  v_beta double precision;
  v_impressions bigint;
begin
  if p_reward is null or p_reward < 0 or p_reward > 1 then
    raise exception 'INVALID_BANDIT_REWARD' using errcode = '22023';
  end if;

  update public.bandit_assignments a
     set reward_logged = true,
         reward_value = p_reward,
         rewarded_at = now()
   where a.id = p_assignment_id
     and a.reward_logged = false
   returning a.experiment_id, a.arm_id
    into v_exp_id, v_arm_id;

  if v_exp_id is null then
    return query
    select
      false as applied,
      a.id,
      a.experiment_id,
      a.arm_id,
      e.alpha,
      e.beta,
      e.impressions
    from public.bandit_assignments a
    join public.bandit_experiments e
      on e.id = a.experiment_id
     and e.arm_id = a.arm_id
    where a.id = p_assignment_id
    limit 1;
    return;
  end if;

  update public.bandit_experiments e
     set alpha = e.alpha + p_reward,
         beta = e.beta + (1.0 - p_reward),
         impressions = e.impressions + 1,
         updated_at = now()
   where e.id = v_exp_id
     and e.arm_id = v_arm_id
   returning e.alpha, e.beta, e.impressions
    into v_alpha, v_beta, v_impressions;

  return query
  select
    true as applied,
    p_assignment_id,
    v_exp_id,
    v_arm_id,
    v_alpha,
    v_beta,
    v_impressions;
end;
$$;

revoke all on function public.truco_bandit_report_outcome(uuid, double precision) from public, anon, authenticated;
grant execute on function public.truco_bandit_report_outcome(uuid, double precision) to service_role;
