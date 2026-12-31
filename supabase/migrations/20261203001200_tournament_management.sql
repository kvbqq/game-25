begin;

create function game25_private.current_rooms(p_owner uuid) returns table (id uuid, is_test boolean)
language sql stable set search_path = '' as $$
  select distinct on (t.is_test) t.id, t.is_test from game25_private.tournaments t
  where t.owner_id = p_owner and t.archived_at is null
  order by t.is_test, (t.status = 'in_progress') desc, (t.status = 'lobby') desc, t.created_at desc, t.id;
$$;

create or replace function public.game25_admin_rooms() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_rooms jsonb;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'roomCode', t.room_code, 'status', t.status,
    'isTest', t.is_test, 'current', c.id is not null) order by t.created_at desc, t.id), '[]'::jsonb) into v_rooms
  from game25_private.tournaments t left join game25_private.current_rooms(auth.uid()) c on c.id = t.id
  where t.owner_id = auth.uid() and t.archived_at is null;
  return jsonb_build_object('rooms', v_rooms, 'testRoomsAvailable', true, 'cleanupAvailable', true);
end;
$$;

create or replace function public.game25_test_reset(p_tournament uuid, p_request uuid) returns jsonb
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
  -- Archive during presentation without cancelling the already settled competition.
  update game25_private.game_instances set timer_end = null, timer_remaining_ms = 0, paused = false
    where id = v_room.current_game_id and phase = 'completed' and automatic;
  update game25_private.tournaments set archived_at = clock_timestamp(), status = 'finished', registration_open = false,
    show_ranking = false, engine_version = engine_version + 1, version = version + 1 where id = p_tournament;
  perform game25_private.bump(p_tournament);
  return v_new;
end;
$$;

create function game25_private.cleanup_candidates(p_owner uuid) returns table (id uuid, summary jsonb, fingerprint text)
language sql stable set search_path = '' as $$
  with eligible as (
    select t.id, t.created_at, t.version, t.engine_version, jsonb_build_object('id', t.id, 'roomCode', t.room_code, 'status', t.status,
      'isTest', t.is_test, 'createdAt', t.created_at, 'archived', t.archived_at is not null,
      'participants', (select count(*) from game25_private.participants p where p.tournament_id = t.id),
      'games', (select count(*) from game25_private.game_instances g where g.tournament_id = t.id)) as data
    from game25_private.tournaments t
    where t.owner_id = p_owner and not exists (select 1 from game25_private.current_rooms(p_owner) c where c.id = t.id)
      and ((t.is_test and t.status in ('lobby', 'finished') and not game25_private.game_is_open(t.id))
        or (not t.is_test and t.status = 'lobby' and not t.registration_open
          and not exists (select 1 from game25_private.participants p where p.tournament_id = t.id)
          and not exists (select 1 from game25_private.game_instances g where g.tournament_id = t.id)
          and not exists (select 1 from game25_private.lobby_events e where e.tournament_id = t.id and e.action = 'start')))
  )
  select eligible.id, data, encode(game25_private.code_hash(jsonb_build_array(data, version, engine_version)::text), 'hex')
  from eligible order by created_at, id;
$$;

create function public.game25_cleanup_preview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_items jsonb;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  select coalesce(jsonb_agg(summary || jsonb_build_object('fingerprint', fingerprint)), '[]'::jsonb) into v_items
    from game25_private.cleanup_candidates(auth.uid());
  return jsonb_build_object('items', v_items);
end;
$$;

create function game25_private.erase_tournament(p_tournament uuid) returns void
language plpgsql set search_path = '' as $$
begin
  update game25_private.tournaments set current_game_id = null where id = p_tournament;
  update game25_private.tournaments set reset_from = null where reset_from = p_tournament and owner_id = auth.uid();
  delete from game25_private.bot_jobs b using game25_private.game_instances g where b.game_id = g.id and g.tournament_id = p_tournament;
  delete from game25_private.minority_votes b using game25_private.game_instances g where b.game_id = g.id and g.tournament_id = p_tournament;
  delete from game25_private.game_decisions b using game25_private.game_instances g where b.game_id = g.id and g.tournament_id = p_tournament;
  delete from game25_private.score_ledger b using game25_private.game_instances g where b.game_id = g.id and g.tournament_id = p_tournament;
  delete from game25_private.game_rounds r using game25_private.game_instances g where r.game_id = g.id and g.tournament_id = p_tournament;
  delete from game25_private.game_roster where tournament_id = p_tournament;
  delete from game25_private.engine_events where tournament_id = p_tournament;
  delete from game25_private.game_instances where tournament_id = p_tournament;
  delete from game25_private.player_sessions where tournament_id = p_tournament;
  delete from game25_private.display_sessions where tournament_id = p_tournament;
  delete from game25_private.lobby_events where tournament_id = p_tournament;
  delete from game25_private.requests where tournament_id = p_tournament;
  delete from game25_private.participants where tournament_id = p_tournament;
  delete from game25_private.attempts where scope in ('player-join:room:' || p_tournament, 'player-recover:room:' || p_tournament);
  delete from public.game25_updates where tournament_id = p_tournament;
  delete from game25_private.tournaments where id = p_tournament;
end;
$$;

create function public.game25_cleanup_apply(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_item jsonb;
  v_id uuid;
  v_ids uuid[] := '{}';
  v_count integer;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or octet_length(p_items::text) > 16000 then
    return jsonb_build_object('error', 'invalid_request');
  end if;
  if jsonb_array_length(p_items) not between 1 and 50 then return jsonb_build_object('error', 'invalid_request'); end if;

  -- Acquire locks in the same order for overlapping requests. Validate the whole preview before deleting anything.
  for v_item in select value from jsonb_array_elements(p_items) order by value->>'id' loop
    if not coalesce(v_item->>'id' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$', false)
      or not coalesce(v_item->>'fingerprint' ~ '^[0-9a-f]{64}$', false) then
      return jsonb_build_object('error', 'invalid_request');
    end if;
    v_id := (v_item->>'id')::uuid;
    if v_id = any(v_ids) then return jsonb_build_object('error', 'invalid_request'); end if;
    perform 1 from game25_private.tournaments where id = v_id and owner_id = auth.uid() for update;
    if not found then return jsonb_build_object('error', 'cleanup_changed'); end if;
    v_ids := array_append(v_ids, v_id);
  end loop;

  select count(*) into v_count from jsonb_array_elements(p_items) item
    join game25_private.cleanup_candidates(auth.uid()) c on c.id = (item->>'id')::uuid and c.fingerprint = item->>'fingerprint';
  if v_count <> cardinality(v_ids) then return jsonb_build_object('error', 'cleanup_changed'); end if;
  foreach v_id in array v_ids loop perform game25_private.erase_tournament(v_id); end loop;
  return jsonb_build_object('deleted', v_count);
end;
$$;

revoke all on function game25_private.current_rooms(uuid), game25_private.cleanup_candidates(uuid), game25_private.erase_tournament(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.game25_cleanup_preview(), public.game25_cleanup_apply(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.game25_cleanup_preview(), public.game25_cleanup_apply(jsonb) to authenticated;

commit;
