begin;

drop index game25_private.game25_one_settlement_per_module;
update game25_private.game_modules set rules_version = 4 where code = 'dictator';

create or replace function game25_private.manual_engine_change(p_tournament uuid, p_game uuid, p_version integer, p_request uuid,
  p_action text, p_options jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_game game25_private.game_instances;
  v_round game25_private.game_rounds;
  v_previous game25_private.requests;
  v_module game25_private.game_modules;
  v_fingerprint bytea;
  v_now timestamptz;
  v_reason text;
  v_rounds integer;
  v_negotiation integer;
  v_voting integer;
  v_reveal text;
  v_players integer;
  v_min_players integer;
  v_ms integer;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_request is null or p_action is null or length(p_action) > 40 or p_options is null
    or jsonb_typeof(p_options) <> 'object' or octet_length(p_options::text) > 2048 then
    return jsonb_build_object('error', 'invalid_request');
  end if;

  select * into v_room from game25_private.tournaments where id = p_tournament and owner_id = auth.uid() for update;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  v_fingerprint := game25_private.code_hash(jsonb_build_array('engine', p_action, p_game, p_version, p_options)::text);
  select * into v_previous from game25_private.requests
    where tournament_id = p_tournament and actor_id = auth.uid() and request_id = p_request;
  if found then
    if v_previous.fingerprint <> v_fingerprint then return jsonb_build_object('error', 'invalid_request'); end if;
    return jsonb_build_object('ok', true);
  end if;

  if v_room.status <> 'in_progress' then return jsonb_build_object('error', 'invalid_phase'); end if;
  if p_version is distinct from v_room.engine_version or p_game is distinct from v_room.current_game_id then
    return jsonb_build_object('error', 'state_changed');
  end if;
  v_now := clock_timestamp();
  v_reason := nullif(btrim(p_options->>'reason'), '');
  if char_length(v_reason) > 160 then return jsonb_build_object('error', 'invalid_reason'); end if;

  select * into v_game from game25_private.game_instances where id = p_game;
  if v_game.id is not null then
    select * into v_round from game25_private.game_rounds where game_id = v_game.id and number = v_game.round_no;
  end if;

  if p_action = 'prepare' then
    if game25_private.game_is_open(p_tournament) then return jsonb_build_object('error', 'game_active'); end if;
    select * into v_module from game25_private.game_modules where code = p_options->>'module';
    if not found then return jsonb_build_object('error', 'module_unavailable'); end if;
    insert into game25_private.game_instances (tournament_id, module_code, rules_version, config)
      values (p_tournament, v_module.code, v_module.rules_version, v_module.default_config) returning * into v_game;
    update game25_private.tournaments set current_game_id = v_game.id, registration_open = false, show_ranking = false,
      version = version + 1 where id = p_tournament;
  elsif p_action in ('menu', 'show_ranking', 'hide_ranking') then
    if game25_private.game_is_open(p_tournament) then return jsonb_build_object('error', 'game_active'); end if;
    update game25_private.tournaments set current_game_id = case when p_action = 'menu' then null else current_game_id end,
      show_ranking = p_action = 'show_ranking' where id = p_tournament;
  else
    if v_game.id is null or v_game.phase in ('completed', 'cancelled') then return jsonb_build_object('error', 'invalid_phase'); end if;
    if v_game.paused and p_action not in ('resume', 'cancel') then return jsonb_build_object('error', 'game_paused'); end if;

    case p_action
      when 'configure' then
        if v_game.phase <> 'rules' or v_game.config_locked then return jsonb_build_object('error', 'config_locked'); end if;
        v_rounds := game25_private.option_integer(p_options, 'rounds', 1, 20);
        v_negotiation := game25_private.option_integer(p_options, 'negotiationSeconds', 1, 3600);
        v_voting := game25_private.option_integer(p_options, 'votingSeconds', 1, 3600);
        v_reveal := p_options->>'reveal';
        if v_rounds is null or v_negotiation is null or v_voting is null or coalesce(v_reveal, '') not in ('each_round', 'after_game') then
          return jsonb_build_object('error', 'invalid_config');
        end if;
        update game25_private.game_instances set config = jsonb_build_object('rounds', v_rounds, 'reveal', v_reveal,
          'negotiationSeconds', v_negotiation, 'votingSeconds', v_voting) where id = v_game.id;
      when 'begin_trial', 'begin_game' then
        if v_game.phase <> 'rules' or (p_action = 'begin_trial' and v_game.config_locked) then
          return jsonb_build_object('error', 'invalid_phase');
        end if;
        if not v_game.config_locked then
          select count(*) into v_players from game25_private.participants where tournament_id = p_tournament and withdrawn_at is null;
          select case when allow_small_games then 2 else 12 end into v_min_players from game25_private.engine_settings;
          if v_players < coalesce(v_min_players, 12) then return jsonb_build_object('error', 'too_few_players'); end if;
          insert into game25_private.game_roster (game_id, tournament_id, participant_id)
            select v_game.id, p_tournament, id from game25_private.participants where tournament_id = p_tournament and withdrawn_at is null;
        end if;
        v_rounds := case when p_action = 'begin_trial' then 0 else 1 end;
        insert into game25_private.game_rounds (game_id, number) values (v_game.id, v_rounds);
        update game25_private.game_instances set config_locked = true, phase = 'negotiation', round_no = v_rounds,
          timer_end = null, timer_remaining_ms = (config->>'negotiationSeconds')::integer * 1000 where id = v_game.id;
      when 'open_vote' then
        if v_game.phase <> 'negotiation' then return jsonb_build_object('error', 'invalid_phase'); end if;
        update game25_private.game_instances set phase = 'voting', timer_end = null,
          timer_remaining_ms = (config->>'votingSeconds')::integer * 1000 where id = v_game.id;
      when 'close_vote' then
        if v_game.phase <> 'voting' then return jsonb_build_object('error', 'invalid_phase'); end if;
        select count(*) into v_players from game25_private.game_roster where game_id = v_game.id;
        if (select count(*) from game25_private.game_decisions where game_id = v_game.id and round_id = v_round.id) < v_players and v_reason is null then
          return jsonb_build_object('error', 'missing_votes');
        end if;
        if v_game.module_code <> 'minority' or v_game.rules_version <> 1 then return jsonb_build_object('error', 'module_unavailable'); end if;
        update game25_private.game_rounds set result = game25_private.minority_round_result(v_round.id), close_reason = v_reason
          where id = v_round.id;
        update game25_private.game_instances set phase = 'closed', timer_end = null, timer_remaining_ms = 0 where id = v_game.id;
      when 'reopen_vote' then
        if v_game.phase <> 'closed' then return jsonb_build_object('error', 'invalid_phase'); end if;
        update game25_private.game_rounds set result = null, close_reason = null where id = v_round.id;
        update game25_private.game_instances set phase = 'voting', timer_remaining_ms = (config->>'votingSeconds')::integer * 1000
          where id = v_game.id;
      when 'reveal' then
        if v_game.phase <> 'closed' then return jsonb_build_object('error', 'invalid_phase'); end if;
        update game25_private.game_rounds set revealed_at = v_now where id = v_round.id;
        update game25_private.game_instances set phase = 'revealed' where id = v_game.id;
      when 'next' then
        if v_game.phase <> 'revealed' or v_game.round_no >= (v_game.config->>'rounds')::integer then
          return jsonb_build_object('error', 'invalid_phase');
        end if;
        if v_game.round_no = 0 then
          update game25_private.game_instances set phase = 'rules', round_no = null where id = v_game.id;
        else
          insert into game25_private.game_rounds (game_id, number) values (v_game.id, v_game.round_no + 1);
          update game25_private.game_instances set phase = 'negotiation', round_no = round_no + 1,
            timer_remaining_ms = (config->>'negotiationSeconds')::integer * 1000 where id = v_game.id;
        end if;
      when 'finish_game' then
        if v_game.phase <> 'revealed' or v_game.round_no < 1 then return jsonb_build_object('error', 'invalid_phase'); end if;
        if v_game.round_no < (v_game.config->>'rounds')::integer and v_reason is null then
          return jsonb_build_object('error', 'invalid_reason');
        end if;
        if v_game.module_code <> 'minority' or v_game.rules_version <> 1 then return jsonb_build_object('error', 'module_unavailable'); end if;
        perform game25_private.minority_post_scores(v_game.id);
        update game25_private.game_instances set phase = 'completed', reason = v_reason where id = v_game.id;
      when 'cancel' then
        if v_reason is null then return jsonb_build_object('error', 'invalid_reason'); end if;
        update game25_private.game_instances set phase = 'cancelled', reason = v_reason, timer_end = null,
          timer_remaining_ms = 0, paused = false, resume_timer = false where id = v_game.id;
      when 'pause' then
        update game25_private.game_instances set paused = true, resume_timer = timer_end > v_now and timer_end is not null,
          timer_remaining_ms = game25_private.running_ms(timer_end, timer_remaining_ms, v_now), timer_end = null where id = v_game.id;
      when 'resume' then
        if not v_game.paused then return jsonb_build_object('error', 'invalid_phase'); end if;
        update game25_private.game_instances set paused = false,
          timer_end = case when resume_timer then v_now + interval '1 millisecond' * timer_remaining_ms end,
          resume_timer = false where id = v_game.id;
      when 'timer_start', 'timer_stop', 'timer_extend' then
        if v_game.phase not in ('negotiation', 'voting') then return jsonb_build_object('error', 'invalid_phase'); end if;
        v_ms := game25_private.running_ms(v_game.timer_end, v_game.timer_remaining_ms, v_now);
        if p_action = 'timer_start' then
          if v_game.timer_end > v_now or v_ms = 0 then return jsonb_build_object('error', 'invalid_timer'); end if;
          update game25_private.game_instances set timer_end = v_now + interval '1 millisecond' * v_ms where id = v_game.id;
        elsif p_action = 'timer_stop' then
          update game25_private.game_instances set timer_end = null, timer_remaining_ms = v_ms where id = v_game.id;
        else
          v_voting := game25_private.option_integer(p_options, 'seconds', 1, 900);
          if v_voting is null or v_ms + v_voting * 1000 > 3600000 then return jsonb_build_object('error', 'invalid_timer'); end if;
          v_ms := v_ms + v_voting * 1000;
          update game25_private.game_instances set timer_remaining_ms = v_ms,
            timer_end = case when timer_end is not null then v_now + interval '1 millisecond' * v_ms end where id = v_game.id;
        end if;
      else
        return jsonb_build_object('error', 'invalid_request');
    end case;
    select * into v_game from game25_private.game_instances where id = v_game.id;
  end if;

  update game25_private.tournaments set engine_version = engine_version + 1 where id = p_tournament;
  insert into game25_private.engine_events (tournament_id, version, game_id, actor_id, action, phase, round_no, reason)
    values (p_tournament, v_room.engine_version + 1, v_game.id, auth.uid(), p_action, v_game.phase, v_game.round_no, v_reason);
  insert into game25_private.requests (tournament_id, actor_id, request_id, fingerprint)
    values (p_tournament, auth.uid(), p_request, v_fingerprint);
  perform game25_private.bump(p_tournament);
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.game25_engine_snapshot(p_tournament uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_admin boolean;
  v_player uuid;
  v_last_completed uuid;
  v_completed_modules jsonb;
  v_history jsonb;
begin
  if not game25_private.can_watch(p_tournament) then return jsonb_build_object('error', 'forbidden'); end if;
  select * into v_room from game25_private.tournaments where id = p_tournament;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  v_admin := game25_private.is_admin() and v_room.owner_id = auth.uid();
  if game25_private.is_anonymous() then
    select participant_id into v_player from game25_private.player_sessions
    where tournament_id = p_tournament and user_id = auth.uid() and revoked_at is null;
  end if;
  select id into v_last_completed from game25_private.game_instances
    where tournament_id = p_tournament and phase = 'completed' and id is distinct from v_room.current_game_id
    order by created_at desc, id limit 1;
  select coalesce(jsonb_agg(module_code order by module_code), '[]'::jsonb) into v_completed_modules
    from game25_private.game_instances where tournament_id = p_tournament and phase = 'completed';
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'key',module_code,'number',played) order by created_at,id),'[]')
    into v_history from (
      select id,module_code,created_at,row_number() over (partition by module_code order by created_at,id) as played
      from game25_private.game_instances where tournament_id=p_tournament and phase='completed'
    ) games;
  return jsonb_build_object('history',v_history,'version', v_room.engine_version, 'serverNow', statement_timestamp(),
    'automationReady', case when v_admin then game25_private.automation_ready() end, 'showRanking', v_room.show_ranking, 'ranking', game25_private.official_ranking(p_tournament),
    'completedModules', v_completed_modules, 'game', game25_private.engine_game(v_room.current_game_id, v_admin, v_player),
    'lastCompleted', game25_private.engine_game(v_last_completed, false, v_player));
