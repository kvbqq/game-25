begin;

alter table game25_private.game_instances
  add column automatic boolean not null default false,
  add column auto_trial boolean not null default false;
alter table game25_private.engine_events alter column actor_id drop not null;

create table game25_private.automation_health (
  singleton boolean primary key default true check (singleton),
  last_tick_at timestamptz
);
insert into game25_private.automation_health default values;
alter table game25_private.automation_health enable row level security;

create function game25_private.automation_ready() returns boolean language sql stable set search_path = '' as $$
  select coalesce((select last_tick_at > statement_timestamp() - interval '20 seconds'
    from game25_private.automation_health where singleton), false);
$$;

create or replace function game25_private.running_ms(p_end timestamptz, p_remaining integer, p_now timestamptz)
returns integer language sql immutable set search_path = '' as $$
  select case when p_end is null then p_remaining
    else greatest(0, least(3600000, floor(extract(epoch from (p_end - p_now)) * 1000)))::integer end;
$$;

create or replace function game25_private.game_is_open(p_tournament uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from game25_private.tournaments t join game25_private.game_instances g on g.id = t.current_game_id
    where t.id = p_tournament and (g.phase not in ('completed', 'cancelled')
      or (g.automatic and g.phase = 'completed' and (g.timer_end is not null or g.paused))));
$$;

create function game25_private.set_auto_phase(p_game uuid, p_phase text, p_seconds integer, p_at timestamptz)
returns void language sql set search_path = '' as $$
  update game25_private.game_instances set phase = p_phase, paused = false, resume_timer = false,
    timer_end = p_at + p_seconds * interval '1 second', timer_remaining_ms = p_seconds * 1000 where id = p_game;
$$;

create function game25_private.auto_round(p_game uuid, p_number integer, p_at timestamptz)
returns void language plpgsql set search_path = '' as $$
declare v_seconds integer;
begin
  insert into game25_private.game_rounds (game_id, number) values (p_game, p_number);
  update game25_private.game_instances set round_no = p_number where id = p_game
    returning (config->>'negotiationSeconds')::integer into v_seconds;
  perform game25_private.set_auto_phase(p_game, 'negotiation', v_seconds, p_at);
end;
$$;

create function game25_private.auto_event(p_tournament uuid, p_game uuid, p_action text, p_actor uuid, p_reason text)
returns void language sql set search_path = '' as $$
  with updated as (update game25_private.tournaments set engine_version = engine_version + 1
    where id = p_tournament returning engine_version)
  insert into game25_private.engine_events (tournament_id, version, game_id, actor_id, action, phase, round_no, reason)
  select p_tournament, updated.engine_version, g.id, p_actor, p_action, g.phase, g.round_no, p_reason
    from updated cross join game25_private.game_instances g where g.id = p_game;
$$;

create function game25_private.auto_finish(p_game uuid, p_round integer, p_at timestamptz, p_reason text)
returns void language plpgsql set search_path = '' as $$
declare v_game game25_private.game_instances;
begin
  select * into strict v_game from game25_private.game_instances where id = p_game;
  case v_game.module_code
    when 'minority' then perform game25_private.minority_post_scores(p_game);
    else raise exception using message = 'module_unavailable';
  end case;
  update game25_private.game_instances set round_no = p_round, reason = p_reason where id = p_game;
  perform game25_private.set_auto_phase(p_game, 'completed', (v_game.config->>'standingsSeconds')::integer, p_at);
end;
$$;

-- One transition per invocation. New deadlines are relative to the actual transition time.
create function game25_private.advance_auto_phase(p_tournament uuid, p_game uuid, p_at timestamptz,
  p_actor uuid, p_reason text) returns void language plpgsql set search_path = '' as $$
declare
  v_game game25_private.game_instances;
  v_round uuid;
  v_result jsonb;
  v_reason text := p_reason;
