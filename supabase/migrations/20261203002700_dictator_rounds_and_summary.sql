begin;

alter table game25_private.game_instances drop constraint game_instances_phase_check;
alter table game25_private.game_instances add constraint game_instances_phase_check check (phase in (
  'rules', 'negotiation', 'voting', 'closed', 'revealed', 'market_summary', 'reward', 'completed', 'cancelled',
  'dict_roles', 'dict_nominate', 'dict_vote', 'dict_result', 'dict_discard', 'dict_enact', 'dict_law',
  'dict_final_talk', 'dict_final_vote', 'dict_winner', 'dict_identity', 'dict_reveal_roles',
  'dict_history', 'dict_abilities', 'dict_scoring', 'dict_summary'
));

update game25_private.game_modules set rules_version = 3 where code = 'dictator';

alter table game25_private.dictator_attempts add column deputy_discarded integer
  check (deputy_discarded between 1 and 3 and deputy_discarded <> discarded);

create function game25_private.dict_disqualified(p_game uuid,p_participant uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from game25_private.dictator_abilities
    where game_id = p_game and target = p_participant and kind = 'politician' and blocked_by is null)
$$;

-- Eligibility to take a future role is private until a conviction is announced.
-- Only this projection of completed decisions is visible while the game is live.
create function game25_private.dict_public_history(p_game uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('number',r.number,'law',r.result->>'law',
    'random',coalesce((r.result->>'random')::boolean,false),'attempts',a.attempts) order by r.number),'[]'::jsonb)
  from game25_private.game_rounds r
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('leader',x.leader,'deputy',x.deputy,'yes',x.votes_for,
      'no',x.votes_against,'approved',x.approved,'skipped',x.skipped) order by x.turn),'[]'::jsonb) as attempts
    from game25_private.dictator_attempts x where x.game_id = r.game_id and x.round = r.number
      and (x.skipped or x.approved is not null)
  ) a
  where r.game_id = p_game and (r.revealed_at is not null or jsonb_array_length(a.attempts) > 0)
$$;

-- Evidence is deliberately bounded. A single red hand can contain only red cards.
-- The result is a probability threshold, not a required tally.
create function game25_private.dict_bot_support(p_role text,p_ally boolean,p_lead int,p_deputy int,
  p_failed int,p_blue int,p_red int,p_seat int) returns integer
language sql immutable set search_path = '' as $$
  with factors as (
    select greatest(-4,least(6,2*p_deputy+p_lead)) as trust, p_seat % 7 - 3 as preference
  )
  select greatest(8,least(92,preference * 3 +
    case
      when p_role in ('politician','fascist') then
        case when p_ally then 70 else 32 end + 4*p_failed - case when p_blue = 4 and not p_ally then 14 else 0 end
      when p_role = 'dictator' then 48 + 2*trust + 7*p_failed - case when p_red = 4 then 8 else 0 end
      when p_role = 'maverick' then 42 - 2*trust + 9*p_failed
      when p_role = 'agent' then 50 + 4*trust + 8*p_failed - case when p_red = 4 then 5 else 0 end
      else 52 + 4*trust + 8*p_failed - case when p_red = 4 then 5 else 0 end
    end))
  from factors
$$;


create or replace function game25_private.dict_eligible(p_game uuid, p_phase text)
returns table (participant_id uuid) language sql stable set search_path = '' as $$
  select m.participant_id from game25_private.dictator_members m join game25_private.dictator_state s using (game_id)
    join game25_private.game_instances g on g.id = m.game_id
    where m.game_id = p_game and (p_phase = 'dict_final_vote'
      or (p_phase = 'dict_vote' and (g.rules_version < 3 or m.participant_id not in (s.leader,s.deputy)))
      or (p_phase in ('dict_nominate','dict_discard') and m.participant_id = s.leader)
      or (p_phase = 'dict_enact' and m.participant_id = s.deputy))
$$;

create or replace function game25_private.dict_convict(p_game uuid, p_target uuid, p_at timestamptz, p_nomination boolean)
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
    -- The same leader keeps the attempt and any remaining time.
    update game25_private.game_instances set phase = 'negotiation'
      where id = p_game and rules_version >= 3;
    update game25_private.dictator_state set phase_at = p_at where game_id = p_game
      and exists (select 1 from game25_private.game_instances where id = p_game and rules_version >= 3);
  end if;
  return true;
end;
$$;

create or replace function game25_private.dict_new_leader(p_game uuid, p_at timestamptz)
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
    if game25_private.dict_disqualified(p_game,v_member.participant_id) then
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


-- Called under the tournament lock from nomination or the legacy phase worker.
create function game25_private.dict_start_vote(p_game uuid,p_at timestamptz)
returns void language plpgsql set search_path = '' as $$
declare s game25_private.dictator_state;
begin
  select * into strict s from game25_private.dictator_state where game_id = p_game;
  if not game25_private.dict_can_target(p_game,s.deputy) then
    raise exception 'dictator invalid nominee at transition';
  end if;
  update game25_private.dictator_attempts set deputy = s.deputy where game_id = p_game and turn = s.turn;
  perform game25_private.dict_phase(p_game,'dict_vote','votingSeconds',p_at);
  perform game25_private.dict_event(p_game,'vote',null,p_at);
end;
$$;

create or replace function game25_private.dict_apply(p_game uuid, p_actor uuid, p_turn int, p_phase text,
  p_action text, p_value text, p_at timestamptz) returns jsonb language plpgsql set search_path = '' as $$
declare
  g game25_private.game_instances;
  s game25_private.dictator_state;
  a game25_private.dictator_attempts;
  v_role text;
  v_target uuid;
  v_target_role text;
  v_index int;
  v_block bigint;
  v_at timestamptz;
  v_old text;
  v_visible boolean := false;
