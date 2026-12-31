begin;

create function game25_private.process_bot_jobs(p_tournament uuid, p_game uuid, p_round uuid, p_now timestamptz)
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
    and completed_at is null and suspended_at is null and due_at <= p_now
    and (not v_game.automatic or due_at < v_game.timer_end) order by due_at, participant_id, action_kind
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

-- Compatibility for older clients. Both callers use the same locked queue and cutoff.
create or replace function public.game25_test_tick(p_tournament uuid, p_round uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_count integer;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  select * into v_room from game25_private.tournaments where id = p_tournament and owner_id = auth.uid() for update;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  if not v_room.is_test then return jsonb_build_object('error', 'test_only'); end if;
  v_count := game25_private.process_bot_jobs(p_tournament, v_room.current_game_id, p_round, clock_timestamp());
  if v_count > 0 then perform game25_private.bump(p_tournament); end if;
  return jsonb_build_object('submitted', v_count);
end;
$$;

create function game25_private.run_automation() returns integer
language plpgsql set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_game game25_private.game_instances;
  v_round uuid;
  v_now timestamptz;
  v_changed integer := 0;
  v_bots integer;
  v_ready boolean;
begin
  update game25_private.automation_health set last_tick_at = clock_timestamp()
    where singleton and (last_tick_at is null or last_tick_at < clock_timestamp() - interval '5 seconds');

  for v_room in
    select t.* from game25_private.tournaments t join game25_private.game_instances g on g.id = t.current_game_id
    where t.status = 'in_progress' and t.archived_at is null and not g.paused and (
      (g.automatic and g.timer_end is not null and (g.timer_end <= clock_timestamp()
        or (g.phase = 'voting' and g.config->>'closeWhenReady' = 'true')))
      or (t.is_test and g.phase = 'voting' and exists (
        select 1 from game25_private.game_rounds r join game25_private.bot_jobs b on b.round_id = r.id and b.game_id = r.game_id
        where r.game_id = g.id and r.number = g.round_no and b.completed_at is null and b.suspended_at is null
          and b.due_at <= clock_timestamp() and (not g.automatic or b.due_at < g.timer_end)
      )))
    order by coalesce(g.timer_end, 'infinity'::timestamptz), t.id limit 50 for update of t skip locked
  loop
    begin
      select * into strict v_game from game25_private.game_instances where id = v_room.current_game_id;
      if v_game.paused then continue; end if;
      v_now := clock_timestamp();
      v_bots := 0;
      v_ready := false;
      if v_game.phase = 'voting' then
        select id into v_round from game25_private.game_rounds where game_id = v_game.id and number = v_game.round_no;
        if v_room.is_test then v_bots := game25_private.process_bot_jobs(v_room.id, v_game.id, v_round, v_now); end if;
        if v_game.config->>'closeWhenReady' = 'true' then
          v_ready := (select count(*) from game25_private.game_decisions where game_id = v_game.id and round_id = v_round)
            = (select count(*) from game25_private.game_roster where game_id = v_game.id);
        end if;
      end if;

      if v_game.automatic and v_game.timer_end is not null and (v_game.timer_end <= v_now or v_ready) then
        perform game25_private.advance_auto_phase(v_room.id, v_game.id, v_now, null, null);
        v_changed := v_changed + 1;
        perform game25_private.bump(v_room.id);
      elsif v_bots > 0 then
        perform game25_private.bump(v_room.id);
      end if;
    exception when others then
      -- Avoid logging a planned choice or user-controlled SQL data.
      raise warning 'GAME25 automation failed for tournament % [%]', v_room.id, sqlstate;
    end;
  end loop;
  return v_changed;
end;
$$;

revoke all on function game25_private.process_bot_jobs(uuid, uuid, uuid, timestamptz), game25_private.run_automation()
  from public, anon, authenticated, service_role;

create or replace function game25_private.engine_game(p_game uuid, p_admin boolean, p_player uuid) returns jsonb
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
    'automatic', v_game.automatic, 'config', v_game.config, 'configLocked', v_game.config_locked, 'phase', v_game.phase, 'paused', v_game.paused,
    'reason', v_game.reason, 'timerEnd', v_game.timer_end, 'timerRemainingMs', v_game.timer_remaining_ms,
    'round', case when v_round.id is not null then jsonb_build_object('id', v_round.id, 'number', v_round.number,
      'submitted', v_cast, 'eligible', v_roster) end,
    'trialPlayed', exists (select 1 from game25_private.game_rounds where game_id = p_game and number = 0),
    'canVote', exists (select 1 from game25_private.game_roster where game_id = p_game and participant_id = p_player),
    'yourVoted', exists (select 1 from game25_private.game_decisions where game_id = p_game and round_id = v_round.id and participant_id = p_player),
    'readiness', v_readiness, 'rounds', v_history, 'standings', v_standings);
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
    'automationReady', case when v_admin then game25_private.automation_ready() end, 'showRanking', v_room.show_ranking, 'ranking', game25_private.official_ranking(p_tournament),
    'completedModules', v_completed_modules, 'game', game25_private.engine_game(v_room.current_game_id, v_admin, v_player),
    'lastCompleted', game25_private.engine_game(v_last_completed, false, v_player));
end;
$$;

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
  select color into v_previous from game25_private.minority_votes where game_id = p_game and round_id = p_round and participant_id = p_participant;
  if found then
    if v_previous = p_color then return jsonb_build_object('recorded', false); end if;
    return jsonb_build_object('error', 'already_voted');
  end if;
  select * into v_round from game25_private.game_rounds where id = p_round and game_id = p_game and number = v_game.round_no;
  if not found or v_room.status <> 'in_progress' or v_room.current_game_id is distinct from p_game or v_game.phase <> 'voting' then
    return jsonb_build_object('error', 'invalid_phase');
  end if;
  if v_game.paused then return jsonb_build_object('error', 'game_paused'); end if;
  if v_game.automatic and not p_bot and (v_game.timer_end is null or v_game.timer_end <= clock_timestamp()) then
    return jsonb_build_object('error', 'vote_expired');
  end if;
  insert into game25_private.game_decisions (game_id, round_id, participant_id) values (p_game, p_round, p_participant);
  insert into game25_private.minority_votes (game_id, round_id, participant_id, color) values (p_game, p_round, p_participant, p_color);
  return jsonb_build_object('recorded', true);
end;
$$;

commit;