begin
  select * into strict v_game from game25_private.game_instances where id = p_game and tournament_id = p_tournament;
  case v_game.phase
    when 'rules' then
      perform game25_private.auto_round(p_game, case when v_game.auto_trial then 0 else 1 end, p_at);
    when 'negotiation' then
      perform game25_private.set_auto_phase(p_game, 'voting', (v_game.config->>'votingSeconds')::integer, p_at);
    when 'voting' then
      select id into strict v_round from game25_private.game_rounds where game_id = p_game and number = v_game.round_no;
      case v_game.module_code
        when 'minority' then v_result := game25_private.minority_round_result(v_round);
        else raise exception using message = 'module_unavailable';
      end case;
      if (v_result->>'validVotes')::integer < (select count(*) from game25_private.game_roster where game_id = p_game) then
        v_reason := coalesce(v_reason, 'Upłynął czas głosowania. Brakujące głosy pominięto.');
      end if;
      update game25_private.game_rounds set result = v_result, revealed_at = p_at, close_reason = v_reason where id = v_round;
      perform game25_private.set_auto_phase(p_game, 'revealed', (v_game.config->>'resultSeconds')::integer, p_at);
    when 'revealed' then
      if v_game.round_no < (v_game.config->>'rounds')::integer then
        perform game25_private.auto_round(p_game, v_game.round_no + 1, p_at);
      else
        perform game25_private.auto_finish(p_game, v_game.round_no, p_at, null);
      end if;
    when 'completed' then
      update game25_private.game_instances set timer_end = null, timer_remaining_ms = 0, paused = false where id = p_game;
      update game25_private.tournaments set current_game_id = null, show_ranking = true where id = p_tournament;
    else raise exception using message = 'invalid_phase';
  end case;
  perform game25_private.auto_event(p_tournament, p_game, case when p_actor is null then 'auto_advance' else 'skip_phase' end, p_actor, v_reason);
end;
$$;

-- Keep the existing RPC for manual instances. Only the new public wrapper can invoke it.
alter function public.game25_engine_change(uuid, uuid, integer, uuid, text, jsonb) set schema game25_private;
alter function game25_private.game25_engine_change(uuid, uuid, integer, uuid, text, jsonb) rename to manual_engine_change;
revoke all on function game25_private.manual_engine_change(uuid, uuid, integer, uuid, text, jsonb)
  from public, anon, authenticated, service_role;

create function public.game25_engine_change(p_tournament uuid, p_game uuid, p_version integer, p_request uuid,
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
    v_out := game25_private.manual_engine_change(p_tournament, p_game, p_version, p_request, p_action, p_options);
    if p_action = 'prepare' and v_out ? 'ok' and coalesce(p_options->>'mode', 'automatic') = 'automatic' then
      update game25_private.game_instances set automatic = true, config = config ||
        '{"rulesSeconds":30,"negotiationSeconds":180,"votingSeconds":30,"resultSeconds":20,"standingsSeconds":45,"closeWhenReady":false}'::jsonb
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
        v_result := v_game.config || '{"rulesSeconds":3,"negotiationSeconds":4,"votingSeconds":12,"resultSeconds":3,"standingsSeconds":6,"closeWhenReady":true}'::jsonb;
      else
        v_result := jsonb_build_object(
          'rounds', game25_private.option_integer(p_options, 'rounds', 1, 20),
          'reveal', p_options->>'reveal',
          'rulesSeconds', game25_private.option_integer(p_options, 'rulesSeconds', 1, 3600),
          'negotiationSeconds', game25_private.option_integer(p_options, 'negotiationSeconds', 1, 3600),
          'votingSeconds', game25_private.option_integer(p_options, 'votingSeconds', 1, 3600),
          'resultSeconds', game25_private.option_integer(p_options, 'resultSeconds', 1, 3600),
          'standingsSeconds', game25_private.option_integer(p_options, 'standingsSeconds', 1, 3600),
          'closeWhenReady', coalesce(p_options->'closeWhenReady', 'false'::jsonb));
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
      if v_players < (select case when allow_small_games then 2 else 12 end from game25_private.engine_settings where singleton) then
        return jsonb_build_object('error', 'too_few_players');
      end if;
      insert into game25_private.game_roster (game_id, tournament_id, participant_id)
        select p_game, p_tournament, id from game25_private.participants where tournament_id = p_tournament and withdrawn_at is null;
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
      if v_game.phase = 'voting' and v_reason is null then return jsonb_build_object('error', 'invalid_reason'); end if;
      perform game25_private.advance_auto_phase(p_tournament, p_game, v_now, auth.uid(), v_reason);
    when 'finish_game' then
      if v_game.phase in ('rules', 'completed') then return jsonb_build_object('error', 'invalid_phase'); end if;
      select max(number) into v_round from game25_private.game_rounds where game_id = p_game and number > 0 and revealed_at is not null;
      if v_round is null then return jsonb_build_object('error', 'invalid_phase'); end if;
      if v_reason is null then return jsonb_build_object('error', 'invalid_reason'); end if;
      perform game25_private.auto_finish(p_game, v_round, v_now, v_reason);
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

revoke all on function game25_private.automation_ready(), game25_private.set_auto_phase(uuid, text, integer, timestamptz),
  game25_private.auto_round(uuid, integer, timestamptz), game25_private.auto_event(uuid, uuid, text, uuid, text),
  game25_private.auto_finish(uuid, integer, timestamptz, text),
  game25_private.advance_auto_phase(uuid, uuid, timestamptz, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.game25_engine_change(uuid, uuid, integer, uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.game25_engine_change(uuid, uuid, integer, uuid, text, jsonb) to authenticated;

commit;
