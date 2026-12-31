begin;

-- Keep the existing rules for 12–15. Allow 10 or 11 real seats without
-- opting into test rooms, filling missing seats or unlocking small games.
-- Replace complete functions so that existing owners and grants are retained.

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
          select case when allow_small_games then 2 else 10 end into v_min_players from game25_private.engine_settings;
          if v_players < coalesce(v_min_players, 10) then return jsonb_build_object('error', 'too_few_players'); end if;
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
    if p_action = 'prepare' and p_options->>'module' in ('market','dictator','race','mutiny') and p_options->>'mode' = 'manual' then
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
      if v_game.module_code = 'mutiny' then
        v_result := game25_private.mutiny_config(p_tournament,p_options,v_room.is_test,p_action='fast_profile',v_game.config);
        if v_result ? 'error' then return v_result; end if;
      elsif v_game.module_code = 'race' then
        v_result := game25_private.race_config(p_options,v_room.is_test,p_action='fast_profile',v_game.config);
        if v_result ? 'error' then return v_result; end if;
      elsif v_game.module_code = 'dictator' then
        v_result := game25_private.dict_config(case when p_action = 'fast_profile' then v_game.config else p_options end,
          v_room.is_test,p_action = 'fast_profile');
        if v_result ? 'error' then return v_result; end if;
        v_result := game25_private.dict_test_options(p_tournament,v_result);
        if v_result ? 'error' then return v_result; end if;
      elsif p_action = 'fast_profile' then
        if not v_room.is_test then return jsonb_build_object('error', 'test_only'); end if;
        v_result := v_game.config || '{"rulesSeconds":3,"negotiationSeconds":5,"votingSeconds":12,"resultSeconds":3,"standingsSeconds":6,"closeWhenReady":true}'::jsonb;
        if v_game.module_code = 'market' then
          v_result := v_result || '{"summarySeconds":5,"rewardSeconds":20,"awardSeconds":3}'::jsonb;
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
          if p_options ? 'awardSeconds' or v_game.config ? 'awardSeconds' then
            v_result := v_result || jsonb_build_object('awardSeconds', game25_private.option_integer(
              jsonb_build_object('awardSeconds', coalesce(p_options->'awardSeconds', v_game.config->'awardSeconds')),
              'awardSeconds', 1, 3600));
            if (v_result->>'awardSeconds')::integer + (v_result->>'standingsSeconds')::integer > 3600 then
              return jsonb_build_object('error', 'invalid_config');
            end if;
          end if;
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
      if v_players < (select case when allow_small_games and v_game.module_code = 'minority' then 2 else 10 end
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
      if v_game.module_code = 'mutiny' then
        if p_action='begin_trial' then return jsonb_build_object('error','invalid_phase'); end if;
        v_result:=game25_private.mutiny_config(p_tournament,v_game.config,v_room.is_test,false,v_game.config);
        if v_result ? 'error' then return v_result; end if;
      end if;
      if v_game.module_code = 'race' and p_action = 'begin_trial' then return jsonb_build_object('error','invalid_phase'); end if;
      insert into game25_private.game_roster (game_id, tournament_id, participant_id)
        select p_game, p_tournament, id from game25_private.participants where tournament_id = p_tournament and withdrawn_at is null;
      if v_game.module_code = 'mutiny' then perform game25_private.mutiny_deal(p_game,v_room.is_test,v_game.config); end if;
      if v_game.module_code = 'race' then perform game25_private.race_deal(p_game); end if;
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
      if game25_private.mutiny_kind(v_game.phase) is not null then return jsonb_build_object('error','missing_decisions'); end if;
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
          'dict_winner','dict_identity','dict_reveal_roles','dict_history','dict_abilities','dict_scoring',
          'race_allies','race_positions','race_points','race_reveal','race_results','race_highlights','mutiny_crews'
        ) then return jsonb_build_object('error','invalid_reason'); end if;
        v_reason := 'Test rozgrywki';
      end if;
      if v_game.module_code = 'dictator' then
        perform game25_private.dict_advance(p_game,v_now);
        perform game25_private.auto_event(p_tournament,p_game,p_action,auth.uid(),v_reason);
      elsif v_game.module_code = 'mutiny' then
        perform game25_private.mutiny_advance(p_game,v_now);
        perform game25_private.auto_event(p_tournament,p_game,p_action,auth.uid(),v_reason);
      elsif v_game.module_code = 'race' then
        if v_game.phase = 'voting' then return jsonb_build_object('error','missing_moves'); end if;
        perform game25_private.race_advance(p_game,v_now);
        perform game25_private.auto_event(p_tournament,p_game,p_action,auth.uid(),v_reason);
      else perform game25_private.advance_auto_phase(p_tournament, p_game, v_now, auth.uid(), v_reason); end if;
    when 'finish_mutiny_summary' then
      if v_game.module_code<>'mutiny' or v_game.phase<>'mutiny_summary' then return jsonb_build_object('error','invalid_phase'); end if;
      perform game25_private.set_auto_phase(p_game,'completed',(v_game.config->>'standingsSeconds')::int,v_now);
    when 'finish_race_summary' then
      if v_game.module_code <> 'race' or v_game.phase <> 'race_summary' then return jsonb_build_object('error','invalid_phase'); end if;
      perform game25_private.set_auto_phase(p_game,'completed',(v_game.config->>'standingsSeconds')::int,v_now);
    when 'finish_dictator_summary' then
      if v_game.module_code <> 'dictator' or v_game.rules_version < 3 or v_game.phase <> 'dict_summary' then
        return jsonb_build_object('error','invalid_phase');
      end if;
      perform game25_private.dict_phase(p_game,'completed','standingsSeconds',v_now);
    when 'finish_game' then
      if v_game.module_code in ('dictator','race','mutiny') then return jsonb_build_object('error','invalid_phase'); end if;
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
      if v_game.module_code in ('race','mutiny') and exists (select 1 from game25_private.score_ledger where game_id=p_game) then
        return jsonb_build_object('error','invalid_phase');
      end if;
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

