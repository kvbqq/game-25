begin;

alter table game25_private.game_instances drop constraint game_instances_phase_check;
alter table game25_private.game_instances add constraint game_instances_phase_check check (phase in (
  'rules', 'negotiation', 'voting', 'closed', 'revealed', 'market_summary', 'reward', 'completed', 'cancelled',
  'dict_roles', 'dict_nominate', 'dict_vote', 'dict_result', 'dict_discard', 'dict_enact', 'dict_law',
  'dict_final_talk', 'dict_final_vote', 'dict_winner', 'dict_identity', 'dict_reveal_roles',
  'dict_history', 'dict_abilities', 'dict_scoring'
));
alter table game25_private.score_ledger drop constraint score_ledger_score_check;
alter table game25_private.score_ledger add constraint score_ledger_score_check check (score >= -28);

insert into game25_private.game_modules values ('dictator', 1, '{
  "rounds":9,"reveal":"after_game","detective":"faction","rulesSeconds":90,"roleSeconds":60,
  "negotiationSeconds":180,"nominationSeconds":30,"votingSeconds":60,"discardSeconds":45,"enactSeconds":45,
  "resultSeconds":10,"lawSeconds":20,"finalTalkSeconds":180,"finalVoteSeconds":60,"winnerSeconds":12,
  "identitySeconds":12,"revealRolesSeconds":25,"historySeconds":20,"abilitiesSeconds":40,"scoringSeconds":25,
  "standingsSeconds":45
}');

create table game25_private.dictator_members (
  game_id uuid not null,
  participant_id uuid not null,
  role text not null check (role in ('democrat','detective','doctor','politician','fascist','dictator','agent','maverick')),
  seat integer not null check (seat between 1 and 15),
  primary key (game_id, participant_id),
  unique (game_id, seat),
  foreign key (game_id, participant_id) references game25_private.game_roster on delete cascade
);

create table game25_private.dictator_state (
  game_id uuid primary key references game25_private.game_instances on delete cascade,
  deck text[] not null check (cardinality(deck) = 30),
  drawn integer not null default 0 check (drawn between 0 and 30),
  turn integer not null default 0,
  phase_at timestamptz not null,
  seat integer not null default 0,
  leader uuid,
  deputy uuid,
  failed integer not null default 0 check (failed between 0 and 2),
  last_leader uuid,
  last_deputy uuid,
  review integer not null default 1,
  winner text check (winner in ('democrat', 'fascist')),
  final_counts jsonb
);

create table game25_private.dictator_attempts (
  game_id uuid not null references game25_private.dictator_state on delete cascade,
  turn integer not null,
  round integer not null,
  leader uuid not null,
  deputy uuid,
  votes_for integer,
  votes_against integer,
  approved boolean,
  cards text[],
  discarded integer,
  enacted integer,
  skipped boolean not null default false,
  primary key (game_id, turn)
);

create table game25_private.dictator_choices (
  game_id uuid not null references game25_private.dictator_state on delete cascade,
  turn integer not null,
  phase text not null,
  participant_id uuid not null,
  choice text not null,
  primary key (game_id, turn, phase, participant_id)
);

create table game25_private.dictator_abilities (
  id bigint generated always as identity primary key,
  game_id uuid not null references game25_private.dictator_state on delete cascade,
  round integer not null,
  actor uuid not null,
  target uuid not null,
  kind text not null check (kind in ('detective','doctor','politician','agent')),
  occurred_at timestamptz not null,
  blocked_by bigint references game25_private.dictator_abilities on delete set null,
  observation text,
  points integer,
  reveal_due timestamptz,
  revealed_at timestamptz,
  foreign key (game_id, actor) references game25_private.dictator_members on delete cascade,
  foreign key (game_id, target) references game25_private.dictator_members on delete cascade
);
create unique index dictator_once_per_round on game25_private.dictator_abilities (game_id, actor, round)
  where kind in ('doctor','detective');
create unique index dictator_once_per_game on game25_private.dictator_abilities (game_id, actor)
  where kind = 'politician';
create unique index dictator_unique_target on game25_private.dictator_abilities (game_id, kind, target)
  where kind in ('detective','agent','politician');
create index dictator_reveal_due on game25_private.dictator_abilities (game_id, reveal_due)
  where reveal_due is not null and revealed_at is null;

