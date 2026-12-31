begin;

create function public.game25_admin_access() returns boolean
language sql stable security definer set search_path = '' as $$
  select game25_private.is_admin();
$$;

create function public.game25_admin_rooms() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_rooms jsonb;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'roomCode', room_code, 'status', status)
    order by created_at desc, id), '[]'::jsonb) into v_rooms
  from game25_private.tournaments where owner_id = auth.uid();

  return jsonb_build_object('rooms', v_rooms);
end;
$$;

create function public.game25_admin_create(p_request uuid) returns jsonb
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
    values (auth.uid(), p_request, upper(encode(extensions.gen_random_bytes(4), 'hex')))
    on conflict do nothing returning id into v_id;

    if found then
      insert into public.game25_updates (tournament_id) values (v_id);
      return jsonb_build_object('id', v_id);
    end if;
  end loop;
end;
$$;

create function public.game25_admin_snapshot(p_tournament uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_people jsonb;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  select * into v_room from game25_private.tournaments where id = p_tournament and owner_id = auth.uid();
  if not found then return jsonb_build_object('error', 'forbidden'); end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'name', name,
    'presence', case when withdrawn_at is null then 'active' else 'withdrawn' end,
    'connection', case when game25_private.online(last_seen_at) then 'connected' else 'disconnected' end
  ) order by created_at, id), '[]'::jsonb) into v_people
  from game25_private.participants where tournament_id = p_tournament;

  return jsonb_build_object('id', v_room.id, 'roomCode', v_room.room_code,
    'registrationOpen', v_room.registration_open, 'status', v_room.status, 'version', v_room.version,
    'displayToken', v_room.display_token, 'participants', v_people);
end;
$$;

create function public.game25_admin_change(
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
      v_code := game25_private.recovery_code(v_room.recovery_seed, auth.uid(), p_request, 'admin-' || p_action);
      if not exists (select 1 from game25_private.participants
        where id = v_previous.participant_id and recovery_hash = game25_private.code_hash(v_code)) then v_code := null; end if;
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
    v_code := game25_private.recovery_code(v_room.recovery_seed, auth.uid(), p_request, 'admin-add');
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
        v_code := game25_private.recovery_code(v_room.recovery_seed, auth.uid(), p_request, 'admin-reset');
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

revoke all on function public.game25_admin_access(), public.game25_admin_rooms(),
  public.game25_admin_create(uuid), public.game25_admin_snapshot(uuid),
  public.game25_admin_change(uuid, uuid, text, integer, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.game25_admin_access(), public.game25_admin_rooms(),
  public.game25_admin_create(uuid), public.game25_admin_snapshot(uuid),
  public.game25_admin_change(uuid, uuid, text, integer, uuid, text) to authenticated;

commit;
