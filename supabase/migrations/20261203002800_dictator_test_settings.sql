begin;

create function game25_private.dict_test_options(p_room uuid,p_config jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_tester uuid;
  v_humans uuid[];
  v_count int;
  v_position int;
begin
  if not (p_config ?| array['testerId','forcedRole','leaderPosition']) then return p_config; end if;
  if not exists (select 1 from game25_private.tournaments where id=p_room and is_test) then
    return jsonb_build_object('error','test_only');
  end if;
  select count(*),array_agg(id) filter (where not is_bot) into v_count,v_humans
  from game25_private.participants where tournament_id=p_room and withdrawn_at is null;
  if p_config->>'forcedRole' = 'fascist' and v_count < 14 then
    return jsonb_build_object('error','dict_role_unavailable');
  end if;
  if p_config ? 'leaderPosition' then
    v_position := game25_private.option_integer(p_config,'leaderPosition',1,v_count);
    if v_position is null then return jsonb_build_object('error','dict_invalid_position'); end if;
  end if;
  if p_config ? 'testerId' then
    if coalesce(p_config->>'testerId','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      return jsonb_build_object('error','dict_invalid_tester');
    end if;
    v_tester := (p_config->>'testerId')::uuid;
    if not coalesce(v_tester = any(v_humans),false) then return jsonb_build_object('error','dict_invalid_tester'); end if;
  else
    if coalesce(cardinality(v_humans),0) <> 1 then return jsonb_build_object('error','dict_choose_tester'); end if;
    v_tester := v_humans[1];
  end if;
  return p_config || jsonb_build_object('testerId',v_tester);
end;
$$;

create or replace function game25_private.dict_deal(p_room uuid, p_game uuid, p_at timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  v_count int;
  v_config jsonb;
  v_scenario text;
  v_human uuid;
  v_role text;
  v_position int;
  v_roles text[];
begin
  select count(*) into v_count from game25_private.game_roster where game_id = p_game;
  select g.config into strict v_config from game25_private.game_instances g where g.id = p_game;
  if (select is_test from game25_private.tournaments where id = p_room) then
    v_role := v_config->>'forcedRole';
    v_human := (v_config->>'testerId')::uuid;
    v_position := (v_config->>'leaderPosition')::int;
    v_scenario := v_config->>'dictScenario';
  end if;
  v_roles := array_fill('democrat'::text, array[v_count - 7 - case when v_count >= 14 then 1 else 0 end])
    || array['detective','doctor','politician','politician','dictator','agent','maverick'];
  if v_count >= 14 then v_roles := v_roles || 'fascist'::text; end if;
  if v_role is not null and (not (v_role = any(v_roles)) or v_human is null) then
    raise exception 'dictator invalid forced role';
  end if;
  with roles as (
    select role, row_number() over (order by random()) n
    from unnest(v_roles) with ordinality as r(role, order_no)
    where v_role is null or order_no <> array_position(v_roles, v_role)
  ), roster as (
    select r.participant_id, row_number() over (order by random()) n
    from game25_private.game_roster r where r.game_id = p_game and (v_role is null or r.participant_id <> v_human)
  ), seats as (
    select r.participant_id, row_number() over (order by (ranked->>'place')::integer, random()) as seat
    from game25_private.game_roster r join jsonb_array_elements(game25_private.official_ranking(p_room)) ranked
      on (ranked->>'id')::uuid = r.participant_id where r.game_id = p_game
  ), ordered_seats as (
    select participant_id,row_number() over (order by case
      when participant_id = v_human and v_position is not null then
        2 * v_position + case when seat < v_position then 1 else -1 end
      else 2 * seat end) as seat
    from seats
  ), assigned as (
    select roster.participant_id, roles.role from roster join roles using (n)
    union all select v_human, v_role where v_role is not null
  )
  insert into game25_private.dictator_members (game_id, participant_id, role, seat)
    select p_game, participant_id, role, seat from assigned join ordered_seats using (participant_id);

  insert into game25_private.dictator_state (game_id, deck, phase_at) values (p_game,
    case v_scenario
      when 'democrat' then array['democrat','democrat','fascist','democrat','democrat','fascist','democrat','democrat','fascist',
        'democrat','democrat','fascist','democrat','democrat','fascist'] || array_fill('fascist'::text, array[15])
      when 'fascist' then array_fill('fascist'::text, array[15]) || array_fill('democrat'::text, array[10]) || array_fill('fascist'::text, array[5])
      else array(select case when i <= 10 then 'democrat' else 'fascist' end from generate_series(1,30) i order by random())
    end, p_at);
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
  if (p_config ?| array['forcedRole','dictScenario','testerId','leaderPosition']) and not p_test then return jsonb_build_object('error','test_only'); end if;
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
  for v_key in select unnest(array['testerId','leaderPosition']) loop
    if p_config ? v_key then v_config := v_config || jsonb_build_object(v_key,p_config->v_key); end if;
  end loop;
  return v_config;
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
        v_result := game25_private.dict_test_options(p_tournament,v_result);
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
        v_result := game25_private.dict_test_options(p_tournament,v_game.config);
        if v_result ? 'error' then return v_result; end if;
        if v_result is distinct from v_game.config then
          update game25_private.game_instances set config = v_result where id = p_game;
        end if;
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
      if v_game.module_code = 'market' and v_game.phase = 'market_summary' then
        return jsonb_build_object('error', 'invalid_phase');
      end if;
      if v_game.module_code = 'dictator' and v_game.phase in ('dict_nominate','dict_discard','dict_enact') then
        return jsonb_build_object('error','invalid_phase');
      end if;
      if v_reason is null then
        if not v_room.is_test or v_game.phase not in (
          'rules','negotiation','revealed','completed','dict_roles','dict_result','dict_law','dict_final_talk',
          'dict_winner','dict_identity','dict_reveal_roles','dict_history','dict_abilities','dict_scoring'
        ) then return jsonb_build_object('error','invalid_reason'); end if;
        v_reason := 'Test rozgrywki';
      end if;
      if v_game.module_code = 'dictator' then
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
  v_config := case when p_admin and not g.config_locked then g.config else g.config - array['forcedRole','dictScenario','testerId','leaderPosition'] end;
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
      || case when g.rules_version >= 3 then jsonb_build_object(
        'publicHistory',game25_private.dict_public_history(g.id),'phaseStartedAt',s.phase_at
      ) else '{}'::jsonb end);
end;
$$;

revoke all on function game25_private.dict_test_options(uuid,jsonb) from public,anon,authenticated,service_role;

commit;
