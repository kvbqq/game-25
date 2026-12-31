begin;

create function public.game25_player_submit(p_room text, p_request uuid, p_action text, p_value text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_room game25_private.tournaments;
  v_person game25_private.participants;
  v_session game25_private.player_sessions;
  v_previous game25_private.requests;
  v_action text := 'player-' || p_action;
  v_fingerprint bytea;
  v_name text;
  v_code text;
  v_hash bytea;
begin
  if not game25_private.is_anonymous() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_request is null or coalesce(p_action, '') not in ('join', 'recover', 'rotate')
    or coalesce(octet_length(p_value), 0) > 1024 then
    return jsonb_build_object('error', 'invalid_request');
  end if;
  v_fingerprint := game25_private.code_hash(jsonb_build_array(v_action, p_value)::text);

  select * into v_room from game25_private.tournaments where room_code = upper(btrim(p_room)) for update;
  if not found then
    if not game25_private.consume_attempt(v_action || ':' || v_actor, 8) then
      return jsonb_build_object('error', 'rate_limited');
    end if;
    return jsonb_build_object('error', case when p_action = 'recover' then 'invalid_recovery' else 'room_missing' end);
  end if;

  if exists (select 1 from game25_private.display_sessions where tournament_id = v_room.id and user_id = v_actor) then
    return jsonb_build_object('error', 'forbidden');
  end if;

  select * into v_session from game25_private.player_sessions where tournament_id = v_room.id and user_id = v_actor;
  select * into v_previous from game25_private.requests
    where tournament_id = v_room.id and actor_id = v_actor and request_id = p_request;
  if found then
    if v_previous.fingerprint <> v_fingerprint then return jsonb_build_object('error', 'invalid_request'); end if;
    if v_session.participant_id is distinct from v_previous.participant_id or v_session.revoked_at is not null then
      return jsonb_build_object('error', 'session_revoked');
    end if;
    v_code := game25_private.recovery_code(v_room.recovery_seed, v_actor, p_request, v_action);
    if not exists (select 1 from game25_private.participants
      where id = v_session.participant_id and recovery_hash = game25_private.code_hash(v_code)) then v_code := null; end if;
    return jsonb_build_object('ok', true, 'recoveryCode', v_code);
  end if;

  if not game25_private.consume_attempt(v_action || ':' || v_actor, 8) then
    return jsonb_build_object('error', 'rate_limited');
  end if;
  if p_action in ('join', 'recover') and not game25_private.consume_attempt(v_action || ':room:' || v_room.id, 100) then
    return jsonb_build_object('error', 'rate_limited');
  end if;

  v_code := game25_private.recovery_code(v_room.recovery_seed, v_actor, p_request, v_action);
  v_hash := game25_private.code_hash(v_code);

  case p_action
    when 'join' then
      if v_session.revoked_at is not null then return jsonb_build_object('error', 'session_revoked'); end if;
      if v_session.participant_id is not null then return jsonb_build_object('ok', true, 'recoveryCode', null); end if;
      if not v_room.registration_open then return jsonb_build_object('error', 'registration_closed'); end if;
      v_name := game25_private.clean_name(p_value);
      if not game25_private.valid_name(v_name) then return jsonb_build_object('error', 'invalid_name'); end if;
      if exists (select 1 from game25_private.participants
        where tournament_id = v_room.id and normalized_name = lower(v_name)) then
        return jsonb_build_object('error', 'name_taken');
      end if;
      if game25_private.room_is_full(v_room.id) then
        return jsonb_build_object('error', 'capacity');
      end if;

      insert into game25_private.participants (tournament_id, name, recovery_hash, last_seen_at)
        values (v_room.id, v_name, v_hash, clock_timestamp()) returning * into v_person;
      insert into game25_private.player_sessions (tournament_id, user_id, participant_id) values (v_room.id, v_actor, v_person.id);
    when 'recover' then
      if not coalesce(p_value ~ '^[0-9a-f]{32}$', false) then return jsonb_build_object('error', 'invalid_recovery'); end if;
      select * into v_person from game25_private.participants
        where tournament_id = v_room.id and recovery_hash = game25_private.code_hash(p_value);
      if not found then return jsonb_build_object('error', 'invalid_recovery'); end if;
      if v_session.participant_id is not null and v_session.participant_id <> v_person.id then
        return jsonb_build_object('error', 'session_in_use');
      end if;

      update game25_private.player_sessions set revoked_at = clock_timestamp()
        where participant_id = v_person.id and revoked_at is null and user_id <> v_actor;
      insert into game25_private.player_sessions (tournament_id, user_id, participant_id) values (v_room.id, v_actor, v_person.id)
        on conflict (tournament_id, user_id) do update set revoked_at = null;
      update game25_private.participants set recovery_hash = v_hash, last_seen_at = clock_timestamp() where id = v_person.id;
    when 'rotate' then
      if v_session.participant_id is null or v_session.revoked_at is not null then
        return jsonb_build_object('error', 'session_revoked');
      end if;
      update game25_private.participants set recovery_hash = v_hash where id = v_session.participant_id returning * into v_person;
  end case;

  insert into game25_private.requests (tournament_id, actor_id, request_id, fingerprint, participant_id)
    values (v_room.id, v_actor, p_request, v_fingerprint, v_person.id);
  perform game25_private.bump(v_room.id);
  return jsonb_build_object('ok', true, 'recoveryCode', v_code);
end;
$$;

create function public.game25_player_snapshot(p_room text, p_touch boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_session game25_private.player_sessions;
  v_person game25_private.participants;
begin
  if not game25_private.is_anonymous() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_touch then
    select * into v_room from game25_private.tournaments where room_code = upper(btrim(p_room)) for update;
  else
    select * into v_room from game25_private.tournaments where room_code = upper(btrim(p_room));
  end if;
  if not found then return jsonb_build_object('error', 'not_registered'); end if;

  select * into v_session from game25_private.player_sessions where tournament_id = v_room.id and user_id = auth.uid();
  if not found then return jsonb_build_object('error', 'not_registered'); end if;
  if v_session.revoked_at is not null then return jsonb_build_object('error', 'session_revoked'); end if;

  select * into v_person from game25_private.participants where id = v_session.participant_id;
  if p_touch and (v_person.last_seen_at is null or v_person.last_seen_at < statement_timestamp() - interval '12 seconds') then
    update game25_private.participants set last_seen_at = clock_timestamp() where id = v_person.id;
    if not game25_private.online(v_person.last_seen_at) then perform game25_private.bump(v_room.id); end if;
  end if;

  return jsonb_build_object('id', v_room.id, 'roomCode', v_room.room_code,
    'registrationOpen', v_room.registration_open, 'status', v_room.status,
    'participant', jsonb_build_object('id', v_person.id, 'name', v_person.name,
      'presence', case when v_person.withdrawn_at is null then 'active' else 'withdrawn' end));
end;
$$;

create function public.game25_display_authorize(p_tournament uuid, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not game25_private.is_anonymous() then return jsonb_build_object('error', 'forbidden'); end if;
  if not game25_private.consume_attempt('display:' || auth.uid(), 8) then
    return jsonb_build_object('error', 'rate_limited');
  end if;

  select id into v_id from game25_private.tournaments where id = p_tournament and display_token = p_token for update;
  if not found or exists (select 1 from game25_private.player_sessions
    where tournament_id = p_tournament and user_id = auth.uid()) then
    return jsonb_build_object('error', 'forbidden');
  end if;

  insert into game25_private.display_sessions (tournament_id, user_id) values (v_id, auth.uid()) on conflict do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

create function public.game25_display_snapshot(p_tournament uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_people jsonb;
  v_registered integer;
  v_online integer;
begin
  if not game25_private.is_anonymous() or not exists (select 1 from game25_private.display_sessions
    where tournament_id = p_tournament and user_id = auth.uid()) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  select * into v_room from game25_private.tournaments where id = p_tournament;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by created_at, id)
    filter (where withdrawn_at is null), '[]'::jsonb),
    count(*), count(*) filter (where withdrawn_at is null and game25_private.online(last_seen_at))
    into v_people, v_registered, v_online
  from game25_private.participants where tournament_id = p_tournament;

  return jsonb_build_object('id', v_room.id, 'roomCode', v_room.room_code,
    'registrationOpen', v_room.registration_open, 'status', v_room.status,
    'participants', v_people, 'registeredCount', v_registered, 'connectedCount', v_online);
end;
$$;

revoke all on function public.game25_player_submit(text, uuid, text, text), public.game25_player_snapshot(text, boolean),
  public.game25_display_authorize(uuid, text), public.game25_display_snapshot(uuid) from public, anon, authenticated, service_role;
grant execute on function public.game25_player_submit(text, uuid, text, text), public.game25_player_snapshot(text, boolean),
  public.game25_display_authorize(uuid, text), public.game25_display_snapshot(uuid) to authenticated;

commit;