create table game25_private.dictator_events (
  id bigint generated always as identity primary key,
  game_id uuid not null references game25_private.dictator_state on delete cascade,
  kind text not null,
  target uuid,
  at timestamptz not null
);
create index dictator_events_game on game25_private.dictator_events (game_id, id);

alter table game25_private.dictator_members enable row level security;
alter table game25_private.dictator_state enable row level security;
alter table game25_private.dictator_attempts enable row level security;
alter table game25_private.dictator_choices enable row level security;
alter table game25_private.dictator_abilities enable row level security;
alter table game25_private.dictator_events enable row level security;
revoke all on game25_private.dictator_members, game25_private.dictator_state, game25_private.dictator_attempts,
  game25_private.dictator_choices, game25_private.dictator_abilities, game25_private.dictator_events
  from public, anon, authenticated, service_role;

create function game25_private.dict_faction(p_role text) returns text language sql immutable set search_path = '' as $$
  select case when p_role in ('democrat','detective','doctor') then 'democrat'
    when p_role in ('politician','fascist','dictator') then 'fascist' else 'neutral' end
$$;

create function game25_private.dict_observe(p_role text, p_variant text) returns text language sql immutable set search_path = '' as $$
  select case when p_role = 'dictator' then 'democrat' when p_variant = 'role' then p_role
    when game25_private.dict_faction(p_role) = 'democrat' then 'democrat' else 'not_democrat' end
$$;

create function game25_private.dict_phase(p_game uuid, p_phase text, p_setting text, p_at timestamptz)
returns void language sql set search_path = '' as $$
  update game25_private.dictator_state set phase_at = p_at where game_id = p_game;
  select game25_private.set_auto_phase(p_game, p_phase, (g.config->>p_setting)::integer, p_at)
    from game25_private.game_instances g where id = p_game
$$;

create function game25_private.dict_event(p_game uuid, p_kind text, p_target uuid, p_at timestamptz)
returns void language sql set search_path = '' as $$
  insert into game25_private.dictator_events (game_id, kind, target, at) values (p_game, p_kind, p_target, p_at)
$$;

