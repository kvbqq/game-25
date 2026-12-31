begin;

create table game25_private.game_modules (
  code text primary key,
  rules_version integer not null check (rules_version > 0),
  default_config jsonb not null
);
insert into game25_private.game_modules values ('minority', 1, '{"rounds":5,"reveal":"after_game","negotiationSeconds":120,"votingSeconds":45}');

create table game25_private.engine_settings (
  singleton boolean primary key default true check (singleton),
  allow_small_games boolean not null default false
);
insert into game25_private.engine_settings default values;

create table game25_private.game_instances (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references game25_private.tournaments(id),
  module_code text not null references game25_private.game_modules(code),
  rules_version integer not null,
  config jsonb not null,
  config_locked boolean not null default false,
  phase text not null default 'rules' check (phase in ('rules', 'negotiation', 'voting', 'closed', 'revealed', 'completed', 'cancelled')),
  round_no integer,
  paused boolean not null default false,
  resume_timer boolean not null default false,
  timer_end timestamptz,
  timer_remaining_ms integer not null default 0 check (timer_remaining_ms between 0 and 3600000),
  reason text,
  created_at timestamptz not null default now(),
  unique (tournament_id, id)
);

alter table game25_private.tournaments
  add column current_game_id uuid,
  add column engine_version integer not null default 0,
  add column show_ranking boolean not null default false,
  add foreign key (id, current_game_id) references game25_private.game_instances(tournament_id, id);

create unique index game25_one_unfinished_game on game25_private.game_instances(tournament_id)
  where phase not in ('completed', 'cancelled');

create unique index game25_one_settlement_per_module on game25_private.game_instances(tournament_id, module_code)
  where phase = 'completed';

create table game25_private.game_roster (
  game_id uuid not null,
  tournament_id uuid not null,
  participant_id uuid not null,
  primary key (game_id, participant_id),
  foreign key (tournament_id, game_id) references game25_private.game_instances(tournament_id, id),
  foreign key (tournament_id, participant_id) references game25_private.participants(tournament_id, id)
);

create table game25_private.game_rounds (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references game25_private.game_instances(id),
  number integer not null check (number >= 0),
  result jsonb,
  close_reason text,
  revealed_at timestamptz,
  unique (game_id, number),
  unique (game_id, id),
  check (revealed_at is null or result is not null)
);

create table game25_private.game_decisions (
  game_id uuid not null,
  round_id uuid not null,
  participant_id uuid not null,
  primary key (game_id, round_id, participant_id),
  foreign key (game_id, round_id) references game25_private.game_rounds(game_id, id),
  foreign key (game_id, participant_id) references game25_private.game_roster(game_id, participant_id)
);

create table game25_private.minority_votes (
  game_id uuid not null,
  round_id uuid not null,
  participant_id uuid not null,
  color text not null check (color in ('red', 'blue', 'green')),
  primary key (round_id, participant_id),
  foreign key (game_id, round_id, participant_id) references game25_private.game_decisions(game_id, round_id, participant_id)
);

create table game25_private.score_ledger (
  game_id uuid not null,
  participant_id uuid not null,
  score integer not null check (score >= 0),
  place integer not null check (place > 0),
  units bigint not null check (units between 0 and 3603600),
  primary key (game_id, participant_id),
  foreign key (game_id, participant_id) references game25_private.game_roster(game_id, participant_id)
);

create table game25_private.engine_events (
  tournament_id uuid not null references game25_private.tournaments(id),
  version integer not null,
  game_id uuid references game25_private.game_instances(id),
  actor_id uuid not null,
  action text not null,
  phase text,
  round_no integer,
  reason text,
  created_at timestamptz not null default clock_timestamp(),
  primary key (tournament_id, version)
);

create table game25_private.lobby_events (
  id bigint generated always as identity primary key,
  tournament_id uuid not null references game25_private.tournaments(id),
  participant_id uuid references game25_private.participants(id),
  actor_id uuid not null,
  action text not null,
  created_at timestamptz not null default clock_timestamp()
);

alter table game25_private.game_modules enable row level security;
alter table game25_private.engine_settings enable row level security;
alter table game25_private.game_instances enable row level security;
alter table game25_private.game_roster enable row level security;
alter table game25_private.game_rounds enable row level security;
alter table game25_private.game_decisions enable row level security;
alter table game25_private.minority_votes enable row level security;
alter table game25_private.score_ledger enable row level security;
alter table game25_private.engine_events enable row level security;
alter table game25_private.lobby_events enable row level security;

create function game25_private.log_tournament_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is null or not game25_private.is_admin() then return new; end if;
  if tg_op = 'INSERT' then
    insert into game25_private.lobby_events (tournament_id, actor_id, action) values (new.id, auth.uid(), 'create');
    return new;
  end if;
  if new.status is distinct from old.status then
    insert into game25_private.lobby_events (tournament_id, actor_id, action)
      values (new.id, auth.uid(), case new.status when 'in_progress' then 'start' else 'finish' end);
  end if;
  if new.registration_open is distinct from old.registration_open then
    insert into game25_private.lobby_events (tournament_id, actor_id, action)
      values (new.id, auth.uid(), case when new.registration_open then 'open_registration' else 'close_registration' end);
  end if;
  return new;
end;
$$;

create trigger game25_log_tournament_change after insert or update of registration_open, status on game25_private.tournaments
for each row execute function game25_private.log_tournament_change();

