begin;

-- Keep the rules version on every existing instance, including final projections.
update game25_private.game_modules
set rules_version = 2, default_config = default_config || '{"detective":"role"}'::jsonb
where code = 'dictator';

create function game25_private.dict_agent_hit(p_version integer,p_role text,p_blocked boolean)
returns integer language sql immutable set search_path = '' as $$
  select case when p_blocked then 0 when p_role in ('politician','fascist') then 2
    when p_version >= 2 then -1 else -2 end
$$;

create function game25_private.dict_agent_bonus(p_version integer,p_winner text)
returns integer language sql immutable set search_path = '' as $$
  select case when p_version >= 2 and p_winner = 'democrat' then 1 else 0 end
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
      or (p_action = 'nominate' and g.phase <> 'dict_nominate') then return jsonb_build_object('error','invalid_phase'); end if;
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
      insert into game25_private.dictator_choices values (p_game,p_turn,p_phase,p_actor,p_value);
    end if;
    return jsonb_build_object('ok',true,'public',true);
  end if;

  if not exists (select 1 from game25_private.dict_eligible(p_game,p_phase) where participant_id = p_actor) then
    return jsonb_build_object('error','not_eligible');
  end if;
  if (p_action,p_phase) not in (('vote','dict_vote'),('discard','dict_discard'),('enact','dict_enact'),('identify','dict_final_vote')) then
    return jsonb_build_object('error','invalid_phase');
  end if;
  if (p_action = 'vote' and p_value not in ('yes','no')) or (p_action = 'identify' and v_target_role is null) then
    return jsonb_build_object('error','invalid_vote');
  end if;
  if p_action in ('discard','enact') then
    select * into strict a from game25_private.dictator_attempts where game_id = p_game and turn = p_turn;
    if p_value !~ '^[1-3]$' then return jsonb_build_object('error','invalid_vote'); end if;
    v_index := p_value::int;
    if a.cards[v_index] is null or (p_action = 'enact' and v_index = a.discarded) then return jsonb_build_object('error','invalid_vote'); end if;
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

create or replace function game25_private.dict_scores(p_game uuid) returns table (participant_id uuid,score bigint,place bigint,units bigint) language sql stable set search_path = '' as $$
  with scores as (
    select m.participant_id, case
      when m.role = 'agent' then coalesce((select sum(points) from game25_private.dictator_abilities
        where game_id = p_game and actor = m.participant_id and kind = 'agent'),0)
        + game25_private.dict_agent_bonus(g.rules_version,s.winner)
      when m.role = 'maverick' then greatest(0,7 - coalesce((select round from game25_private.dictator_abilities
        where game_id = p_game and target = m.participant_id and kind in ('politician','agent') and blocked_by is null order by id limit 1),7))
      when game25_private.dict_faction(m.role) = s.winner then case when s.winner = 'democrat' then 3 else 4 end
      else 0 end as score
    from game25_private.dictator_members m join game25_private.dictator_state s using (game_id)
    join game25_private.game_instances g on g.id = m.game_id where m.game_id = p_game
  ), places as (
    select *,rank() over (order by score desc) as place,count(*) over (partition by score) as tied,count(*) over () as total from scores
  )
  select participant_id,score,place,game25_private.placement_units(total,place,place+tied-1) from places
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
      v_config := v_config || jsonb_build_object(v_key,case when v_key in ('negotiationSeconds','finalTalkSeconds') then 7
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
begin
  select g0.* into g from game25_private.game_instances g0 join game25_private.tournaments t on t.id = g0.tournament_id
    where g0.id = p_game and t.is_test and t.archived_at is null and t.current_game_id = p_game and not g0.paused;
  if not found or g.phase not in ('negotiation','dict_nominate','dict_vote','dict_discard','dict_enact','dict_final_vote') then return false; end if;
  select * into strict s from game25_private.dictator_state where game_id = p_game;
  select * into a from game25_private.dictator_attempts where game_id = p_game and turn = s.turn;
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
          when m.role = 'maverick' and v_seed < 38 then 'no'
          when m.role = 'agent' and g.rules_version >= 2 then
            case when v_seed < 70 + 6 * game25_private.dict_trust(p_game,m.participant_id,s.deputy)
              + 4 * game25_private.dict_trust(p_game,m.participant_id,s.leader) + 18 * s.failed
              then 'yes' else 'no' end
          when s.failed = 1 or v_seed < 75 + game25_private.dict_trust(p_game,m.participant_id,s.deputy)*5 then 'yes' else 'no' end;
      when 'dict_discard' then
        v_action := 'discard';
        select i::text into v_value from generate_subscripts(a.cards,1) i order by (a.cards[i] = v_pref),(i+v_seed)%3 limit 1;
      when 'dict_enact' then
        v_action := 'enact';
        select i::text into v_value from generate_subscripts(a.cards,1) i where i <> a.discarded
          order by (a.cards[i] = v_pref) desc,(i+v_seed)%3 limit 1;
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
  return v_public;
end;
$$;

revoke all on function game25_private.dict_agent_hit(integer,text,boolean),
  game25_private.dict_agent_bonus(integer,text) from public,anon,authenticated,service_role;

commit;
