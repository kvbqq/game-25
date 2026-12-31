begin;

alter table game25_private.automation_health add column last_success_at timestamptz;

create table game25_private.automation_errors (
  tournament_id uuid primary key references game25_private.tournaments(id) on delete cascade,
  occurred_at timestamptz not null,
  error_code text not null
);
alter table game25_private.automation_errors enable row level security;
revoke all on game25_private.automation_errors from public, anon, authenticated, service_role;

create or replace function game25_private.run_automation() returns integer
language plpgsql set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_game game25_private.game_instances;
  v_round uuid;
  v_now timestamptz;
  v_changed integer := 0;
  v_bots integer;
  v_ready boolean;
  v_failed boolean := false;
begin
  if not pg_try_advisory_xact_lock(252025, 1) then return 0; end if;

  for v_room in
    select t.* from game25_private.tournaments t join game25_private.game_instances g on g.id = t.current_game_id
    where t.status = 'in_progress' and t.archived_at is null and not g.paused and (
      (g.automatic and g.timer_end is not null and (g.timer_end <= clock_timestamp()
        or (g.phase = 'voting' and g.config->>'closeWhenReady' = 'true')))
      or (t.is_test and g.phase = 'voting' and exists (
        select 1 from game25_private.game_rounds r join game25_private.bot_jobs b on b.round_id = r.id and b.game_id = r.game_id
        where r.game_id = g.id and r.number = g.round_no and b.completed_at is null and b.suspended_at is null
          and b.due_at <= clock_timestamp() and (not g.automatic or b.due_at < g.timer_end)
      )))
    order by coalesce(g.timer_end, 'infinity'::timestamptz), t.id limit 50 for update of t skip locked
  loop
    begin
      select * into strict v_game from game25_private.game_instances where id = v_room.current_game_id;
      if v_game.paused then continue; end if;
      v_now := clock_timestamp();
      v_bots := 0;
      v_ready := false;

      if v_game.automatic and v_game.phase in ('negotiation', 'voting')
        and v_now >= v_game.timer_end + interval '30 seconds' then
        update game25_private.game_instances set paused = true, timer_end = null,
          timer_remaining_ms = 1000 * (v_game.config->>case v_game.phase
            when 'voting' then 'votingSeconds' else 'negotiationSeconds' end)::integer
          where id = v_game.id;
        perform game25_private.auto_event(v_room.id, v_game.id, 'automation_pause', null,
          'Po wznowieniu serwera administrator może ponownie uruchomić czas tej fazy.');
        perform game25_private.bump(v_room.id);
        v_changed := v_changed + 1;
        continue;
      end if;

      if v_game.phase = 'voting' then
        select id into v_round from game25_private.game_rounds where game_id = v_game.id and number = v_game.round_no;
        if v_room.is_test then v_bots := game25_private.process_bot_jobs(v_room.id, v_game.id, v_round, v_now); end if;
        if v_game.config->>'closeWhenReady' = 'true' then
          v_ready := (select count(*) from game25_private.game_decisions where game_id = v_game.id and round_id = v_round)
            = (select count(*) from game25_private.game_roster where game_id = v_game.id);
        end if;
      end if;

      if v_game.automatic and v_game.timer_end is not null and (v_game.timer_end <= v_now or v_ready) then
        perform game25_private.advance_auto_phase(v_room.id, v_game.id, v_now, null, null);
        perform game25_private.bump(v_room.id);
        v_changed := v_changed + 1;
      elsif v_bots > 0 then
        perform game25_private.bump(v_room.id);
      end if;
    exception when others then
      v_failed := true;
      insert into game25_private.automation_errors (tournament_id, occurred_at, error_code)
      values (v_room.id, clock_timestamp(), sqlstate)
      on conflict (tournament_id) do update set occurred_at = excluded.occurred_at, error_code = excluded.error_code;
      raise warning 'GAME25 automation failed for tournament % [%]', v_room.id, sqlstate;
    end;
  end loop;

  v_now := clock_timestamp();
  update game25_private.automation_health set last_tick_at = v_now,
    last_success_at = case when v_failed then last_success_at else v_now end
  where singleton and (last_tick_at is null or last_tick_at < v_now - interval '5 seconds'
    or (not v_failed and (last_success_at is null or last_success_at < v_now - interval '5 seconds')));
  return v_changed;
end;
$$;

create function public.game25_admin_diagnostics(p_tournament uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_game game25_private.game_instances;
  v_connected integer;
  v_disconnected integer;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  select * into v_room from game25_private.tournaments where id = p_tournament and owner_id = auth.uid();
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  select * into v_game from game25_private.game_instances where id = v_room.current_game_id;
  select count(*) filter (where game25_private.online(last_seen_at)), count(*) filter (where not game25_private.online(last_seen_at))
    into v_connected, v_disconnected
    from game25_private.participants where tournament_id = p_tournament and withdrawn_at is null and not is_bot;
  return jsonb_build_object(
    'serverNow', statement_timestamp(),
    'lastSuccessAt', (select last_success_at from game25_private.automation_health where singleton),
    'lastError', (select jsonb_build_object('at', occurred_at, 'code', error_code)
      from game25_private.automation_errors where tournament_id = p_tournament),
    'connected', v_connected, 'disconnected', v_disconnected,
    'phase', v_game.phase, 'paused', coalesce(v_game.paused, false), 'deadline', v_game.timer_end);
end;
$$;

create function public.game25_player_recovery_code(p_tournament uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_seed bytea;
  v_hash bytea;
  v_participant uuid;
  v_code text;
begin
  if not game25_private.is_anonymous() then return jsonb_build_object('error', 'forbidden'); end if;
  select t.recovery_seed, p.recovery_hash, p.id into v_seed, v_hash, v_participant
  from game25_private.player_sessions s
  join game25_private.tournaments t on t.id = s.tournament_id
  join game25_private.participants p on p.id = s.participant_id and p.tournament_id = t.id
  where t.id = p_tournament and s.user_id = v_actor and s.revoked_at is null and not p.is_bot;
  if not found then return jsonb_build_object('error', 'session_revoked'); end if;

  select issued.code into v_code
  from game25_private.requests r
  cross join (values ('player-join'), ('player-recover'), ('player-rotate')) a(action)
  cross join lateral (select game25_private.issued_recovery(v_hash, v_seed, v_actor, r.request_id, a.action) as code) issued
  where r.tournament_id = p_tournament and r.actor_id = v_actor and r.participant_id = v_participant and issued.code is not null
  limit 1;
  return jsonb_build_object('recoveryCode', v_code);
end;
$$;

revoke all on function public.game25_admin_diagnostics(uuid), public.game25_player_recovery_code(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.game25_admin_diagnostics(uuid), public.game25_player_recovery_code(uuid) to authenticated;

commit;
