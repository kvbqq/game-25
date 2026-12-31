begin;

alter table game25_private.tournaments
  add column is_test boolean not null default false,
  add column bot_scenario jsonb,
  add column archived_at timestamptz,
  add column reset_from uuid unique references game25_private.tournaments(id),
  add check (is_test or (bot_scenario is null and archived_at is null and reset_from is null));

alter table game25_private.participants
  add column is_bot boolean not null default false,
  add check (not is_bot or recovery_hash is null);

create table game25_private.bot_jobs (
  game_id uuid not null,
  round_id uuid not null,
  participant_id uuid not null,
  action_kind text not null,
  payload jsonb not null,
  due_at timestamptz not null,
  suspended_at timestamptz,
  completed_at timestamptz,
  primary key (game_id, round_id, participant_id, action_kind),
  foreign key (game_id, round_id) references game25_private.game_rounds(game_id, id),
  foreign key (game_id, participant_id) references game25_private.game_roster(game_id, participant_id)
);
alter table game25_private.bot_jobs enable row level security;
revoke all on game25_private.bot_jobs from public, anon, authenticated, service_role;

create function game25_private.guard_bot_identity() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.is_bot is distinct from new.is_bot then raise exception using message = 'bot_identity'; end if;
  end if;
  if new.is_bot and (new.recovery_hash is not null or not exists (
    select 1 from game25_private.tournaments where id = new.tournament_id and is_test and archived_at is null
  )) then raise exception using message = 'bot_identity'; end if;
  return new;
end;
$$;

create trigger game25_guard_bot_identity before insert or update of is_bot, recovery_hash, tournament_id on game25_private.participants
for each row execute function game25_private.guard_bot_identity();

create function game25_private.guard_bot_session() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from game25_private.participants where id = new.participant_id and is_bot) then
    raise exception using message = 'bot_identity';
  end if;
  return new;
end;
$$;

create trigger game25_guard_bot_session before insert or update of participant_id on game25_private.player_sessions
for each row execute function game25_private.guard_bot_session();

create function game25_private.insert_bots(p_tournament uuid, p_count integer) returns void
language plpgsql set search_path = '' as $$
declare
  v_number integer := 0;
  v_added integer := 0;
  v_name text;
begin
  while v_added < p_count loop
    v_number := v_number + 1;
    v_name := 'Bot ' || lpad(v_number::text, greatest(2, length(v_number::text)), '0');
    if not exists (select 1 from game25_private.participants
      where tournament_id = p_tournament and normalized_name = lower(v_name)) then
      insert into game25_private.participants (tournament_id, name, is_bot) values (p_tournament, v_name, true);
      v_added := v_added + 1;
    end if;
  end loop;
end;
$$;

