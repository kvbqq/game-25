begin;

update game25_private.game_modules
set default_config = jsonb_set(default_config, '{resultSeconds}', '25')
where code = 'market';

-- New automatic instances only. Existing instances keep their version and configuration.
create function game25_private.minority_enable_combined_round() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.rules_version := greatest(new.rules_version, 2);
  new.config := jsonb_set(new.config, '{votingSeconds}', '180');
  return new;
end;
$$;

create trigger minority_enable_combined_round
before update of automatic on game25_private.game_instances for each row
when (new.module_code = 'minority' and new.automatic and not old.automatic and not new.config_locked)
execute function game25_private.minority_enable_combined_round();

create or replace function game25_private.auto_round(p_game uuid, p_number integer, p_at timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  v_game game25_private.game_instances;
  v_phase text;
  v_seconds integer;
begin
  insert into game25_private.game_rounds (game_id, number) values (p_game, p_number);
  update game25_private.game_instances set round_no = p_number where id = p_game returning * into strict v_game;
  v_phase := case when v_game.module_code = 'minority' and v_game.rules_version >= 2 then 'voting' else 'negotiation' end;
  v_seconds := (v_game.config->>(case when v_phase = 'voting' then 'votingSeconds' else 'negotiationSeconds' end))::integer;
  perform game25_private.set_auto_phase(p_game, v_phase, v_seconds, p_at);
end;
$$;

create or replace function game25_private.schedule_bot_jobs() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_round uuid;
  v_now timestamptz := clock_timestamp();
begin
  if new.phase <> 'voting' or new.module_code <> 'minority'
    or (old.phase = new.phase and old.paused = new.paused) then return new; end if;
  select * into v_room from game25_private.tournaments where id = new.tournament_id and is_test and archived_at is null;
  if not found then return new; end if;
  select id into v_round from game25_private.game_rounds where game_id = new.id and number = new.round_no;
  if not found then return new; end if;

  if old.phase = 'negotiation' or (new.automatic and new.rules_version >= 2 and old.phase in ('rules', 'revealed')) then
    insert into game25_private.bot_jobs (game_id, round_id, participant_id, action_kind, payload, due_at)
      select new.id, v_round, plan.participant_id, 'minority_vote', jsonb_build_object('color', plan.choice), v_now + game25_private.bot_delay()
        from game25_private.minority_bot_plan(new.id, v_room.bot_scenario) plan;
  elsif old.phase = 'closed' then
    update game25_private.bot_jobs set due_at = v_now + game25_private.bot_delay(), suspended_at = null
      where game_id = new.id and round_id = v_round and completed_at is null;
  elsif new.paused then
    update game25_private.bot_jobs set suspended_at = v_now where game_id = new.id and round_id = v_round and completed_at is null;
  else
    update game25_private.bot_jobs set due_at = due_at + (v_now - suspended_at), suspended_at = null
      where game_id = new.id and round_id = v_round and completed_at is null and suspended_at is not null;
  end if;
  return new;
end;
$$;

create or replace function public.game25_minority_vote(p_tournament uuid, p_game uuid, p_round uuid, p_color text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_participant uuid;
  v_result jsonb;
  v_combined boolean;
begin
  if not game25_private.is_anonymous() then return jsonb_build_object('error', 'forbidden'); end if;
  perform 1 from game25_private.tournaments where id = p_tournament for update;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  select participant_id into v_participant from game25_private.player_sessions
    where tournament_id = p_tournament and user_id = auth.uid() and revoked_at is null;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;

  select automatic and rules_version >= 2 into v_combined from game25_private.game_instances
    where id = p_game and tournament_id = p_tournament and module_code = 'minority';
  v_result := game25_private.record_minority_vote(p_tournament, p_game, p_round, v_participant, p_color, false);
  if v_result ? 'error' then
    -- A response may be lost after the last vote has already advanced the phase.
    if v_combined and v_result->>'error' = 'invalid_phase' and exists (
      select 1 from game25_private.minority_votes
        where game_id = p_game and round_id = p_round and participant_id = v_participant and color = p_color
    ) then return jsonb_build_object('ok', true); end if;
    return v_result;
  end if;
  if (v_result->>'recorded')::boolean then
    if v_combined and game25_private.phase_ready(p_game) then
      perform game25_private.advance_auto_phase(p_tournament, p_game, clock_timestamp(), null, null);
    end if;
    perform game25_private.bump(p_tournament);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

alter table game25_private.tournaments
  add column finale_started_at timestamptz,
  add column finale_skipped_at timestamptz;

create function game25_private.start_tournament_finale() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.finale_started_at := clock_timestamp() + interval '1 second';
  new.engine_version := new.engine_version + 1;
  return new;
end;
$$;

create trigger start_tournament_finale
before update of status on game25_private.tournaments for each row
when (old.status = 'in_progress' and new.status = 'finished' and new.archived_at is null)
execute function game25_private.start_tournament_finale();

create function public.game25_finale_skip(p_tournament uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_room game25_private.tournaments;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  select * into v_room from game25_private.tournaments
    where id = p_tournament and owner_id = auth.uid() and archived_at is null for update;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  if v_room.status <> 'finished' then return jsonb_build_object('error', 'invalid_phase'); end if;
  if v_room.finale_started_at is not null and v_room.finale_skipped_at is null then
    update game25_private.tournaments set finale_skipped_at = clock_timestamp(), engine_version = engine_version + 1
      where id = p_tournament;
    perform game25_private.bump(p_tournament);
  end if;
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
    'automationReady', case when v_admin then game25_private.automation_ready() end, 'showRanking', v_room.show_ranking,
    'ranking', game25_private.official_ranking(p_tournament), 'completedModules', v_completed_modules,
    'game', game25_private.engine_game(v_room.current_game_id, v_admin, v_player),
    'lastCompleted', game25_private.engine_game(v_last_completed, false, v_player),
    'finale', case when v_room.finale_started_at is not null then
      jsonb_build_object('startedAt',v_room.finale_started_at,'skippedAt',v_room.finale_skipped_at) end);
end;
$$;

revoke all on function game25_private.minority_enable_combined_round(), game25_private.start_tournament_finale(),
  public.game25_finale_skip(uuid) from public, anon, authenticated;
grant execute on function public.game25_finale_skip(uuid) to authenticated;

commit;
