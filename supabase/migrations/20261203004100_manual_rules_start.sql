begin;

-- Keep the 040 API for existing clients. New clients hold the normal locked
-- rules phase without a deadline. The worker only advances timed phases.
create function public.game25_presentation(p_tournament uuid,p_game uuid,p_version integer,p_action text,p_ms integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r game25_private.tournaments;
  g game25_private.game_instances;
  result jsonb;
  requested text;
  t timestamptz;
  reason constant text := 'Rozpoczęcie rozgrywki po omówieniu zasad';
begin
  if p_action='start_play' then
    if not coalesce(game25_private.is_admin(),false) then return jsonb_build_object('error','forbidden'); end if;
    select * into r from game25_private.tournaments where id=p_tournament and owner_id=auth.uid() for update;
    if not found then return jsonb_build_object('error','forbidden'); end if;
    if r.engine_version is distinct from p_version or r.current_game_id is distinct from p_game then
      return jsonb_build_object('error','state_changed');
    end if;
    select * into g from game25_private.game_instances where id=p_game and tournament_id=p_tournament;
    if not found or r.status<>'in_progress' or r.archived_at is not null or not g.automatic or not g.config_locked
      or g.phase<>'rules' or g.paused or g.timer_end is not null then
      return jsonb_build_object('error','invalid_phase');
    end if;
    if not game25_private.automation_ready() then return jsonb_build_object('error','automation_unavailable'); end if;
    -- The same transitions as an ordinary end of the rules phase (035).
    t := clock_timestamp();
    case g.module_code
      when 'dictator' then perform game25_private.dict_advance(p_game,t);
      when 'race' then perform game25_private.race_advance(p_game,t);
      when 'mutiny' then perform game25_private.mutiny_advance(p_game,t);
      else perform game25_private.advance_auto_phase(p_tournament,p_game,t,auth.uid(),reason);
    end case;
    if g.module_code in ('dictator','race','mutiny') then
      perform game25_private.auto_event(p_tournament,p_game,'skip_phase',auth.uid(),reason);
    end if;
    perform game25_private.bump(p_tournament);
    return jsonb_build_object('ok',true);
  end if;

  -- Existing RPCs validate actor, instance and revision and lock the tournament.
  if p_action='without_film' then
    result := public.game25_engine_change(p_tournament,p_game,p_version,gen_random_uuid(),'begin_game','{}'::jsonb);
  else
    result := public.game25_film(p_tournament,p_game,p_version,p_action,p_ms);
  end if;
  if result ? 'error' then return result; end if;

  if p_action='failed' then
    -- A verified display reported an unreadable clip. Use the already authorised start.
    select * into strict r from game25_private.tournaments where id=p_tournament;
    select * into strict g from game25_private.game_instances where id=p_game;
    select start_action into strict requested from game25_private.film_sessions
      where tournament_id=p_tournament and game_id=p_game and state='failed';
    result := game25_private.start_after_film(r,g,requested);
    if result ? 'error' then return result; end if;
    update game25_private.film_sessions set game_id=null,state=null where tournament_id=p_tournament;
  end if;

  -- Clear the introductory deadline before commit. No client or Cron can see it.
  if p_action in ('begin_game','begin_trial','without_film','failed','ended','skip') then
    update game25_private.game_instances set timer_end=null,timer_remaining_ms=0
      where id=p_game and tournament_id=p_tournament and automatic and config_locked and phase='rules';
  end if;
  return result;
end;
$$;
revoke all on function public.game25_presentation(uuid,uuid,integer,text,integer) from public, anon, authenticated, service_role;
grant execute on function public.game25_presentation(uuid,uuid,integer,text,integer) to authenticated;
commit;
