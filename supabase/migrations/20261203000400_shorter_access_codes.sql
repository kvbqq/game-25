begin;

-- Existing room strings and hashes remain valid.
create function game25_private.room_pin() returns text
language plpgsql volatile set search_path = '' as $$
declare
  v_sample bigint;
begin
  loop
    v_sample := ('x' || encode(extensions.gen_random_bytes(3), 'hex'))::bit(24)::bigint;
    if v_sample < 16000000 then return lpad((v_sample % 1000000)::text, 6, '0'); end if;
  end loop;
end;
$$;

create function game25_private.short_recovery(p_seed bytea, p_actor uuid, p_request uuid, p_action text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_sample bigint := ('x' || substr(encode(extensions.hmac(
    convert_to(jsonb_build_array('short', p_actor, p_request, p_action)::text, 'UTF8'), p_seed, 'sha256'), 'hex'), 1, 10))::bit(40)::bigint;
  v_result text := '';
begin
  for i in reverse 7..0 loop
    v_result := v_result || substr(v_alphabet, ((v_sample >> (i * 5)) & 31)::integer + 1, 1);
  end loop;
  return v_result;
end;
$$;

create function game25_private.issued_recovery(p_hash bytea, p_seed bytea, p_actor uuid, p_request uuid, p_action text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  v_code text := game25_private.short_recovery(p_seed, p_actor, p_request, p_action);
begin
  if p_hash = game25_private.code_hash(v_code) then return v_code; end if;
  v_code := game25_private.recovery_code(p_seed, p_actor, p_request, p_action);
  if p_hash = game25_private.code_hash(v_code) then return v_code; end if;
  return null;
end;
$$;

revoke all on function game25_private.room_pin(),
  game25_private.short_recovery(bytea, uuid, uuid, text),
  game25_private.issued_recovery(bytea, bytea, uuid, uuid, text)
  from public, anon, authenticated, service_role;

create or replace function public.game25_admin_create(p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_request is null then return jsonb_build_object('error', 'invalid_request'); end if;

  loop
    select id into v_id from game25_private.tournaments where owner_id = auth.uid() and creation_request = p_request;
    if found then return jsonb_build_object('id', v_id); end if;

    insert into game25_private.tournaments (owner_id, creation_request, room_code)
    values (auth.uid(), p_request, game25_private.room_pin())
    on conflict do nothing returning id into v_id;

    if found then
      insert into public.game25_updates (tournament_id) values (v_id);
      return jsonb_build_object('id', v_id);
    end if;
  end loop;
end;
$$;

create or replace function public.game25_admin_change(
  p_tournament uuid, p_request uuid, p_action text, p_version integer,
  p_participant uuid, p_value text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_person game25_private.participants;
  v_previous game25_private.requests;
  v_fingerprint bytea := game25_private.code_hash(jsonb_build_array('admin', p_action, p_version, p_participant, p_value)::text);
  v_target uuid := p_participant;
  v_name text;
  v_code text;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_request is null then return jsonb_build_object('error', 'invalid_request'); end if;

  select * into v_room from game25_private.tournaments where id = p_tournament and owner_id = auth.uid() for update;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;

  select * into v_previous from game25_private.requests
    where tournament_id = p_tournament and actor_id = auth.uid() and request_id = p_request;
  if found then
    if v_previous.fingerprint <> v_fingerprint then return jsonb_build_object('error', 'invalid_request'); end if;
    if p_action in ('add', 'reset') then
      select game25_private.issued_recovery(recovery_hash, v_room.recovery_seed, auth.uid(), p_request, 'admin-' || p_action)
        into v_code from game25_private.participants where id = v_previous.participant_id;
    end if;
    return jsonb_build_object('ok', true, 'recoveryCode', v_code);
  end if;

  if v_room.status = 'finished' then return jsonb_build_object('error', 'finished'); end if;

  if p_action in ('open_registration', 'close_registration', 'start', 'finish') then
    if p_version is distinct from v_room.version then return jsonb_build_object('error', 'state_changed'); end if;
    if p_action = 'start' and v_room.status <> 'lobby' then return jsonb_build_object('error', 'state_changed'); end if;
    if p_action = 'finish' and v_room.status <> 'in_progress' then return jsonb_build_object('error', 'state_changed'); end if;

    update game25_private.tournaments set
      status = case p_action when 'start' then 'in_progress' when 'finish' then 'finished' else status end,
      registration_open = p_action = 'open_registration', version = version + 1
    where id = p_tournament;
  elsif p_action = 'add' then
    v_name := game25_private.clean_name(p_value);
    if not game25_private.valid_name(v_name) then return jsonb_build_object('error', 'invalid_name'); end if;
    if exists (select 1 from game25_private.participants
      where tournament_id = p_tournament and normalized_name = lower(v_name)) then
      return jsonb_build_object('error', 'name_taken');
    end if;
    if game25_private.room_is_full(p_tournament) then
      return jsonb_build_object('error', 'capacity');
    end if;
    v_code := game25_private.short_recovery(v_room.recovery_seed, auth.uid(), p_request, 'admin-add');
    if exists (select 1 from game25_private.participants where tournament_id = p_tournament
      and recovery_hash = game25_private.code_hash(v_code)) then return jsonb_build_object('error', 'code_collision'); end if;
    insert into game25_private.participants (tournament_id, name, recovery_hash)
      values (p_tournament, v_name, game25_private.code_hash(v_code)) returning id into v_target;
  elsif p_action in ('rename', 'withdraw', 'restore', 'reset') then
    select * into v_person from game25_private.participants where tournament_id = p_tournament and id = p_participant;
    if not found then return jsonb_build_object('error', 'participant_missing'); end if;

    case p_action
      when 'rename' then
        v_name := game25_private.clean_name(p_value);
        if not game25_private.valid_name(v_name) then return jsonb_build_object('error', 'invalid_name'); end if;
        if exists (select 1 from game25_private.participants
          where tournament_id = p_tournament and id <> p_participant and normalized_name = lower(v_name)) then
          return jsonb_build_object('error', 'name_taken');
        end if;
        update game25_private.participants set name = v_name where id = p_participant;
      when 'withdraw' then
        update game25_private.participants set withdrawn_at = coalesce(withdrawn_at, now()) where id = p_participant;
      when 'restore' then
        if v_person.withdrawn_at is not null and game25_private.room_is_full(p_tournament) then
          return jsonb_build_object('error', 'capacity');
        end if;
        update game25_private.participants set withdrawn_at = null where id = p_participant;
      when 'reset' then
        v_code := game25_private.short_recovery(v_room.recovery_seed, auth.uid(), p_request, 'admin-reset');
        if exists (select 1 from game25_private.participants where tournament_id = p_tournament
          and recovery_hash = game25_private.code_hash(v_code)) then return jsonb_build_object('error', 'code_collision'); end if;
        update game25_private.player_sessions set revoked_at = clock_timestamp()
          where participant_id = p_participant and revoked_at is null;
        update game25_private.participants set recovery_hash = game25_private.code_hash(v_code), last_seen_at = null
          where id = p_participant;
    end case;
  else
    return jsonb_build_object('error', 'invalid_request');
  end if;

  insert into game25_private.requests (tournament_id, actor_id, request_id, fingerprint, participant_id)
    values (p_tournament, auth.uid(), p_request, v_fingerprint, v_target);
  perform game25_private.bump(p_tournament);
  return jsonb_build_object('ok', true, 'recoveryCode', v_code);
end;
$$;

create or replace function public.game25_player_submit(p_room text, p_request uuid, p_action text, p_value text)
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
  v_entered text;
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
    select game25_private.issued_recovery(recovery_hash, v_room.recovery_seed, v_actor, p_request, v_action)
      into v_code from game25_private.participants where id = v_session.participant_id;
    return jsonb_build_object('ok', true, 'recoveryCode', v_code);
  end if;

  if not game25_private.consume_attempt(v_action || ':' || v_actor, 8) then
    return jsonb_build_object('error', 'rate_limited');
  end if;
  if p_action in ('join', 'recover') and not game25_private.consume_attempt(v_action || ':room:' || v_room.id, case when p_action = 'recover' then 30 else 100 end) then
    return jsonb_build_object('error', 'rate_limited');
  end if;

  v_code := game25_private.short_recovery(v_room.recovery_seed, v_actor, p_request, v_action);
  v_hash := game25_private.code_hash(v_code);
  if exists (select 1 from game25_private.participants where tournament_id = v_room.id and recovery_hash = v_hash) then
    return jsonb_build_object('error', 'code_collision');
  end if;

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
      v_entered := regexp_replace(p_value, '[[:space:]-]', '', 'g');
      if v_entered ~ '^[0-9a-fA-F]{32}$' then
        v_entered := lower(v_entered);
      elsif upper(v_entered) ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$' then
        v_entered := upper(v_entered);
      else
        return jsonb_build_object('error', 'invalid_recovery');
      end if;
      select * into v_person from game25_private.participants
        where tournament_id = v_room.id and recovery_hash = game25_private.code_hash(v_entered);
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

commit;
