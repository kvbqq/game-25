begin;

create or replace function public.game25_player_snapshot(p_room text, p_touch boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_session game25_private.player_sessions;
  v_person game25_private.participants;
begin
  if not game25_private.is_anonymous() then return jsonb_build_object('error', 'forbidden'); end if;
  select * into v_room from game25_private.tournaments where room_code = upper(btrim(p_room));
  if not found then return jsonb_build_object('error', 'not_registered'); end if;

  select * into v_session from game25_private.player_sessions where tournament_id = v_room.id and user_id = auth.uid();
  if not found then return jsonb_build_object('error', 'not_registered'); end if;
  if v_session.revoked_at is not null then return jsonb_build_object('error', 'session_revoked'); end if;

  select * into v_person from game25_private.participants
    where id = v_session.participant_id and tournament_id = v_room.id;
  if not found then return jsonb_build_object('error', 'not_registered'); end if;
  if p_touch and (v_person.last_seen_at is null or v_person.last_seen_at < statement_timestamp() - interval '12 seconds') then
    -- Only the participant row needs a write lock. Concurrent tabs may have refreshed it already.
    update game25_private.participants set last_seen_at = clock_timestamp()
    where id = v_person.id and last_seen_at is not distinct from v_person.last_seen_at
      and exists (select 1 from game25_private.player_sessions
        where tournament_id = v_room.id and participant_id = v_person.id
          and user_id = auth.uid() and revoked_at is null);
    if found and not game25_private.online(v_person.last_seen_at) then
      perform game25_private.bump(v_room.id);
    end if;
  end if;

  return jsonb_build_object('id', v_room.id, 'roomCode', v_room.room_code,
    'registrationOpen', v_room.registration_open, 'status', v_room.status,
    'participant', jsonb_build_object('id', v_person.id, 'name', v_person.name,
      'presence', case when v_person.withdrawn_at is null then 'active' else 'withdrawn' end))
    || case when v_room.is_test then jsonb_build_object('isTest', true) else '{}'::jsonb end;
end;
$$;

commit;