begin
  select * into strict g from game25_private.game_instances where id = p_game;
  select * into s from game25_private.dictator_state where game_id = p_game;
  select role into v_role from game25_private.dictator_members where game_id = p_game and participant_id = p_actor;
  if not found then return jsonb_build_object('error','not_eligible'); end if;
  if g.paused then return jsonb_build_object('error','game_paused'); end if;
  if p_turn is distinct from s.turn or p_phase is distinct from g.phase then return jsonb_build_object('error','invalid_phase'); end if;
  if p_value ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    v_target := p_value::uuid;
    select role into v_target_role from game25_private.dictator_members where game_id = p_game and participant_id = v_target;
  end if;

  if p_action = 'ability' then
    if g.phase not in ('negotiation','dict_nominate','dict_vote','dict_result','dict_discard','dict_enact') then
      return jsonb_build_object('error','invalid_phase');
    end if;
    if v_role not in ('detective','doctor','politician','agent') or v_target_role is null or (v_target = p_actor and v_role <> 'doctor') then
      return jsonb_build_object('error','invalid_target');
    end if;
    if exists (select 1 from game25_private.dictator_abilities where game_id = p_game and kind = v_role
      and (v_role <> 'doctor' and target = v_target or actor = p_actor and
        (v_role = 'politician' or v_role in ('detective','doctor') and round = g.round_no))) then
      return jsonb_build_object('error','ability_used');
    end if;
    if v_role in ('politician','agent') then
      select id into v_block from game25_private.dictator_abilities
        where game_id = p_game and round = g.round_no and kind = 'doctor' and target = v_target;
      if v_role = 'politician' and v_block is null then
        v_at := p_at + (45 + floor(random()*46)) * interval '1 second';
      end if;
    end if;
    insert into game25_private.dictator_abilities (game_id,round,actor,target,kind,occurred_at,blocked_by,observation,points,reveal_due)
    values (p_game,g.round_no,p_actor,v_target,v_role,p_at,v_block,
      case when v_role = 'detective' then game25_private.dict_observe(v_target_role,g.config->>'detective') end,
      case when v_role = 'agent' then game25_private.dict_agent_hit(g.rules_version,v_target_role,v_block is not null) end,v_at);
    if v_at is not null and s.deputy = v_target and g.phase in ('negotiation','dict_nominate') then
      v_visible := game25_private.dict_convict(p_game,v_target,p_at,true);
    end if;
    return jsonb_build_object('ok',true,'public',v_visible);
  end if;

  if p_action in ('plan','nominate') then
    if p_actor <> s.leader or (p_action = 'plan' and g.phase <> 'negotiation')
      or (p_action = 'plan' and g.rules_version >= 3)
      or (p_action = 'nominate' and g.phase <> 'dict_nominate'
        and not (g.rules_version >= 3 and g.phase = 'negotiation')) then return jsonb_build_object('error','invalid_phase'); end if;
    if not game25_private.dict_can_target(p_game,v_target) then return jsonb_build_object('error','invalid_target'); end if;
    select choice into v_old from game25_private.dictator_choices where game_id = p_game and turn = p_turn
      and phase = 'dict_nominate' and participant_id = p_actor;
    if found then
      if v_old = p_value then return jsonb_build_object('ok',true); end if;
      return jsonb_build_object('error','already_voted');
    end if;
    if game25_private.dict_convict(p_game,v_target,p_at,true) then
      return jsonb_build_object('error','nomination_rejected','public',true);
    end if;
    if s.deputy is distinct from v_target then perform game25_private.dict_event(p_game,'nomination',v_target,p_at); end if;
    update game25_private.dictator_state set deputy = v_target where game_id = p_game;
    if p_action = 'nominate' then
      insert into game25_private.dictator_choices values (p_game,p_turn,'dict_nominate',p_actor,p_value);
      if g.rules_version >= 3 then perform game25_private.dict_start_vote(p_game,p_at); end if;
    end if;
    return jsonb_build_object('ok',true,'public',true);
  end if;

  if not exists (select 1 from game25_private.dict_eligible(p_game,p_phase) where participant_id = p_actor) then
    return jsonb_build_object('error','not_eligible');
  end if;
  if (p_action,p_phase) not in (('vote','dict_vote'),('discard','dict_discard'),('enact','dict_enact'),('discard_deputy','dict_enact'),('identify','dict_final_vote'))
    or (p_action = 'enact' and g.rules_version >= 3) or (p_action = 'discard_deputy' and g.rules_version < 3) then
    return jsonb_build_object('error','invalid_phase');
  end if;
  if (p_action = 'vote' and p_value not in ('yes','no')) or (p_action = 'identify' and v_target_role is null) then
    return jsonb_build_object('error','invalid_vote');
  end if;
  if p_action in ('discard','enact','discard_deputy') then
    select * into strict a from game25_private.dictator_attempts where game_id = p_game and turn = p_turn;
    if p_value !~ '^[1-3]$' then return jsonb_build_object('error','invalid_vote'); end if;
    v_index := p_value::int;
    if a.cards[v_index] is null or (p_phase = 'dict_enact' and v_index = a.discarded) then return jsonb_build_object('error','invalid_vote'); end if;
  end if;
  select choice into v_old from game25_private.dictator_choices where game_id = p_game and turn = p_turn
    and phase = p_phase and participant_id = p_actor;
  if found then
    if v_old = p_value then return jsonb_build_object('ok',true); end if;
    return jsonb_build_object('error','already_voted');
  end if;
  insert into game25_private.dictator_choices values (p_game,p_turn,p_phase,p_actor,p_value);
  -- Only aggregate vote progress is public. Hand and ability choices can be refreshed privately.
  return jsonb_build_object('ok',true,'public',p_action in ('vote','identify'));
end;
$$;