-- Retries can find the original room but cannot change its type.
create function game25_private.create_room(p_request uuid, p_test boolean, p_parent uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_id uuid;
  v_existing game25_private.tournaments;
begin
  loop
    select * into v_existing from game25_private.tournaments where owner_id = auth.uid() and creation_request = p_request;
    if found then
      if v_existing.is_test is distinct from p_test or v_existing.reset_from is distinct from p_parent then
        return jsonb_build_object('error', 'invalid_request');
      end if;
      return jsonb_build_object('id', v_existing.id);
    end if;
    insert into game25_private.tournaments (owner_id, creation_request, room_code, is_test, registration_open, reset_from)
      values (auth.uid(), p_request, game25_private.room_pin(), p_test, p_test, p_parent)
    on conflict do nothing returning id into v_id;

    if found then
      insert into public.game25_updates (tournament_id) values (v_id);
      if p_test then perform game25_private.insert_bots(v_id, 13); end if;
      return jsonb_build_object('id', v_id);
    end if;
  end loop;
end;
$$;

create or replace function public.game25_admin_create(p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_request is null then return jsonb_build_object('error', 'invalid_request'); end if;
  return game25_private.create_room(p_request, false, null);
end;
$$;

create function public.game25_test_create(p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_request is null then return jsonb_build_object('error', 'invalid_request'); end if;
  return game25_private.create_room(p_request, true, null);
end;
$$;

create function public.game25_test_reset(p_tournament uuid, p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_new jsonb;
  v_cancelled game25_private.game_instances;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_request is null then return jsonb_build_object('error', 'invalid_request'); end if;
  select * into v_room from game25_private.tournaments where id = p_tournament and owner_id = auth.uid() for update;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  if not v_room.is_test then return jsonb_build_object('error', 'test_only'); end if;
  if v_room.archived_at is not null then
    return coalesce((select jsonb_build_object('id', id) from game25_private.tournaments
      where reset_from = p_tournament and creation_request = p_request), jsonb_build_object('error', 'test_archived'));
  end if;

  v_new := game25_private.create_room(p_request, true, p_tournament);
  if v_new ? 'error' then return v_new; end if;

  update game25_private.game_instances set phase = 'cancelled', reason = 'Reset turnieju testowego', paused = false,
    resume_timer = false, timer_end = null, timer_remaining_ms = 0
  where id = v_room.current_game_id and phase not in ('completed', 'cancelled') returning * into v_cancelled;
  if found then
    insert into game25_private.engine_events (tournament_id, version, game_id, actor_id, action, phase, round_no, reason)
      values (p_tournament, v_room.engine_version + 1, v_cancelled.id, auth.uid(), 'reset_test', 'cancelled',
        v_cancelled.round_no, v_cancelled.reason);
  end if;
  update game25_private.tournaments set archived_at = clock_timestamp(), status = 'finished', registration_open = false,
    show_ranking = false, engine_version = engine_version + 1, version = version + 1 where id = p_tournament;
  perform game25_private.bump(p_tournament);
  return v_new;
end;
$$;

create function public.game25_test_change(p_tournament uuid, p_request uuid, p_action text, p_options jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_previous game25_private.requests;
  v_hash bytea;
  v_game game25_private.game_instances;
  v_target uuid;
  v_active integer;
  v_bots integer;
  v_count integer;
  v_red integer;
  v_blue integer;
  v_green integer;
  v_scenario jsonb;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_request is null or p_action is null or length(p_action) > 20 or p_options is null
    or jsonb_typeof(p_options) <> 'object' or octet_length(p_options::text) > 1024 then
    return jsonb_build_object('error', 'invalid_request');
  end if;
  select * into v_room from game25_private.tournaments where id = p_tournament and owner_id = auth.uid() for update;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  if not v_room.is_test then return jsonb_build_object('error', 'test_only'); end if;

  v_hash := game25_private.code_hash(jsonb_build_array('test', p_action, p_options)::text);
  select * into v_previous from game25_private.requests where tournament_id = p_tournament
    and actor_id = auth.uid() and request_id = p_request;
  if found then
    if v_previous.fingerprint <> v_hash then return jsonb_build_object('error', 'invalid_request'); end if;
    return jsonb_build_object('ok', true);
  end if;
  if v_room.archived_at is not null then return jsonb_build_object('error', 'test_archived'); end if;
  if v_room.status = 'finished' then return jsonb_build_object('error', 'finished'); end if;

  select * into v_game from game25_private.game_instances where id = v_room.current_game_id;
  if p_action = 'scenario' then
    if game25_private.game_is_open(p_tournament) and (v_game.paused or v_game.phase not in ('rules', 'negotiation')) then
      return jsonb_build_object('error', 'bot_scenario_locked');
    end if;
    if p_options->>'mode' = 'counts' then
      v_red := game25_private.option_integer(p_options, 'red', 0, 15);
      v_blue := game25_private.option_integer(p_options, 'blue', 0, 15);
      v_green := game25_private.option_integer(p_options, 'green', 0, 15);
      select count(*) into v_bots from game25_private.participants where tournament_id = p_tournament and is_bot and withdrawn_at is null;
      if v_red is null or v_blue is null or v_green is null or v_red + v_blue + v_green <> v_bots then
        return jsonb_build_object('error', 'bot_scenario_count');
      end if;
      v_scenario := jsonb_build_object('red', v_red, 'blue', v_blue, 'green', v_green);
    elsif p_options->>'mode' is distinct from 'random' then
      return jsonb_build_object('error', 'invalid_request');
    end if;
    update game25_private.tournaments set bot_scenario = v_scenario where id = p_tournament;
  elsif p_action in ('add', 'fill', 'remove') then
    if game25_private.game_is_open(p_tournament) then return jsonb_build_object('error', 'game_active'); end if;
    if p_action = 'remove' then
      if not coalesce(p_options->>'participant' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$', false) then
        return jsonb_build_object('error', 'invalid_request');
      end if;
      v_target := (p_options->>'participant')::uuid;
      update game25_private.participants set withdrawn_at = coalesce(withdrawn_at, clock_timestamp())
        where id = v_target and tournament_id = p_tournament and is_bot;
      if not found then return jsonb_build_object('error', 'bot_missing'); end if;
    else
      select count(*) into v_active from game25_private.participants where tournament_id = p_tournament and withdrawn_at is null;
      v_count := game25_private.option_integer(p_options, 'count', case when p_action = 'fill' then 12 else 1 end, 15);
      if v_count is null then return jsonb_build_object('error', 'invalid_request'); end if;
      if p_action = 'fill' then v_count := greatest(0, v_count - v_active); end if;
      if v_active + v_count > 15 then return jsonb_build_object('error', 'capacity'); end if;
      perform game25_private.insert_bots(p_tournament, v_count);
    end if;
    update game25_private.tournaments set bot_scenario = null where id = p_tournament;
  else
    return jsonb_build_object('error', 'invalid_request');
  end if;

  insert into game25_private.requests (tournament_id, actor_id, request_id, fingerprint, participant_id)
    values (p_tournament, auth.uid(), p_request, v_hash, v_target);
  perform game25_private.bump(p_tournament);
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function game25_private.guard_bot_identity(), game25_private.guard_bot_session(),
  game25_private.insert_bots(uuid, integer), game25_private.create_room(uuid, boolean, uuid) from public, anon, authenticated, service_role;
revoke all on function public.game25_test_create(uuid), public.game25_test_reset(uuid, uuid),
  public.game25_test_change(uuid, uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.game25_test_create(uuid), public.game25_test_reset(uuid, uuid),
  public.game25_test_change(uuid, uuid, text, jsonb) to authenticated;

commit;
