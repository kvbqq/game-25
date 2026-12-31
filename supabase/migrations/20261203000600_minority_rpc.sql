begin;

create function game25_private.option_integer(p_options jsonb, p_key text, p_min integer, p_max integer)
returns integer language sql immutable set search_path = '' as $$
  select case when p_options->>p_key ~ '^[0-9]{1,5}$' then
    case when (p_options->>p_key)::integer between p_min and p_max then (p_options->>p_key)::integer end
  end;
$$;

create function game25_private.official_ranking(p_tournament uuid) returns jsonb
language sql stable set search_path = '' as $$
  with totals as (
    select p.id, p.name, coalesce(sum(s.units) filter (where g.phase = 'completed'), 0)::bigint as units
    from game25_private.participants p left join game25_private.score_ledger s on s.participant_id = p.id
    left join game25_private.game_instances g on g.id = s.game_id and g.tournament_id = p_tournament
    where p.tournament_id = p_tournament group by p.id
  ), ranked as (
    select *, rank() over (order by units desc) as place from totals
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'units', units, 'place', place)
    order by place, name, id), '[]'::jsonb) from ranked;
$$;

create function game25_private.engine_game(p_game uuid, p_admin boolean, p_player uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_game game25_private.game_instances;
  v_round game25_private.game_rounds;
  v_roster integer;
  v_cast integer;
  v_history jsonb;
  v_readiness jsonb;
  v_standings jsonb;
begin
  select * into v_game from game25_private.game_instances where id = p_game;
  if not found then return null; end if;
  select * into v_round from game25_private.game_rounds where game_id = p_game and number = v_game.round_no;
  select count(*) into v_roster from game25_private.game_roster where game_id = p_game;
  select count(*) into v_cast from game25_private.game_decisions where game_id = p_game and round_id = v_round.id;

  select coalesce(jsonb_agg(jsonb_build_object('number', r.number, 'result', r.result,
    'reason', r.close_reason, 'ballots', case
      when v_game.phase = 'completed' or v_game.config->>'reveal' = 'each_round' then (
        select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'color', b.color)
          order by p.name, p.id), '[]'::jsonb)
        from game25_private.game_roster m join game25_private.participants p on p.id = m.participant_id
        left join game25_private.minority_votes b on b.round_id = r.id and b.participant_id = p.id
        where m.game_id = p_game
      ) end) order by r.number), '[]'::jsonb) into v_history
  from game25_private.game_rounds r where r.game_id = p_game and r.revealed_at is not null;

  if p_admin and v_game.phase in ('voting', 'closed') then
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'submitted', b.participant_id is not null)
      order by p.name, p.id), '[]'::jsonb) into v_readiness
    from game25_private.game_roster m join game25_private.participants p on p.id = m.participant_id
    left join game25_private.game_decisions b on b.game_id = p_game and b.round_id = v_round.id and b.participant_id = p.id
    where m.game_id = p_game;
  end if;

  if v_game.phase = 'completed' then
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'score', s.score, 'place', s.place, 'units', s.units)
      order by s.place, p.name, p.id), '[]'::jsonb) into v_standings
    from game25_private.score_ledger s join game25_private.participants p on p.id = s.participant_id
    where s.game_id = p_game;
  end if;

  return jsonb_build_object('id', v_game.id, 'key', v_game.module_code, 'rulesVersion', v_game.rules_version,
    'config', v_game.config, 'configLocked', v_game.config_locked, 'phase', v_game.phase, 'paused', v_game.paused,
    'reason', v_game.reason, 'timerEnd', v_game.timer_end, 'timerRemainingMs', v_game.timer_remaining_ms,
    'round', case when v_round.id is not null then jsonb_build_object('id', v_round.id, 'number', v_round.number,
      'submitted', v_cast, 'eligible', v_roster) end,
    'trialPlayed', exists (select 1 from game25_private.game_rounds where game_id = p_game and number = 0),
    'canVote', exists (select 1 from game25_private.game_roster where game_id = p_game and participant_id = p_player),
    'yourVoted', exists (select 1 from game25_private.game_decisions where game_id = p_game and round_id = v_round.id and participant_id = p_player),
    'readiness', v_readiness, 'rounds', v_history, 'standings', v_standings);