create function game25_private.dict_deal(p_room uuid, p_game uuid, p_at timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  v_count int;
  v_config jsonb;
  v_scenario text;
  v_human uuid;
  v_role text;
  v_bots text[];
begin
  select count(*) into v_count from game25_private.game_roster where game_id = p_game;
  select g.config into strict v_config from game25_private.game_instances g where g.id = p_game;
  if (select is_test from game25_private.tournaments where id = p_room) then
    v_role := v_config->>'forcedRole';
    v_scenario := v_config->>'dictScenario';
  end if;
  select p.id into v_human from game25_private.game_roster r join game25_private.participants p on p.id = r.participant_id
    where r.game_id = p_game and not p.is_bot order by p.created_at, p.id limit 1;
  v_bots := array_fill('democrat'::text, array[v_count - 7 - case when v_count >= 14 then 1 else 0 end])
    || array['detective','doctor','politician','politician','dictator','agent','maverick'];
  if v_count >= 14 then v_bots := v_bots || 'fascist'::text; end if;
  if v_role is not null and (not (v_role = any(v_bots)) or v_human is null) then
    raise exception 'dictator invalid forced role';
  end if;
  with roles as (
    select role, row_number() over (order by random()) n
    from unnest(v_bots) with ordinality as r(role, order_no)
    where v_role is null or order_no <> array_position(v_bots, v_role)
  ), roster as (
    select r.participant_id, row_number() over (order by random()) n
    from game25_private.game_roster r where r.game_id = p_game and (v_role is null or r.participant_id <> v_human)
  ), seats as (
    select r.participant_id, row_number() over (order by (ranked->>'place')::integer, random()) as seat
    from game25_private.game_roster r join jsonb_array_elements(game25_private.official_ranking(p_room)) ranked
      on (ranked->>'id')::uuid = r.participant_id where r.game_id = p_game
  ), assigned as (
    select roster.participant_id, roles.role from roster join roles using (n)
    union all select v_human, v_role where v_role is not null
  )
  insert into game25_private.dictator_members (game_id, participant_id, role, seat)
    select p_game, participant_id, role, seat from assigned join seats using (participant_id);

  insert into game25_private.dictator_state (game_id, deck, phase_at) values (p_game,
    case v_scenario
      when 'democrat' then array['democrat','democrat','fascist','democrat','democrat','fascist','democrat','democrat','fascist',
        'democrat','democrat','fascist','democrat','democrat','fascist'] || array_fill('fascist'::text, array[15])
      when 'fascist' then array_fill('fascist'::text, array[15]) || array_fill('democrat'::text, array[10]) || array_fill('fascist'::text, array[5])
      else array(select case when i <= 10 then 'democrat' else 'fascist' end from generate_series(1,30) i order by random())
    end, p_at);
end;
$$;

create function game25_private.dict_convict(p_game uuid, p_target uuid, p_at timestamptz, p_nomination boolean)
returns boolean language plpgsql set search_path = '' as $$
begin
  update game25_private.dictator_abilities set revealed_at = p_at where game_id = p_game and kind = 'politician'
    and target = p_target and blocked_by is null and revealed_at is null;
  if not found then return false; end if;
  perform game25_private.dict_event(p_game, 'scandal', p_target, p_at);
  if p_nomination then
    perform game25_private.dict_event(p_game, 'nomination_rejected', p_target, p_at);
    update game25_private.game_instances set timer_end = greatest(timer_end, p_at) + interval '60 seconds'
      where id = p_game;
    delete from game25_private.dictator_choices where game_id = p_game and phase = 'dict_nominate'
      and turn = (select turn from game25_private.dictator_state where game_id = p_game);
    update game25_private.dictator_state set deputy = null where game_id = p_game;
  end if;
  return true;
end;
$$;

create function game25_private.dict_new_leader(p_game uuid, p_at timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  v_state game25_private.dictator_state;
  v_member game25_private.dictator_members;
  v_round int;
begin
  select * into strict v_state from game25_private.dictator_state where game_id = p_game;
  select round_no into strict v_round from game25_private.game_instances where id = p_game;
  for v_member in select * from game25_private.dictator_members where game_id = p_game
    order by (seat <= v_state.seat), seat
  loop
    if exists (select 1 from game25_private.dictator_abilities where game_id = p_game and kind = 'politician'
      and target = v_member.participant_id and blocked_by is null) then
      perform game25_private.dict_convict(p_game, v_member.participant_id, p_at, false);
    else
      update game25_private.dictator_state set seat = v_member.seat, leader = v_member.participant_id,
        deputy = null, turn = turn + 1 where game_id = p_game;
      insert into game25_private.dictator_attempts (game_id, turn, round, leader)
        values (p_game, v_state.turn + 1, v_round, v_member.participant_id);
      perform game25_private.dict_phase(p_game, 'negotiation', 'negotiationSeconds', p_at);
      perform game25_private.dict_event(p_game, 'leader', v_member.participant_id, p_at);
      return;
    end if;
  end loop;
  raise exception 'dictator no eligible leader';
end;
$$;

create function game25_private.dict_eligible(p_game uuid, p_phase text)
returns table (participant_id uuid) language sql stable set search_path = '' as $$
  select m.participant_id from game25_private.dictator_members m join game25_private.dictator_state s using (game_id)
    where m.game_id = p_game and (p_phase in ('dict_vote','dict_final_vote')
      or (p_phase in ('dict_nominate','dict_discard') and m.participant_id = s.leader)
      or (p_phase = 'dict_enact' and m.participant_id = s.deputy))
$$;

create function game25_private.dict_ready(p_game uuid, p_phase text, p_turn int) returns boolean language sql stable set search_path = '' as $$
  select bool_and(c.participant_id is not null) from game25_private.dict_eligible(p_game, p_phase) m
    left join game25_private.dictator_choices c on c.game_id = p_game and c.phase = p_phase and c.turn = p_turn
      and c.participant_id = m.participant_id
$$;

revoke all on function game25_private.dict_faction(text), game25_private.dict_observe(text,text),
  game25_private.dict_phase(uuid,text,text,timestamptz), game25_private.dict_event(uuid,text,uuid,timestamptz),
  game25_private.dict_deal(uuid,uuid,timestamptz), game25_private.dict_convict(uuid,uuid,timestamptz,boolean),
  game25_private.dict_new_leader(uuid,timestamptz), game25_private.dict_eligible(uuid,text),
  game25_private.dict_ready(uuid,text,int) from public, anon, authenticated, service_role;

commit;
