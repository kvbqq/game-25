begin;

create or replace function public.game25_admin_rooms() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_rooms jsonb;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'roomCode', room_code, 'status', status, 'isTest', is_test)
    order by created_at desc, id), '[]'::jsonb) into v_rooms
  from game25_private.tournaments where owner_id = auth.uid() and archived_at is null;

  return jsonb_build_object('rooms', v_rooms, 'testRoomsAvailable', true);
end;
$$;

create or replace function public.game25_admin_snapshot(p_tournament uuid) returns jsonb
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
  ) || case when is_bot then jsonb_build_object('isBot', true) else '{}'::jsonb end order by created_at, id), '[]'::jsonb) into v_people
  from game25_private.participants where tournament_id = p_tournament;

  return jsonb_build_object('id', v_room.id, 'roomCode', v_room.room_code,
    'registrationOpen', v_room.registration_open, 'status', v_room.status, 'version', v_room.version,
    'displayToken', v_room.display_token, 'participants', v_people) || case when v_room.is_test
    then jsonb_build_object('isTest', true, 'botScenario', v_room.bot_scenario) else '{}'::jsonb end;
end;
$$;

create or replace function public.game25_player_snapshot(p_room text, p_touch boolean) returns jsonb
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
      'presence', case when v_person.withdrawn_at is null then 'active' else 'withdrawn' end))
    || case when v_room.is_test then jsonb_build_object('isTest', true) else '{}'::jsonb end;
end;
$$;

create or replace function public.game25_display_snapshot(p_tournament uuid) returns jsonb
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

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) || case when is_bot then jsonb_build_object('isBot', true) else '{}'::jsonb end order by created_at, id)
    filter (where withdrawn_at is null), '[]'::jsonb),
    count(*) filter (where not is_bot or withdrawn_at is null),
    count(*) filter (where withdrawn_at is null and game25_private.online(last_seen_at))
    into v_people, v_registered, v_online
  from game25_private.participants where tournament_id = p_tournament;

  return jsonb_build_object('id', v_room.id, 'roomCode', v_room.room_code,
    'registrationOpen', v_room.registration_open, 'status', v_room.status,
    'participants', v_people, 'registeredCount', v_registered, 'connectedCount', v_online)
    || case when v_room.is_test then jsonb_build_object('isTest', true) else '{}'::jsonb end;
end;
$$;

create or replace function game25_private.official_ranking(p_tournament uuid) returns jsonb
language sql stable set search_path = '' as $$
  with totals as (
    select p.id, p.name, coalesce(sum(s.units) filter (where g.phase = 'completed'), 0)::bigint as units
    from game25_private.participants p left join game25_private.score_ledger s on s.participant_id = p.id
    left join game25_private.game_instances g on g.id = s.game_id and g.tournament_id = p_tournament
    where p.tournament_id = p_tournament group by p.id
    having not p.is_bot or p.withdrawn_at is null or count(g.id) filter (where g.phase = 'completed') > 0
  ), ranked as (
    select *, rank() over (order by units desc) as place from totals
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'units', units, 'place', place)
    order by place, name, id), '[]'::jsonb) from ranked;
$$;

commit;