create or replace function public.game25_dictator_decide(p_tournament uuid,p_game uuid,p_turn int,p_phase text,
  p_request uuid,p_action text,p_value text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r game25_private.tournaments;
  v_actor uuid;
  v_fingerprint bytea;
  v_previous bytea;
  v_result jsonb;
begin
  if not game25_private.is_anonymous() then return jsonb_build_object('error','forbidden'); end if;
  if p_request is null or p_turn is null or p_phase is null or p_value is null or length(p_value) > 40 or p_action is null
    or p_action not in ('plan','nominate','vote','discard','enact','discard_deputy','ability','identify') then
    return jsonb_build_object('error','invalid_request');
  end if;
  select * into r from game25_private.tournaments where id = p_tournament for update;
  if not found then return jsonb_build_object('error','forbidden'); end if;
  select participant_id into v_actor from game25_private.player_sessions where tournament_id = p_tournament
    and user_id = auth.uid() and revoked_at is null;
  if not found then return jsonb_build_object('error','forbidden'); end if;
  v_fingerprint := game25_private.code_hash(jsonb_build_array('dictator',p_game,p_turn,p_phase,p_action,p_value)::text);
  select fingerprint into v_previous from game25_private.requests where tournament_id = p_tournament
    and actor_id = auth.uid() and request_id = p_request;
  if found then
    if v_previous = v_fingerprint then return jsonb_build_object('ok',true); end if;
    return jsonb_build_object('error','invalid_request');
  end if;
  if r.current_game_id is distinct from p_game or r.status <> 'in_progress' or not exists
    (select 1 from game25_private.dictator_state s where s.game_id = p_game) then
    return jsonb_build_object('error','invalid_phase');
  end if;
  v_result := game25_private.dict_apply(p_game,v_actor,p_turn,p_phase,p_action,p_value,clock_timestamp());
  if (v_result->>'public')::boolean then perform game25_private.bump(p_tournament); end if;
  if v_result ? 'ok' then
    insert into game25_private.requests (tournament_id,actor_id,request_id,fingerprint)
      values (p_tournament,auth.uid(),p_request,v_fingerprint);
  end if;
  return v_result - 'public';
end;
$$;

create or replace function game25_private.dict_advance(p_game uuid,p_at timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  g game25_private.game_instances;
  s game25_private.dictator_state;
  a game25_private.dictator_attempts;
  v_yes int;
  v_no int;
  v_index int;
  v_dem int;
  v_fas int;
begin
  select * into strict g from game25_private.game_instances where id = p_game;
  select * into strict s from game25_private.dictator_state where game_id = p_game;
  select * into a from game25_private.dictator_attempts where game_id = p_game and turn = s.turn;
  case g.phase
    when 'rules' then perform game25_private.dict_phase(p_game,'dict_roles','roleSeconds',p_at);
    when 'dict_roles' then
      update game25_private.game_instances set round_no = 1 where id = p_game;
      insert into game25_private.game_rounds (game_id,number) values (p_game,1);
      perform game25_private.dict_new_leader(p_game,p_at);
    when 'negotiation' then
      if g.rules_version >= 3 then
        -- Keep the elapsed clock and the same attempt while waiting for the leader.
        update game25_private.game_instances set phase = 'dict_nominate' where id = p_game;
      else perform game25_private.dict_phase(p_game,'dict_nominate','nominationSeconds',p_at); end if;
    when 'dict_nominate' then
      if s.deputy is null or not game25_private.dict_ready(p_game,g.phase,s.turn) then return; end if;
      if game25_private.dict_convict(p_game,s.deputy,p_at,true) then return; end if;
      perform game25_private.dict_start_vote(p_game,p_at);
    when 'dict_vote' then
      select count(*) filter (where choice = 'yes'), count(*) filter (where choice = 'no') into v_yes,v_no
        from game25_private.dictator_choices c join game25_private.dict_eligible(p_game,g.phase) e using (participant_id)
        where c.game_id = p_game and c.turn = s.turn and c.phase = g.phase;
      update game25_private.dictator_attempts set votes_for = v_yes,votes_against = v_no,
        approved = v_yes + v_no > 0 and v_yes >= v_no where game_id = p_game and turn = s.turn;
      if v_yes + v_no = 0 or v_yes < v_no then
        update game25_private.dictator_state set failed = failed + 1 where game_id = p_game;
        perform game25_private.dict_event(p_game,case when s.failed = 1 then 'rejected_twice' else 'rejected' end,null,p_at);
      else perform game25_private.dict_event(p_game,'approved',null,p_at); end if;
      perform game25_private.dict_phase(p_game,'dict_result','resultSeconds',p_at);
    when 'dict_result' then
      if a.approved then
        update game25_private.dictator_attempts set cards = s.deck[s.drawn+1:s.drawn+3]
          where game_id = p_game and turn = s.turn and cards is null;
        if not found then raise exception 'dictator cards already drawn'; end if;
        update game25_private.dictator_state set drawn = drawn + 3 where game_id = p_game;
        perform game25_private.dict_phase(p_game,'dict_discard','discardSeconds',p_at);
      elsif s.failed = 2 then
        update game25_private.dictator_state set drawn = drawn + 1 where game_id = p_game;
        perform game25_private.dict_law(p_game,s.deck[s.drawn+1],true,p_at);
      else perform game25_private.dict_new_leader(p_game,p_at); end if;
    when 'dict_discard' then
      select choice::int into strict v_index from game25_private.dictator_choices where game_id = p_game and turn = s.turn and phase = g.phase;
      update game25_private.dictator_attempts set discarded = v_index where game_id = p_game and turn = s.turn;
      perform game25_private.dict_phase(p_game,'dict_enact','enactSeconds',p_at);
    when 'dict_enact' then
      select choice::int into strict v_index from game25_private.dictator_choices where game_id = p_game and turn = s.turn and phase = g.phase;
      if g.rules_version >= 3 then
        update game25_private.dictator_attempts set deputy_discarded = v_index where game_id = p_game and turn = s.turn;
        v_index := 6 - a.discarded - v_index;
      end if;
      update game25_private.dictator_attempts set enacted = v_index where game_id = p_game and turn = s.turn;
      perform game25_private.dict_law(p_game,a.cards[v_index],false,p_at);
    when 'dict_law' then
      select count(*) filter (where result->>'law'='democrat'),count(*) filter (where result->>'law'='fascist')
        into v_dem,v_fas from game25_private.game_rounds where game_id = p_game and revealed_at is not null;
      if v_dem = 5 then
        update game25_private.dictator_state set winner = 'democrat' where game_id = p_game;
        if g.rules_version >= 3 then perform game25_private.dict_post_scores(p_game); end if;
        perform game25_private.dict_phase(p_game,'dict_winner','winnerSeconds',p_at);
      elsif v_fas = 5 then
        perform game25_private.dict_phase(p_game,'dict_final_talk','finalTalkSeconds',p_at);
      else
        update game25_private.game_instances set round_no = round_no + 1 where id = p_game;
        insert into game25_private.game_rounds (game_id,number) values (p_game,g.round_no+1);
        perform game25_private.dict_new_leader(p_game,p_at);
      end if;
    when 'dict_final_talk' then
      perform game25_private.dict_phase(p_game,'dict_final_vote','finalVoteSeconds',p_at);
      perform game25_private.dict_event(p_game,'last_chance',null,p_at);
    when 'dict_final_vote' then
      perform game25_private.dict_finish_votes(p_game);
      if g.rules_version >= 3 then perform game25_private.dict_post_scores(p_game); end if;
      perform game25_private.dict_phase(p_game,'dict_winner','winnerSeconds',p_at);
    when 'dict_winner' then perform game25_private.dict_phase(p_game,'dict_identity','identitySeconds',p_at);
    when 'dict_identity' then
      if g.rules_version >= 3 then
        update game25_private.game_instances set phase = 'dict_summary',timer_end = null,
          timer_remaining_ms = 0,paused = false where id = p_game;
        update game25_private.dictator_state set phase_at = p_at where game_id = p_game;
      else perform game25_private.dict_phase(p_game,'dict_reveal_roles','revealRolesSeconds',p_at); end if;
    when 'dict_reveal_roles' then perform game25_private.dict_phase(p_game,'dict_history','historySeconds',p_at);
    when 'dict_history' then
      if s.review < g.round_no then
        update game25_private.dictator_state set review = review + 1 where game_id = p_game;
        perform game25_private.dict_phase(p_game,'dict_history','historySeconds',p_at);
      else perform game25_private.dict_phase(p_game,'dict_abilities','abilitiesSeconds',p_at); end if;
    when 'dict_abilities' then perform game25_private.dict_phase(p_game,'dict_scoring','scoringSeconds',p_at);
    when 'dict_scoring' then
      perform game25_private.dict_post_scores(p_game);
      perform game25_private.dict_phase(p_game,'completed','standingsSeconds',p_at);
    when 'completed' then
      update game25_private.game_instances set timer_end = null,timer_remaining_ms = 0,paused = false where id = p_game;
      update game25_private.tournaments set current_game_id = null,show_ranking = true where id = g.tournament_id;
    else raise exception 'dictator unknown phase';
  end case;
end;
$$;

create or replace function game25_private.dict_config(p_config jsonb,p_test boolean,p_fast boolean) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_default jsonb;
  v_config jsonb;
  v_key text;
  v_seconds int;
begin
  select default_config into strict v_default from game25_private.game_modules where code = 'dictator';
  if p_fast then
    if not p_test then return jsonb_build_object('error','test_only'); end if;
    v_config := p_config;
    for v_key in select key from jsonb_each(v_default) where key like '%Seconds' loop
      v_config := v_config || jsonb_build_object(v_key,case when v_key = 'negotiationSeconds' then 9
        when v_key = 'finalTalkSeconds' then 7
        when v_key in ('nominationSeconds','votingSeconds','discardSeconds','enactSeconds','finalVoteSeconds') then 10 else 4 end);
    end loop;
    return v_config;
  end if;
  if (p_config ? 'forcedRole' or p_config ? 'dictScenario') and not p_test then return jsonb_build_object('error','test_only'); end if;
  if coalesce(p_config->>'detective',v_default->>'detective') not in ('faction','role') or coalesce(p_config->>'dictScenario','normal') not in ('normal','democrat','fascist','reject')
    or coalesce(p_config->>'forcedRole','') not in ('','democrat','detective','doctor','politician','fascist','dictator','agent','maverick') then
    return jsonb_build_object('error','invalid_config');
  end if;
  v_config := v_default || jsonb_build_object('detective',coalesce(p_config->>'detective',v_default->>'detective'));
  for v_key in select key from jsonb_each(v_default) where key like '%Seconds' loop
    if p_config ? v_key then
      v_seconds := game25_private.option_integer(p_config,v_key,1,3600);
      if v_seconds is null then return jsonb_build_object('error','invalid_config'); end if;
      v_config := v_config || jsonb_build_object(v_key,v_seconds);
    end if;
  end loop;
  if p_test and nullif(p_config->>'forcedRole','') is not null then
    v_config := v_config || jsonb_build_object('forcedRole',p_config->>'forcedRole');
  end if;
  if p_test and p_config ? 'dictScenario' then v_config := v_config || jsonb_build_object('dictScenario',p_config->>'dictScenario'); end if;
  return v_config;
end;
$$;

create or replace function game25_private.dict_bots(p_game uuid,p_at timestamptz) returns boolean
language plpgsql set search_path = '' as $$
declare
  g game25_private.game_instances;
  s game25_private.dictator_state;
  a game25_private.dictator_attempts;
  m record;
  v_action text;
  v_value text;
  v_pref text;
  v_result jsonb;
  v_public boolean := false;
  v_seed int;
  v_leader_trust int;
  v_deputy_trust int;
  v_ally boolean;
  v_dem int;
  v_fas int;
begin
  select g0.* into g from game25_private.game_instances g0 join game25_private.tournaments t on t.id = g0.tournament_id
    where g0.id = p_game and t.is_test and t.archived_at is null and t.current_game_id = p_game and not g0.paused;
  if not found or g.phase not in ('negotiation','dict_nominate','dict_vote','dict_discard','dict_enact','dict_final_vote') then return false; end if;
  select * into strict s from game25_private.dictator_state where game_id = p_game;
  select * into a from game25_private.dictator_attempts where game_id = p_game and turn = s.turn;
  select count(*) filter (where result->>'law'='democrat'), count(*) filter (where result->>'law'='fascist')
    into v_dem,v_fas from game25_private.game_rounds where game_id = p_game and revealed_at is not null;
  for m in select m0.* from game25_private.dictator_members m0 join game25_private.participants p on p.id = m0.participant_id
    where m0.game_id = p_game and p.is_bot
    and s.phase_at + (1 + m0.seat % 5) * interval '1 second' <= p_at order by m0.seat
  loop
    v_seed := (m.seat*31 + s.turn*17 + g.round_no*7) % 100;
    v_pref := case when game25_private.dict_faction(m.role) = 'fascist' then 'fascist' else 'democrat' end;
    if g.config->>'dictScenario' in ('democrat','fascist') then v_pref := g.config->>'dictScenario'; end if;

    -- Heuristics use only public history, the bot's own knowledge and its own previous actions.
    if g.phase = 'negotiation' and (m.role in ('doctor','detective') or
      m.role in ('politician','agent') and (g.round_no > 1 or v_seed < 15)) then
      select x.participant_id::text into v_value from game25_private.dictator_members x
        where x.game_id = p_game and (m.role = 'doctor' or x.participant_id <> m.participant_id)
        and not exists (select 1 from game25_private.dictator_abilities z where z.game_id = p_game and z.actor = m.participant_id
          and (m.role = 'politician' or m.role in ('detective','doctor') and z.round = g.round_no
            or m.role = 'detective' and z.target = x.participant_id
            or m.role = 'agent' and (z.target = x.participant_id or z.round = g.round_no)))
        and (m.role <> 'agent' or
          (g.rules_version < 2 and (game25_private.dict_trust(p_game,m.participant_id,x.participant_id) <= -2 or v_seed < 12))
          or (g.rules_version >= 2 and (game25_private.dict_trust(p_game,m.participant_id,x.participant_id) < 0
            or (g.round_no >= 3 and v_seed < 8 and game25_private.dict_trust(p_game,m.participant_id,x.participant_id) = 0))))
        order by case when m.role = 'politician' and game25_private.dict_faction(x.role) = 'fascist' and v_seed >= 8 then 10 else 0 end,
          (case when m.role in ('detective','agent') then 1 else -1 end) *
            game25_private.dict_trust(p_game,m.participant_id,x.participant_id),
          (x.seat + v_seed) % 15 limit 1;
      if v_value is not null then
        v_result := game25_private.dict_apply(p_game,m.participant_id,s.turn,g.phase,'ability',v_value,p_at);
        v_public := v_public or coalesce((v_result->>'public')::boolean,false);
      end if;
      continue;
    end if;

    if not exists (select 1 from game25_private.dict_eligible(p_game,g.phase) e where e.participant_id = m.participant_id)
      or exists (select 1 from game25_private.dictator_choices c where c.game_id = p_game and c.turn = s.turn
        and c.phase = g.phase and c.participant_id = m.participant_id) then continue; end if;
    case g.phase
      when 'dict_nominate' then
        v_action := 'nominate';
        select x.participant_id::text into v_value from game25_private.dictator_members x where x.game_id = p_game
          and game25_private.dict_can_target(p_game,x.participant_id)
          order by (case when m.role in ('politician','fascist') and game25_private.dict_faction(x.role) = 'fascist' then 8 else 0 end
            + game25_private.dict_trust(p_game,m.participant_id,x.participant_id)) desc,(x.seat + v_seed) % 15 limit 1;
      when 'dict_vote' then
        v_action := 'vote';
        v_value := case when g.config->>'dictScenario' = 'reject' then 'no'
          when g.config->>'dictScenario' in ('democrat','fascist') then 'yes'
          when g.rules_version >= 3 then null
          when m.role = 'maverick' and v_seed < 38 then 'no'
          when m.role = 'agent' and g.rules_version >= 2 then
            case when v_seed < 70 + 6 * game25_private.dict_trust(p_game,m.participant_id,s.deputy)
              + 4 * game25_private.dict_trust(p_game,m.participant_id,s.leader) + 18 * s.failed
              then 'yes' else 'no' end
          when s.failed = 1 or v_seed < 75 + game25_private.dict_trust(p_game,m.participant_id,s.deputy)*5 then 'yes' else 'no' end;
        if v_value is null then
          v_leader_trust := game25_private.dict_trust(p_game,m.participant_id,s.leader);
          v_deputy_trust := game25_private.dict_trust(p_game,m.participant_id,s.deputy);
          v_ally := m.role in ('politician','fascist') and exists (
            select 1 from game25_private.dictator_members x where x.game_id = p_game
              and x.participant_id in (s.leader,s.deputy) and game25_private.dict_faction(x.role) = 'fascist');
          v_value := case when v_seed < game25_private.dict_bot_support(m.role,v_ally,
            v_leader_trust,v_deputy_trust,s.failed,v_dem,v_fas,m.seat) then 'yes' else 'no' end;
        end if;
      when 'dict_discard' then
        v_action := 'discard';
        select i::text into v_value from generate_subscripts(a.cards,1) i order by (a.cards[i] = v_pref),(i+v_seed)%3 limit 1;
      when 'dict_enact' then
        v_action := case when g.rules_version >= 3 then 'discard_deputy' else 'enact' end;
        select i::text into v_value from generate_subscripts(a.cards,1) i where i <> a.discarded
          order by ((a.cards[i] = v_pref) = (g.rules_version < 3)) desc,(i+v_seed)%3 limit 1;
      when 'dict_final_vote' then
        v_action := 'identify';
        select x.participant_id::text into v_value from game25_private.dictator_members x where x.game_id = p_game
          and x.participant_id <> m.participant_id order by
          case when m.role in ('politician','fascist') and game25_private.dict_faction(x.role) = 'fascist' then 10 else 0 end,
          game25_private.dict_trust(p_game,m.participant_id,x.participant_id),(x.seat + v_seed)%15 limit 1;
      else continue;
    end case;
    if v_value is not null then
      v_result := game25_private.dict_apply(p_game,m.participant_id,s.turn,g.phase,v_action,v_value,p_at);
      v_public := v_public or coalesce((v_result->>'public')::boolean,false);
    end if;
  end loop;
  -- Make the early nomination after the bots' first window for abilities.
  if g.rules_version >= 3 and g.phase = 'negotiation' and exists (
    select 1 from game25_private.participants where id = s.leader and is_bot
  ) and s.phase_at + interval '5 seconds' <= p_at and p_at < g.timer_end then
    v_seed := (s.seat*31 + s.turn*17 + g.round_no*7) % 100;
    select x.participant_id::text into v_value from game25_private.dictator_members x
      join game25_private.dictator_members l on l.game_id = x.game_id and l.participant_id = s.leader
      where x.game_id = p_game and game25_private.dict_can_target(p_game,x.participant_id)
      order by (case when l.role in ('politician','fascist')
          and game25_private.dict_faction(x.role) = 'fascist' then 8 else 0 end
        + game25_private.dict_trust(p_game,s.leader,x.participant_id)) desc,(x.seat + v_seed) % 15 limit 1;
    if v_value is not null then
      v_result := game25_private.dict_apply(p_game,s.leader,s.turn,g.phase,'nominate',v_value,p_at);
      v_public := v_public or coalesce((v_result->>'public')::boolean,false);
    end if;
  end if;
  return v_public;
end;
$$;

create or replace function public.game25_engine_change(p_tournament uuid, p_game uuid, p_version integer, p_request uuid,
  p_action text, p_options jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_game game25_private.game_instances;
  v_prior game25_private.requests;
  v_hash bytea;
  v_out jsonb;
  v_now timestamptz;
  v_reason text;
  v_round integer;
  v_result jsonb;
  v_players integer;
  v_ms integer;
  v_seconds integer;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_request is null or p_action is null or length(p_action) > 40 or p_options is null
    or jsonb_typeof(p_options) <> 'object' or octet_length(p_options::text) > 2048 then
    return jsonb_build_object('error', 'invalid_request');
  end if;
  select * into v_room from game25_private.tournaments where id = p_tournament and owner_id = auth.uid() for update;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  v_hash := game25_private.code_hash(jsonb_build_array('engine', p_action, p_game, p_version, p_options)::text);
  select * into v_prior from game25_private.requests where tournament_id = p_tournament and actor_id = auth.uid() and request_id = p_request;
  if found then
    if v_prior.fingerprint <> v_hash then return jsonb_build_object('error', 'invalid_request'); end if;
    return jsonb_build_object('ok', true);
  end if;

  select * into v_game from game25_private.game_instances where id = v_room.current_game_id;
  if p_action = 'prepare' or not coalesce(v_game.automatic, false) or v_game.phase = 'cancelled' then
    if p_action = 'prepare' and coalesce(p_options->>'mode', 'automatic') not in ('manual', 'automatic') then
      return jsonb_build_object('error', 'invalid_config');
    end if;
    if p_action = 'prepare' and p_options->>'module' in ('market','dictator') and p_options->>'mode' = 'manual' then
      return jsonb_build_object('error', 'invalid_config');
    end if;
    v_out := game25_private.manual_engine_change(p_tournament, p_game, p_version, p_request, p_action, p_options);
    if p_action = 'prepare' and v_out ? 'ok' and coalesce(p_options->>'mode', 'automatic') = 'automatic' then
      update game25_private.game_instances set automatic = true, config = case when module_code = 'minority' then config ||
        '{"rulesSeconds":30,"negotiationSeconds":180,"votingSeconds":30,"resultSeconds":20,"standingsSeconds":45,"closeWhenReady":true}'::jsonb else config end
      where id = (select current_game_id from game25_private.tournaments where id = p_tournament);
    end if;
    return v_out;
  end if;

  if v_room.status <> 'in_progress' then return jsonb_build_object('error', 'invalid_phase'); end if;
  if p_version is distinct from v_room.engine_version or p_game is distinct from v_game.id then
    return jsonb_build_object('error', 'state_changed');
  end if;
  v_now := clock_timestamp();
  v_reason := nullif(btrim(p_options->>'reason'), '');
  if char_length(v_reason) > 160 then return jsonb_build_object('error', 'invalid_reason'); end if;
  if v_game.paused and p_action not in ('resume', 'cancel', 'finish_game', 'timer_extend') then
    return jsonb_build_object('error', 'game_paused');
  end if;

  case p_action
    when 'configure', 'fast_profile' then
      if v_game.phase <> 'rules' or v_game.config_locked then return jsonb_build_object('error', 'config_locked'); end if;
      if v_game.module_code = 'dictator' then
        v_result := game25_private.dict_config(case when p_action = 'fast_profile' then v_game.config else p_options end,
          v_room.is_test,p_action = 'fast_profile');
        if v_result ? 'error' then return v_result; end if;
      elsif p_action = 'fast_profile' then
        if not v_room.is_test then return jsonb_build_object('error', 'test_only'); end if;
        v_result := v_game.config || '{"rulesSeconds":3,"negotiationSeconds":5,"votingSeconds":12,"resultSeconds":3,"standingsSeconds":6,"closeWhenReady":true}'::jsonb;
        if v_game.module_code = 'market' then
          v_result := v_result || '{"summarySeconds":5,"rewardSeconds":20}'::jsonb;
        end if;
      else
        v_result := jsonb_build_object(
          'rounds', game25_private.option_integer(p_options, 'rounds', 1, 20),
          'reveal', case when v_game.module_code = 'market' then 'each_round' else p_options->>'reveal' end,
          'rulesSeconds', game25_private.option_integer(p_options, 'rulesSeconds', 1, 3600),
          'negotiationSeconds', game25_private.option_integer(p_options, 'negotiationSeconds', 1, 3600),
          'votingSeconds', game25_private.option_integer(p_options, 'votingSeconds', 1, 3600),
          'resultSeconds', game25_private.option_integer(p_options, 'resultSeconds', 1, 3600),
          'standingsSeconds', game25_private.option_integer(p_options, 'standingsSeconds', 1, 3600),
          'closeWhenReady', true);
        if v_game.module_code = 'market' then
          v_result := v_result || jsonb_build_object(
            'summarySeconds', game25_private.option_integer(p_options, 'summarySeconds', 1, 3600),
            'rewardSeconds', game25_private.option_integer(p_options, 'rewardSeconds', 1, 3600));
          if coalesce(p_options->>'botMode', 'mixed') not in ('mixed', 'high') then
            return jsonb_build_object('error', 'invalid_config');
          end if;
          if p_options->>'botMode' = 'high' and not v_room.is_test then
            return jsonb_build_object('error', 'test_only');
          end if;
          if v_room.is_test then v_result := v_result || jsonb_build_object('botMode', coalesce(p_options->>'botMode', 'mixed')); end if;
        end if;
        if exists (select 1 from jsonb_each(v_result) where value = 'null'::jsonb)
            or v_result->>'reveal' not in ('each_round', 'after_game') or jsonb_typeof(v_result->'closeWhenReady') <> 'boolean' then
          return jsonb_build_object('error', 'invalid_config');
        end if;
      end if;
      update game25_private.game_instances set config = v_result where id = p_game;
    when 'begin_game', 'begin_trial' then
      if v_game.phase <> 'rules' or v_game.config_locked then return jsonb_build_object('error', 'invalid_phase'); end if;
      if not game25_private.automation_ready() then return jsonb_build_object('error', 'automation_unavailable'); end if;
      select count(*) into v_players from game25_private.participants where tournament_id = p_tournament and withdrawn_at is null;
      if v_players < (select case when allow_small_games and v_game.module_code = 'minority' then 2 else 12 end
        from game25_private.engine_settings where singleton) then
        return jsonb_build_object('error', 'too_few_players');
      end if;
      if v_game.module_code = 'dictator' then
        if p_action = 'begin_trial' then return jsonb_build_object('error','invalid_phase'); end if;
        if v_game.config->>'forcedRole' = 'fascist' and v_players < 14 then return jsonb_build_object('error','invalid_config'); end if;
        if v_game.config ? 'forcedRole' and not exists (select 1 from game25_private.participants
          where tournament_id = p_tournament and withdrawn_at is null and not is_bot) then return jsonb_build_object('error','invalid_config'); end if;
      end if;
      insert into game25_private.game_roster (game_id, tournament_id, participant_id)
        select p_game, p_tournament, id from game25_private.participants where tournament_id = p_tournament and withdrawn_at is null;
      if v_game.module_code = 'market' then perform game25_private.market_deal(p_game); end if;
      if v_game.module_code = 'dictator' then perform game25_private.dict_deal(p_tournament,p_game,v_now); end if;
      update game25_private.game_instances set config_locked = true, auto_trial = p_action = 'begin_trial' where id = p_game;
      perform game25_private.set_auto_phase(p_game, 'rules', (v_game.config->>'rulesSeconds')::integer, v_now);
    when 'pause' then
      if v_game.timer_end is null then return jsonb_build_object('error', 'invalid_phase'); end if;
      update game25_private.game_instances set paused = true,
        timer_remaining_ms = game25_private.running_ms(timer_end, timer_remaining_ms, v_now), timer_end = null where id = p_game;
    when 'resume' then
      if not v_game.paused then return jsonb_build_object('error', 'invalid_phase'); end if;
      update game25_private.game_instances set paused = false, timer_end = v_now + timer_remaining_ms * interval '1 millisecond' where id = p_game;
    when 'timer_extend' then
      if v_game.timer_end is null and not v_game.paused then return jsonb_build_object('error', 'invalid_timer'); end if;
      v_seconds := game25_private.option_integer(p_options, 'seconds', 1, 900);
      v_ms := game25_private.running_ms(v_game.timer_end, v_game.timer_remaining_ms, v_now);
      if v_seconds is null or v_ms + v_seconds * 1000 > 3600000 then return jsonb_build_object('error', 'invalid_timer'); end if;
      v_ms := v_ms + v_seconds * 1000;
      update game25_private.game_instances set timer_remaining_ms = v_ms,
        timer_end = case when not paused then v_now + v_ms * interval '1 millisecond' end where id = p_game;
    when 'skip_leader' then
      if v_game.module_code <> 'dictator' or v_game.phase not in ('negotiation','dict_nominate') then
        return jsonb_build_object('error','invalid_phase');
      end if;
      if v_reason is null then return jsonb_build_object('error','invalid_reason'); end if;
      if game25_private.dict_ready(p_game,'dict_nominate',(select turn from game25_private.dictator_state where game_id = p_game)) then
        return jsonb_build_object('error','invalid_phase');
      end if;
      update game25_private.dictator_attempts set skipped = true where game_id = p_game
        and turn = (select turn from game25_private.dictator_state where game_id = p_game);
      perform game25_private.dict_new_leader(p_game,v_now);
    when 'skip_phase' then
      if v_game.timer_end is null then return jsonb_build_object('error', 'invalid_phase'); end if;
      if v_game.phase = 'reward' then return jsonb_build_object('error', 'invalid_phase'); end if;
      if v_game.phase = 'voting' and v_reason is null then return jsonb_build_object('error', 'invalid_reason'); end if;
      if v_game.module_code = 'market' and v_game.phase = 'market_summary' then
        return jsonb_build_object('error', 'invalid_phase');
      end if;
      if v_game.module_code = 'dictator' then
        if v_game.phase in ('dict_nominate','dict_discard','dict_enact') then return jsonb_build_object('error','invalid_phase'); end if;
        if v_reason is null then return jsonb_build_object('error','invalid_reason'); end if;
        perform game25_private.dict_advance(p_game,v_now);
        perform game25_private.auto_event(p_tournament,p_game,p_action,auth.uid(),v_reason);
      else perform game25_private.advance_auto_phase(p_tournament, p_game, v_now, auth.uid(), v_reason); end if;
    when 'finish_dictator_summary' then
      if v_game.module_code <> 'dictator' or v_game.rules_version < 3 or v_game.phase <> 'dict_summary' then
        return jsonb_build_object('error','invalid_phase');
      end if;
      perform game25_private.dict_phase(p_game,'completed','standingsSeconds',v_now);
    when 'finish_game' then
      if v_game.module_code = 'dictator' then return jsonb_build_object('error','invalid_phase'); end if;
      if v_game.phase in ('rules', 'completed', 'market_summary', 'reward') then return jsonb_build_object('error', 'invalid_phase'); end if;
      select max(number) into v_round from game25_private.game_rounds where game_id = p_game and number > 0 and revealed_at is not null;
      if v_round is null then return jsonb_build_object('error', 'invalid_phase'); end if;
      if v_reason is null then return jsonb_build_object('error', 'invalid_reason'); end if;
      if v_game.module_code = 'market' then
        update game25_private.game_instances set round_no = v_round, reason = v_reason where id = p_game;
        perform game25_private.set_auto_phase(p_game, 'market_summary', (v_game.config->>'summarySeconds')::integer, v_now);
      else
        perform game25_private.auto_finish(p_game, v_round, v_now, v_reason);
      end if;
    when 'cancel' then
      if v_game.phase = 'completed' or (v_game.module_code = 'dictator' and exists (
        select 1 from game25_private.dictator_state where game_id = p_game and winner is not null
      )) or (v_game.module_code = 'dictator' and (select count(*) from game25_private.game_rounds
        where game_id = p_game and result->>'law'='democrat') = 5) then return jsonb_build_object('error', 'invalid_phase'); end if;
      if v_reason is null then return jsonb_build_object('error', 'invalid_reason'); end if;
      update game25_private.game_instances set phase = 'cancelled', reason = v_reason, timer_end = null,
        timer_remaining_ms = 0, paused = false, resume_timer = false where id = p_game;
    else return jsonb_build_object('error', 'invalid_phase');
  end case;

  if p_action <> 'skip_phase' then perform game25_private.auto_event(p_tournament, p_game, p_action, auth.uid(), v_reason); end if;
  insert into game25_private.requests (tournament_id, actor_id, request_id, fingerprint) values (p_tournament, auth.uid(), p_request, v_hash);
  perform game25_private.bump(p_tournament);
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function game25_private.dict_projection(p_game uuid,p_admin boolean,p_player uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  g game25_private.game_instances;
  s game25_private.dictator_state;
  a game25_private.dictator_attempts;
  m game25_private.dictator_members;
  v_config jsonb;
  v_roster jsonb := '[]';
  v_laws jsonb := '[]';
  v_events jsonb := '[]';
  v_readiness jsonb;
  v_round uuid;
  v_total int := 0;
  v_submitted int := 0;
  v_own jsonb;
  v_all_roles jsonb;
  v_identity uuid;
  v_history jsonb;
  v_abilities jsonb;
  v_scores jsonb;
  v_controls boolean := false;
  v_choice text;
  v_candidates jsonb;
  v_hand jsonb;
  v_known jsonb;
  v_actions jsonb;
  v_live_ability boolean;
begin
  select * into strict g from game25_private.game_instances where id = p_game;
  v_config := case when p_admin and not g.config_locked then g.config else g.config - 'forcedRole' - 'dictScenario' end;
  select * into s from game25_private.dictator_state where game_id = p_game;
  select * into a from game25_private.dictator_attempts where game_id = p_game and turn = s.turn;
  select id into v_round from game25_private.game_rounds where game_id = p_game and number = g.round_no;
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'seat',d.seat,'convicted',exists (
    select 1 from game25_private.dictator_abilities z where z.game_id = p_game and z.target = p.id and z.kind = 'politician'
      and z.revealed_at is not null)) order by d.seat),'[]') into v_roster
    from game25_private.dictator_members d join game25_private.participants p on p.id = d.participant_id where d.game_id = p_game;
  select coalesce(jsonb_agg(r.result || jsonb_build_object('number',r.number) order by r.number),'[]') into v_laws
    from game25_private.game_rounds r where r.game_id = p_game and r.revealed_at is not null;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,'target',target,'at',at) order by id),'[]') into v_events
    from (select * from game25_private.dictator_events where game_id = p_game order by id desc limit 24) e;
  if g.phase in ('dict_vote','dict_final_vote') then
    select count(*),count(c.participant_id),
      case when p_admin then jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'submitted',c.participant_id is not null) order by p.name) end
      into v_total,v_submitted,v_readiness
    from game25_private.dict_eligible(p_game,g.phase) e join game25_private.participants p on p.id = e.participant_id
    left join game25_private.dictator_choices c on c.game_id = p_game and c.phase = g.phase and c.turn = s.turn
      and c.participant_id = e.participant_id;
  end if;

  select * into m from game25_private.dictator_members where game_id = p_game and participant_id = p_player;
  if found and g.phase not in ('rules','cancelled') then
    select choice into v_choice from game25_private.dictator_choices where game_id=p_game and turn=s.turn
      and phase=g.phase and participant_id=p_player;
    v_controls := (g.phase = 'negotiation' and s.leader = p_player) or exists (
      select 1 from game25_private.dict_eligible(p_game,g.phase) where participant_id=p_player
    );
    if v_controls and g.phase in ('negotiation','dict_nominate','dict_final_vote') then
      select coalesce(jsonb_agg(participant_id order by seat),'[]') into v_candidates from game25_private.dictator_members
        where game_id=p_game and (g.phase='dict_final_vote' or game25_private.dict_can_target(p_game,participant_id));
    end if;
    if (g.phase='dict_discard' and s.leader=p_player) or (g.phase='dict_enact' and s.deputy=p_player) then
      select jsonb_agg(jsonb_build_object('index',i,'law',a.cards[i]) order by i) into v_hand
        from generate_subscripts(a.cards,1) i where g.phase='dict_discard' or i <> a.discarded;
    end if;
    if m.role in ('politician','fascist') then
      select jsonb_agg(jsonb_build_object('id',participant_id,'role',role) order by seat) into v_known
        from game25_private.dictator_members where game_id=p_game and participant_id <> p_player
          and game25_private.dict_faction(role)='fascist';
    end if;
    v_live_ability := not g.paused and g.phase in ('negotiation','dict_nominate','dict_vote','dict_result','dict_discard','dict_enact')
      and m.role in ('doctor','detective','politician','agent')
      and not exists (select 1 from game25_private.dictator_abilities where game_id=p_game and actor=p_player
        and (m.role='politician' or m.role in ('doctor','detective') and round=g.round_no));
    select coalesce(jsonb_agg(jsonb_build_object('round',round,'target',target,'result',observation) order by id),'[]')
      into v_actions from game25_private.dictator_abilities where game_id=p_game and actor=p_player;
    v_own := jsonb_build_object('role',m.role,'faction',game25_private.dict_faction(m.role),'known',coalesce(v_known,'[]'),
      'abilityAvailable',v_live_ability,'actions',v_actions,'canDecide',v_controls and v_choice is null,'choice',v_choice,
      'hand',coalesce(v_hand,'[]'),'candidates',coalesce(v_candidates,'[]'));
  end if;

  if g.phase in ('dict_identity','dict_reveal_roles','dict_history','dict_abilities','dict_scoring','dict_summary','completed') then
    select participant_id into v_identity from game25_private.dictator_members where game_id=p_game and role='dictator';
  end if;
  if g.phase in ('dict_reveal_roles','dict_history','dict_abilities','dict_scoring','dict_summary','completed') then
    select jsonb_agg(jsonb_build_object('id',participant_id,'role',role,'faction',game25_private.dict_faction(role)) order by seat)
      into v_all_roles from game25_private.dictator_members where game_id=p_game;
  end if;
  if g.phase in ('dict_history','dict_abilities','dict_scoring','dict_summary','completed') then
    select jsonb_agg(r.result || jsonb_build_object('number',r.number,'attempts',(
      select jsonb_agg(jsonb_build_object('leader',x.leader,'deputy',x.deputy,'yes',x.votes_for,'no',x.votes_against,
        'approved',x.approved,'skipped',x.skipped,'cards',x.cards,'discarded',x.discarded,'enacted',x.enacted)
        || case when g.rules_version >= 3 then jsonb_build_object('deputyDiscarded',x.deputy_discarded) else '{}'::jsonb end order by x.turn)
      from game25_private.dictator_attempts x where x.game_id=p_game and x.round=r.number)) order by r.number)
      into v_history from game25_private.game_rounds r where r.game_id=p_game and r.revealed_at is not null;
  end if;
  if g.phase in ('dict_abilities','dict_scoring','dict_summary','completed') then
    select jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'actor',x.actor,'target',x.target,'round',x.round,
      'at',x.occurred_at,'revealedAt',x.revealed_at,'blocked',x.blocked_by is not null,'observation',x.observation,'points',x.points,
      'blockedCount',(select count(*) from game25_private.dictator_abilities where game_id=p_game and blocked_by=x.id),
      'late',x.kind='doctor' and exists (select 1 from game25_private.dictator_abilities z where z.game_id=p_game
        and z.round=x.round and z.target=x.target and z.id<x.id and z.kind in ('politician','agent') and z.blocked_by is null),
      'maverick',target.role='maverick' and x.id=(select min(id) from game25_private.dictator_abilities z
        where z.game_id=p_game and z.target=x.target and z.kind in ('politician','agent') and z.blocked_by is null)) order by x.id)
      into v_abilities from game25_private.dictator_abilities x join game25_private.dictator_members target
        on target.game_id=x.game_id and target.participant_id=x.target
      where x.game_id=p_game;
  end if;
  if g.phase in ('dict_scoring','dict_summary','completed') then
    select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'score',z.score,'place',z.place,'units',z.units) order by z.place,p.name)
      into v_scores from game25_private.dict_scores(p_game) z join game25_private.participants p on p.id=z.participant_id;
  end if;
  return jsonb_build_object('id',g.id,'key','dictator','rulesVersion',g.rules_version,'config',v_config,
    'configLocked',g.config_locked,'automatic',g.automatic,'phase',g.phase,'paused',g.paused,'timerEnd',g.timer_end,
    'timerRemainingMs',g.timer_remaining_ms,'reason',g.reason,'trialPlayed',false,
    'round',case when v_round is not null then jsonb_build_object('id',v_round,'number',g.round_no,'submitted',v_submitted,'eligible',v_total) end,
    'readiness',v_readiness,'yourVoted',v_choice is not null,'canVote',v_controls,'rounds','[]'::jsonb,
    'standings',case when g.phase='completed' then v_scores end,
    'dictator',jsonb_build_object('turn',coalesce(s.turn,0),'review',s.review,'leader',s.leader,'deputy',s.deputy,'failed',coalesce(s.failed,0),
      'roster',v_roster,'laws',v_laws,'events',v_events,'own',v_own,'winner',s.winner,'identity',v_identity,
      'roles',v_all_roles,'history',v_history,'abilities',v_abilities,'scores',v_scores,'finalCounts',s.final_counts,
      'government',case when a.approved is not null then jsonb_build_object('yes',a.votes_for,'no',a.votes_against,'approved',a.approved) end)
      || case when g.rules_version >= 3 then jsonb_build_object('publicHistory',game25_private.dict_public_history(g.id)) else '{}'::jsonb end);
end;
$$;

revoke all on function game25_private.dict_disqualified(uuid,uuid),game25_private.dict_start_vote(uuid,timestamptz),
  game25_private.dict_public_history(uuid), game25_private.dict_bot_support(text,boolean,int,int,int,int,int,int)
  from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