create function game25_private.log_roster_change() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_action text;
begin
  if auth.uid() is null or not game25_private.is_admin() then return new; end if;
  if tg_op = 'INSERT' then v_action := 'add';
  elsif new.withdrawn_at is distinct from old.withdrawn_at then
    v_action := case when new.withdrawn_at is null then 'restore' else 'withdraw' end;
  elsif new.name is distinct from old.name then v_action := 'rename';
  elsif new.recovery_hash is distinct from old.recovery_hash then v_action := 'reset';
  end if;
  if v_action is not null then
    insert into game25_private.lobby_events (tournament_id, participant_id, actor_id, action)
      values (new.tournament_id, new.id, auth.uid(), v_action);
  end if;
  return new;
end;
$$;

create trigger game25_log_roster_change after insert or update of name, withdrawn_at, recovery_hash on game25_private.participants
for each row execute function game25_private.log_roster_change();

create function game25_private.game_is_open(p_tournament uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from game25_private.game_instances
    where tournament_id = p_tournament and phase not in ('completed', 'cancelled'));
$$;

create function game25_private.guard_tournament_game() returns trigger
language plpgsql set search_path = '' as $$
begin
  if ((new.registration_open and not old.registration_open)
      or (new.status = 'finished' and old.status <> 'finished'))
     and game25_private.game_is_open(old.id) then
    raise exception using message = 'game_active', errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger game25_guard_tournament_game before update of registration_open, status on game25_private.tournaments
for each row execute function game25_private.guard_tournament_game();

create function game25_private.guard_game_roster() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.withdrawn_at is not distinct from new.withdrawn_at then return new; end if;
  end if;
  if game25_private.game_is_open(new.tournament_id) then
    raise exception using message = 'game_active', errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger game25_guard_game_roster before insert or update of withdrawn_at on game25_private.participants
for each row execute function game25_private.guard_game_roster();

create function game25_private.running_ms(p_end timestamptz, p_remaining integer, p_now timestamptz)
returns integer language sql immutable set search_path = '' as $$
  select case when p_end is null then p_remaining
    else greatest(0, floor(extract(epoch from (p_end - p_now)) * 1000)::integer) end;
$$;

-- Pure rule for version 1. Empty teams never enter the comparison.
create function game25_private.minority_result(p_red integer, p_blue integer, p_green integer) returns jsonb
language sql immutable set search_path = '' as $$
  with teams(color, votes) as (values ('red', p_red), ('blue', p_blue), ('green', p_green)),
  sizes as (select count(*) as occupied, min(votes) as smallest from teams where votes > 0),
  outcome as (select case when occupied >= 2 and count(*) = 1 then min(color) end as winner, smallest
    from sizes left join teams on votes = smallest group by occupied, smallest)
  select jsonb_build_object('counts', jsonb_build_object('red', p_red, 'blue', p_blue, 'green', p_green),
    'validVotes', p_red + p_blue + p_green, 'winner', winner, 'pointsPerWinner',
    case when winner is null then 0 else greatest(1, (p_red + p_blue + p_green) / 3 - smallest + 1) end)
  from outcome;
$$;

create function game25_private.minority_round_result(p_round uuid) returns jsonb
language sql stable set search_path = '' as $$
  select game25_private.minority_result(count(*) filter (where color = 'red')::integer,
    count(*) filter (where color = 'blue')::integer, count(*) filter (where color = 'green')::integer)
  from game25_private.minority_votes where round_id = p_round;
$$;

-- A tie for places a..b has mean 5 * (2N - a - b) / (N - 1).
-- 360360 is divisible by every denominator N - 1 for the supported roster sizes.
create function game25_private.placement_units(p_size bigint, p_first bigint, p_last bigint) returns bigint
language sql immutable set search_path = '' as $$
  select case when p_size < 2 then 0 else 1801800 * (2 * p_size - p_first - p_last) / (p_size - 1) end;
$$;

create function game25_private.minority_post_scores(p_game uuid) returns void
language sql set search_path = '' as $$
  with scores as (
    select roster.participant_id, coalesce(sum(case when v.color = r.result->>'winner'
      then (r.result->>'pointsPerWinner')::integer else 0 end), 0)::integer as score
    from game25_private.game_roster roster
    left join game25_private.game_rounds r on r.game_id = roster.game_id and r.number > 0 and r.revealed_at is not null
    left join game25_private.minority_votes v on v.round_id = r.id and v.participant_id = roster.participant_id
    where roster.game_id = p_game group by roster.participant_id
  ), ordered as (
    select *, rank() over (order by score desc) as place,
      count(*) over (partition by score) as tied, count(*) over () as total from scores
  )
  insert into game25_private.score_ledger (game_id, participant_id, score, place, units)
  select p_game, participant_id, score, place, game25_private.placement_units(total, place, place + tied - 1)
    from ordered on conflict (game_id, participant_id) do nothing;
$$;

revoke all on function game25_private.game_is_open(uuid), game25_private.guard_tournament_game(),
  game25_private.guard_game_roster(), game25_private.log_tournament_change(), game25_private.log_roster_change(),
  game25_private.running_ms(timestamptz, integer, timestamptz),
  game25_private.minority_result(integer, integer, integer), game25_private.minority_round_result(uuid),
  game25_private.placement_units(bigint, bigint, bigint), game25_private.minority_post_scores(uuid)
  from public, anon, authenticated, service_role;

commit;