end;
$$;

create function public.game25_game_history(p_tournament uuid,p_game uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not game25_private.can_watch(p_tournament) or not exists (
    select 1 from game25_private.game_instances where id=p_game and tournament_id=p_tournament and phase='completed'
  ) then return jsonb_build_object('error','forbidden'); end if;
  return game25_private.engine_game(p_game,false,null);
end;
$$;
revoke all on function public.game25_game_history(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.game25_game_history(uuid,uuid) to authenticated;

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
        (v_role = 'politician' or (v_role in ('detective','doctor') or v_role = 'agent' and g.rules_version >= 4) and round = g.round_no))) then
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
        and (m.role='politician' or (m.role in ('doctor','detective') or m.role='agent' and g.rules_version >= 4) and round=g.round_no));
    select coalesce(jsonb_agg(jsonb_build_object('round',round,'target',target,'result',observation) order by id),'[]')
      into v_actions from game25_private.dictator_abilities where game_id=p_game and actor=p_player;
    v_own := jsonb_build_object('role',m.role,'faction',game25_private.dict_faction(m.role),'known',coalesce(v_known,'[]'),
      'abilityAvailable',v_live_ability,'actions',v_actions,'canDecide',v_controls and v_choice is null,'choice',v_choice,
      'hand',coalesce(v_hand,'[]'),'candidates',coalesce(v_candidates,'[]'));
  end if;

  if (g.rules_version >= 4 and g.phase = 'dict_winner' and s.final_counts is not null)
    or g.phase in ('dict_identity','dict_reveal_roles','dict_history','dict_abilities','dict_scoring','dict_summary','completed') then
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

notify pgrst,'reload schema';
commit;