end;
$$;

create function public.game25_engine_snapshot(p_tournament uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_admin boolean;
  v_player uuid;
  v_last_completed uuid;
  v_completed_modules jsonb;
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
  return jsonb_build_object('version', v_room.engine_version, 'serverNow', statement_timestamp(),
    'showRanking', v_room.show_ranking, 'ranking', game25_private.official_ranking(p_tournament),
    'completedModules', v_completed_modules, 'game', game25_private.engine_game(v_room.current_game_id, v_admin, v_player),
    'lastCompleted', game25_private.engine_game(v_last_completed, false, v_player));
end;
$$;

create function public.game25_minority_vote(p_tournament uuid, p_game uuid, p_round uuid, p_color text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_game game25_private.game_instances;
  v_round game25_private.game_rounds;
  v_participant uuid;
  v_previous text;
begin
  if not game25_private.is_anonymous() then return jsonb_build_object('error', 'forbidden'); end if;
  if coalesce(p_color, '') not in ('red', 'blue', 'green') then return jsonb_build_object('error', 'invalid_vote'); end if;
  select * into v_room from game25_private.tournaments where id = p_tournament for update;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  select s.participant_id into v_participant from game25_private.player_sessions s
    join game25_private.participants p on p.id = s.participant_id and p.withdrawn_at is null
    where s.tournament_id = p_tournament and s.user_id = auth.uid() and s.revoked_at is null;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  select * into v_game from game25_private.game_instances where id = p_game and tournament_id = p_tournament and module_code = 'minority';
  if not found or not exists (select 1 from game25_private.game_roster where game_id = p_game and participant_id = v_participant) then
    return jsonb_build_object('error', 'not_eligible');
  end if;
  select color into v_previous from game25_private.minority_votes where game_id = p_game and round_id = p_round and participant_id = v_participant;
  if found then
    if v_previous = p_color then return jsonb_build_object('ok', true); end if;
    return jsonb_build_object('error', 'already_voted');
  end if;
  select * into v_round from game25_private.game_rounds where id = p_round and game_id = p_game and number = v_game.round_no;
  if not found or v_room.status <> 'in_progress' or v_room.current_game_id is distinct from p_game or v_game.phase <> 'voting' then
    return jsonb_build_object('error', 'invalid_phase');
  end if;
  if v_game.paused then return jsonb_build_object('error', 'game_paused'); end if;
  insert into game25_private.game_decisions (game_id, round_id, participant_id) values (p_game, p_round, v_participant);
  insert into game25_private.minority_votes (game_id, round_id, participant_id, color) values (p_game, p_round, v_participant, p_color);
  perform game25_private.bump(p_tournament);
  return jsonb_build_object('ok', true);
end;
$$;

create function public.game25_engine_change(p_tournament uuid, p_game uuid, p_version integer, p_request uuid,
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
    if exists (select 1 from game25_private.game_instances where tournament_id = p_tournament
      and module_code = v_module.code and phase = 'completed') then return jsonb_build_object('error', 'module_completed'); end if;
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

revoke all on function game25_private.option_integer(jsonb, text, integer, integer),
  game25_private.official_ranking(uuid), game25_private.engine_game(uuid, boolean, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.game25_engine_snapshot(uuid), public.game25_minority_vote(uuid, uuid, uuid, text),
  public.game25_engine_change(uuid, uuid, integer, uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.game25_engine_snapshot(uuid), public.game25_minority_vote(uuid, uuid, uuid, text),
  public.game25_engine_change(uuid, uuid, integer, uuid, text, jsonb) to authenticated;

commit;
