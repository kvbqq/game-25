begin;

-- Callers resolve their own actor under the tournament lock. This validates every ballot.
create function game25_private.record_minority_vote(p_tournament uuid, p_game uuid, p_round uuid,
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
  insert into game25_private.game_decisions (game_id, round_id, participant_id) values (p_game, p_round, p_participant);
  insert into game25_private.minority_votes (game_id, round_id, participant_id, color) values (p_game, p_round, p_participant, p_color);
  return jsonb_build_object('recorded', true);
end;
$$;

create or replace function public.game25_minority_vote(p_tournament uuid, p_game uuid, p_round uuid, p_color text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_participant uuid;
  v_result jsonb;
begin
  if not game25_private.is_anonymous() then return jsonb_build_object('error', 'forbidden'); end if;
  perform 1 from game25_private.tournaments where id = p_tournament for update;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  select participant_id into v_participant from game25_private.player_sessions
    where tournament_id = p_tournament and user_id = auth.uid() and revoked_at is null;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;

  v_result := game25_private.record_minority_vote(p_tournament, p_game, p_round, v_participant, p_color, false);
  if v_result ? 'error' then return v_result; end if;
  if (v_result->>'recorded')::boolean then perform game25_private.bump(p_tournament); end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- The module sees its bot roster and configured scenario, not the existing ballots.
create function game25_private.minority_bot_plan(p_game uuid, p_scenario jsonb)
returns table (participant_id uuid, choice text) language plpgsql volatile set search_path = '' as $$
declare
  v_red integer := (p_scenario->>'red')::integer;
  v_blue integer := (p_scenario->>'blue')::integer;
  v_green integer := (p_scenario->>'green')::integer;
  v_count integer;
begin
  if p_scenario is not null then
    select count(*) into v_count from game25_private.game_roster r join game25_private.participants p on p.id = r.participant_id
      where r.game_id = p_game and p.is_bot;
    if v_red + v_blue + v_green is distinct from v_count then raise exception using message = 'bot_scenario_count'; end if;
  end if;
  return query
    select lineup.id, case
      when p_scenario is null then (array['red', 'blue', 'green'])[1 + floor(random() * 3)::integer]
      when lineup.position <= v_red then 'red' when lineup.position <= v_red + v_blue then 'blue' else 'green' end
    from (select p.id, row_number() over (order by random()) as position
      from game25_private.game_roster r join game25_private.participants p on p.id = r.participant_id
      where r.game_id = p_game and p.is_bot) lineup;
end;
$$;

create function game25_private.bot_delay() returns interval language sql volatile set search_path = '' as $$
  select interval '1 second' * (1 + random() * 4);
$$;

create function game25_private.schedule_bot_jobs() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_round uuid;
  v_now timestamptz := clock_timestamp();
begin
  if new.phase <> 'voting' or (old.phase = new.phase and old.paused = new.paused) then return new; end if;
  select * into v_room from game25_private.tournaments where id = new.tournament_id and is_test and archived_at is null;
  if not found then return new; end if;
  select id into v_round from game25_private.game_rounds where game_id = new.id and number = new.round_no;
  if not found then return new; end if;

  if old.phase = 'negotiation' then
    case new.module_code
      when 'minority' then
        insert into game25_private.bot_jobs (game_id, round_id, participant_id, action_kind, payload, due_at)
          select new.id, v_round, plan.participant_id, 'minority_vote', jsonb_build_object('color', plan.choice), v_now + game25_private.bot_delay()
            from game25_private.minority_bot_plan(new.id, v_room.bot_scenario) plan;
      else null;
    end case;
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

create trigger game25_schedule_bot_jobs after update of phase, paused on game25_private.game_instances
for each row execute function game25_private.schedule_bot_jobs();

create function public.game25_test_tick(p_tournament uuid, p_round uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_game game25_private.game_instances;
  v_job game25_private.bot_jobs;
  v_result jsonb;
  v_count integer := 0;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  select * into v_room from game25_private.tournaments where id = p_tournament and owner_id = auth.uid() for update;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  if not v_room.is_test then return jsonb_build_object('error', 'test_only'); end if;
  if v_room.archived_at is not null or v_room.status <> 'in_progress' then return jsonb_build_object('submitted', 0); end if;
  select * into v_game from game25_private.game_instances where id = v_room.current_game_id and phase = 'voting' and not paused;
  if not found or not exists (select 1 from game25_private.game_rounds
    where id = p_round and game_id = v_game.id and number = v_game.round_no) then return jsonb_build_object('submitted', 0); end if;

  for v_job in select * from game25_private.bot_jobs where game_id = v_game.id and round_id = p_round
    and completed_at is null and suspended_at is null and due_at <= clock_timestamp() order by due_at, participant_id
  loop
    case v_job.action_kind
      when 'minority_vote' then v_result := game25_private.record_minority_vote(p_tournament, v_game.id, p_round,
        v_job.participant_id, v_job.payload->>'color', true);
      else raise exception using message = 'bot_job_failed';
    end case;
    if v_result ? 'error' then raise exception using message = 'bot_job_failed'; end if;
    update game25_private.bot_jobs set completed_at = clock_timestamp()
      where game_id = v_game.id and round_id = p_round and participant_id = v_job.participant_id and action_kind = v_job.action_kind;
    if (v_result->>'recorded')::boolean then v_count := v_count + 1; end if;
  end loop;
  if v_count > 0 then perform game25_private.bump(p_tournament); end if;
  return jsonb_build_object('submitted', v_count);
end;
$$;

revoke all on function game25_private.record_minority_vote(uuid, uuid, uuid, uuid, text, boolean),
  game25_private.minority_bot_plan(uuid, jsonb), game25_private.bot_delay(), game25_private.schedule_bot_jobs()
  from public, anon, authenticated, service_role;
revoke all on function public.game25_test_tick(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.game25_test_tick(uuid, uuid) to authenticated;

commit;
