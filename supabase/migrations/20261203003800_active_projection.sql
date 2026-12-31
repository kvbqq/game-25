begin;

-- During play, keep the history index. Full prior games are available on demand via game25_game_history.
create or replace function public.game25_engine_snapshot(p_tournament uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_admin boolean;
  v_player uuid;
  v_last_completed uuid;
  v_completed_modules jsonb;
  v_history jsonb;
begin
  if not game25_private.can_watch(p_tournament) then return jsonb_build_object('error', 'forbidden'); end if;
  select * into v_room from game25_private.tournaments where id = p_tournament;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  v_admin := game25_private.is_admin() and v_room.owner_id = auth.uid();
  if game25_private.is_anonymous() then
    select participant_id into v_player from game25_private.player_sessions
    where tournament_id = p_tournament and user_id = auth.uid() and revoked_at is null;
  end if;
  select id into v_last_completed from game25_private.game_instances
    where tournament_id = p_tournament and phase = 'completed' and v_room.current_game_id is null
    order by created_at desc, id limit 1;
  select coalesce(jsonb_agg(module_code order by module_code), '[]'::jsonb) into v_completed_modules
    from game25_private.game_instances where tournament_id = p_tournament and phase = 'completed';
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'key',module_code,'number',played) order by created_at,id),'[]')
    into v_history from (
      select id,module_code,created_at,row_number() over (partition by module_code order by created_at,id) as played
      from game25_private.game_instances where tournament_id=p_tournament and phase='completed'
    ) games;
  return jsonb_build_object('history',v_history,'version', v_room.engine_version, 'serverNow', statement_timestamp(),
    'automationReady', case when v_admin then game25_private.automation_ready() end, 'showRanking', v_room.show_ranking,
    'ranking', game25_private.official_ranking(p_tournament), 'completedModules', v_completed_modules,
    'game', game25_private.engine_game(v_room.current_game_id, v_admin, v_player),
    'lastCompleted', case when v_last_completed is not null then game25_private.engine_game(v_last_completed, false, v_player) end,
    'finale', case when v_room.finale_started_at is not null then
      jsonb_build_object('startedAt',v_room.finale_started_at,'skippedAt',v_room.finale_skipped_at) end);
end;
$$;

commit;
