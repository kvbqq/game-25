begin;

create or replace function game25_private.record_minority_vote(p_tournament uuid, p_game uuid, p_round uuid,
  p_participant uuid, p_color text, p_bot boolean) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_game game25_private.game_instances;
  v_round game25_private.game_rounds;
  v_previous text;
begin
  if coalesce(p_color, '') not in ('red', 'blue', 'green') then return jsonb_build_object('error', 'invalid_vote'); end if;
  select * into v_room from game25_private.tournaments where id = p_tournament for update;
  if not found or (p_bot and (not v_room.is_test or v_room.archived_at is not null)) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if not exists (select 1 from game25_private.participants where id = p_participant and tournament_id = p_tournament
    and withdrawn_at is null and is_bot = p_bot) then return jsonb_build_object('error', 'forbidden'); end if;

  select * into v_game from game25_private.game_instances where id = p_game and tournament_id = p_tournament and module_code = 'minority';
  if not found or not exists (select 1 from game25_private.game_roster where game_id = p_game and participant_id = p_participant) then
    return jsonb_build_object('error', 'not_eligible');
  end if;
  select * into v_round from game25_private.game_rounds where id = p_round and game_id = p_game and number = v_game.round_no;
  if not found or v_room.status <> 'in_progress' or v_room.current_game_id is distinct from p_game or v_game.phase <> 'voting' then
    return jsonb_build_object('error', 'invalid_phase');
  end if;
  if v_game.paused then return jsonb_build_object('error', 'game_paused'); end if;
  select color into v_previous from game25_private.minority_votes where game_id = p_game and round_id = p_round and participant_id = p_participant;
  if found then
    if v_previous = p_color then return jsonb_build_object('recorded', false); end if;
    return jsonb_build_object('error', 'already_voted');
  end if;
  insert into game25_private.game_decisions (game_id, round_id, participant_id) values (p_game, p_round, p_participant);
  insert into game25_private.minority_votes (game_id, round_id, participant_id, color) values (p_game, p_round, p_participant, p_color);
  return jsonb_build_object('recorded', true);
end;
$$;

create or replace function game25_private.process_bot_jobs(p_tournament uuid, p_game uuid, p_round uuid, p_now timestamptz)
returns integer language plpgsql set search_path = '' as $$
declare
  v_game game25_private.game_instances;
  v_job game25_private.bot_jobs;
  v_result jsonb;
  v_count integer := 0;
begin
  select g.* into v_game from game25_private.game_instances g join game25_private.tournaments t on t.id = g.tournament_id
    where t.id = p_tournament and t.current_game_id = p_game and t.is_test and t.archived_at is null and t.status = 'in_progress'
      and g.id = p_game and g.phase = 'voting' and not g.paused;
  if not found or not exists (select 1 from game25_private.game_rounds
    where id = p_round and game_id = p_game and number = v_game.round_no) then return 0; end if;

  for v_job in select * from game25_private.bot_jobs where game_id = p_game and round_id = p_round
    and completed_at is null and suspended_at is null and due_at <= p_now order by due_at, participant_id, action_kind
  loop
    case v_job.action_kind
      when 'minority_vote' then v_result := game25_private.record_minority_vote(p_tournament, p_game, p_round,
        v_job.participant_id, v_job.payload->>'color', true);
      else raise exception using message = 'bot_job_failed';
    end case;
    if v_result ? 'error' then raise exception using message = 'bot_job_failed'; end if;
    update game25_private.bot_jobs set completed_at = p_now
      where game_id = p_game and round_id = p_round and participant_id = v_job.participant_id and action_kind = v_job.action_kind;
    if (v_result->>'recorded')::boolean then v_count := v_count + 1; end if;
  end loop;
  return v_count;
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
    if p_action = 'prepare' and p_options->>'module' = 'market' and p_options->>'mode' = 'manual' then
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
      if p_action = 'fast_profile' then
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
      insert into game25_private.game_roster (game_id, tournament_id, participant_id)
        select p_game, p_tournament, id from game25_private.participants where tournament_id = p_tournament and withdrawn_at is null;
      if v_game.module_code = 'market' then perform game25_private.market_deal(p_game); end if;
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
    when 'skip_phase' then
      if v_game.timer_end is null then return jsonb_build_object('error', 'invalid_phase'); end if;
      if v_game.phase = 'reward' then return jsonb_build_object('error', 'invalid_phase'); end if;
      if v_game.phase = 'voting' and v_reason is null then return jsonb_build_object('error', 'invalid_reason'); end if;
      if v_game.module_code = 'market' and v_game.phase = 'market_summary' then
        return jsonb_build_object('error', 'invalid_phase');
      end if;
      perform game25_private.advance_auto_phase(p_tournament, p_game, v_now, auth.uid(), v_reason);
    when 'finish_game' then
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
      if v_game.phase = 'completed' then return jsonb_build_object('error', 'invalid_phase'); end if;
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