-- Six randomly labelled markets, two distinct products per player.
-- Remove a matching of up to three pairs. At 11 also omit (1,3);
-- at 10 omit (2,4) as well, leaving four markets of 3 and two of 4.
create or replace function game25_private.market_deal(p_game uuid) returns void
language sql set search_path = '' as $$
  with fruits as materialized (select code, row_number() over (order by random()) n from game25_private.market_fruits),
  roster as materialized (
    select participant_id, row_number() over (order by random()) n from game25_private.game_roster where game_id = p_game
  ), pairs as (
    select f.code fruit_a, s.code fruit_b, row_number() over (order by random()) n
    from fruits f join fruits s on f.n < s.n cross join (select count(*) as size from roster) r
    where not (s.n = f.n + 1 and f.n % 2 = 1 and s.n <= 2 * (15 - r.size))
      and not (r.size <= 11 and f.n = 1 and s.n = 3)
      and not (r.size = 10 and f.n = 2 and s.n = 4)
  )
  insert into game25_private.market_holdings (game_id, participant_id, fruit_a, fruit_b, original_a, original_b)
  select p_game, participant_id, fruit_a, fruit_b, fruit_a, fruit_b from roster join pairs using (n);
$$;

create or replace function game25_private.race_deal(p_game uuid) returns void language plpgsql set search_path = '' as $$
declare v_people uuid[]; v_allies uuid[]; v_size int;
begin
  select array_agg(participant_id order by participant_id) into v_people
    from game25_private.game_roster where game_id=p_game;
  v_size := cardinality(v_people);
  if coalesce(v_size,0) not between 10 and 15 then raise exception 'invalid race roster'; end if;
  loop
    select array_agg(id order by random()) into v_allies from unnest(v_people) as id;
    exit when not exists (
      select 1 from generate_subscripts(v_people,1) i
      where v_people[i]=v_allies[i] or v_allies[array_position(v_people,v_allies[i])]=v_people[i]
    );
  end loop;
  insert into game25_private.race_members(game_id,participant_id,ally)
    select p_game,v_people[i],v_allies[i] from generate_subscripts(v_people,1) i;
end;
$$;

create or replace function game25_private.race_positions(p_game uuid,p_before_last boolean)
returns table(participant_id uuid,track_position integer,place bigint,tied bigint,middle boolean,own_units bigint)
language sql stable set search_path = '' as $$
  with previous as (
    select result->'delta' as delta from game25_private.game_rounds
    where p_before_last and game_id=p_game and revealed_at is not null order by number desc limit 1
  ), track as (
    select m.participant_id,m.track_position-coalesce((previous.delta->>m.participant_id::text)::int,0) as track_position
    from game25_private.race_members m left join previous on true where m.game_id=p_game
  ), ordered as (
    select m.participant_id,m.track_position,rank() over (order by m.track_position desc) as place,
      count(*) over (partition by m.track_position) as tied,count(*) over () as n
    from track m
  ), points as (
    select *,case n
      when 10 then array[0,1,3,6,10,10,6,3,1,0]
      when 11 then array[0,1,2,4,7,10,7,4,2,1,0]
      when 12 then array[0,1,2,4,7,10,10,7,4,2,1,0]
      when 13 then array[0,1,2,3,5,7,10,7,5,3,2,1,0]
      when 14 then array[0,1,2,3,5,7,10,10,7,5,3,2,1,0]
      when 15 then array[0,1,2,3,4,5,7,10,7,5,4,3,2,1,0]
    end as scores from ordered
  )
  select p.participant_id,p.track_position,p.place,p.tied,
    p.place <= (p.n+2)/2 and p.place+p.tied-1 >= (p.n+1)/2,
    (select 360360 * sum(score) / p.tied from unnest(p.scores[p.place:p.place+p.tied-1]) score)
  from points p
$$;

create or replace function game25_private.mutiny_deal(p_game uuid,p_test boolean,p_config jsonb) returns void
language plpgsql set search_path = '' as $$
declare v_people uuid[]; v_slots uuid[]; v_source uuid[]; v_count int; v_tester text; v_round int;
begin
  select array_agg(participant_id order by random()) into v_people from game25_private.game_roster where game_id=p_game;
  v_count:=cardinality(v_people);
  if coalesce(v_count,0) not between 10 and 15 then raise exception 'invalid mutiny roster'; end if;
  v_source:=v_people || v_people[1:15-v_count];
  if p_test then
    v_tester:=p_config->>'testerId';
    v_round:=(p_config->>'captainRound')::int;
  end if;
  loop
    select array_agg(person order by random()) into v_slots from unnest(v_source) person;
    exit when (v_tester is null or v_slots[(v_round-1)*3+1]::text=v_tester)
      and not exists (
        select 1 from generate_series(1,13,3) i
        where v_slots[i]=v_slots[i+1] or v_slots[i]=v_slots[i+2] or v_slots[i+1]=v_slots[i+2]
      );
  end loop;
  insert into game25_private.mutiny_captains select p_game,(i-1)/3+1,(i-1)%3+1,v_slots[i] from generate_subscripts(v_slots,1) i;
end;
$$;

commit;