create or replace function game25_private.run_automation() returns integer
language plpgsql set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_game game25_private.game_instances;
  v_round uuid;
  v_now timestamptz;
  v_changed integer := 0;
  v_bots integer;
  v_ready boolean;
  v_failed boolean := false;
begin
  if not pg_try_advisory_xact_lock(252025, 1) then return 0; end if;

  for v_room in
    select t.* from game25_private.tournaments t join game25_private.game_instances g on g.id = t.current_game_id
    where t.status = 'in_progress' and t.archived_at is null and not g.paused and (
      (g.automatic and g.timer_end is not null and (
        (g.phase not in ('voting', 'reward') and g.timer_end <= clock_timestamp())
        or (g.phase in ('voting', 'reward') and game25_private.phase_ready(g.id))
      ))
      or (t.is_test and g.module_code = 'market' and g.phase in ('negotiation', 'voting', 'reward'))
      or (t.is_test and g.module_code = 'minority' and g.phase = 'voting' and exists (
        select 1 from game25_private.game_rounds r join game25_private.bot_jobs b on b.round_id = r.id and b.game_id = r.game_id
        where r.game_id = g.id and r.number = g.round_no and b.completed_at is null and b.suspended_at is null
          and b.due_at <= clock_timestamp()
      )))
    order by coalesce(g.timer_end, 'infinity'::timestamptz), t.id limit 50 for update of t skip locked
  loop
    begin
      select * into strict v_game from game25_private.game_instances where id = v_room.current_game_id;
      if v_game.paused then continue; end if;
      v_now := clock_timestamp();
      v_bots := 0;
      v_ready := false;

      if v_game.automatic and v_game.phase = 'negotiation'
        and v_now >= v_game.timer_end + interval '30 seconds' then
        update game25_private.game_instances set paused = true, timer_end = null,
          timer_remaining_ms = 1000 * (v_game.config->>'negotiationSeconds')::integer
          where id = v_game.id;
        perform game25_private.auto_event(v_room.id, v_game.id, 'automation_pause', null,
          'Po wznowieniu serwera administrator może ponownie uruchomić czas tej fazy.');
        perform game25_private.bump(v_room.id);
        v_changed := v_changed + 1;
        continue;
      end if;

      if v_room.is_test and v_game.module_code = 'market' then
        v_bots := game25_private.market_bots(v_room.id, v_game.id, v_now);
      elsif v_room.is_test and v_game.phase = 'voting' then
        select id into v_round from game25_private.game_rounds where game_id = v_game.id and number = v_game.round_no;
        v_bots := game25_private.process_bot_jobs(v_room.id, v_game.id, v_round, v_now);
      end if;
      if v_game.phase in ('voting', 'reward') then v_ready := game25_private.phase_ready(v_game.id); end if;

      if v_game.automatic and v_game.timer_end is not null and (
        v_ready or (v_game.phase not in ('voting', 'reward') and v_game.timer_end <= v_now)) then
        perform game25_private.advance_auto_phase(v_room.id, v_game.id, v_now, null, null);
        perform game25_private.bump(v_room.id);
        v_changed := v_changed + 1;
      elsif v_bots > 0 then
        perform game25_private.bump(v_room.id);
      end if;
    exception when others then
      v_failed := true;
      insert into game25_private.automation_errors (tournament_id, occurred_at, error_code)
      values (v_room.id, clock_timestamp(), sqlstate)
      on conflict (tournament_id) do update set occurred_at = excluded.occurred_at, error_code = excluded.error_code;
      raise warning 'GAME25 automation failed for tournament % [%]', v_room.id, sqlstate;
    end;
  end loop;

  v_now := clock_timestamp();
  update game25_private.automation_health set last_tick_at = v_now,
    last_success_at = case when v_failed then last_success_at else v_now end
  where singleton and (last_tick_at is null or last_tick_at < v_now - interval '5 seconds'
    or (not v_failed and (last_success_at is null or last_success_at < v_now - interval '5 seconds')));
  return v_changed;
end;
$$;

commit;
