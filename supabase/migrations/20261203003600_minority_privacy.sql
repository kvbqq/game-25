begin;

-- Aggregate results only, including historical instances with either legacy reveal setting.
create or replace function game25_private.minority_game_projection(p_game uuid, p_admin boolean, p_player uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_game game25_private.game_instances;
  v_round game25_private.game_rounds;
  v_roster integer;
  v_cast integer;
  v_history jsonb;
  v_readiness jsonb;
  v_standings jsonb;
begin
  select * into v_game from game25_private.game_instances where id = p_game;
  if not found then return null; end if;
  select * into v_round from game25_private.game_rounds where game_id = p_game and number = v_game.round_no;
  select count(*) into v_roster from game25_private.game_roster where game_id = p_game;
  select count(*) into v_cast from game25_private.game_decisions where game_id = p_game and round_id = v_round.id;

  select coalesce(jsonb_agg(jsonb_build_object('number', r.number, 'result', r.result,
    'reason', r.close_reason, 'ballots', null) order by r.number), '[]'::jsonb) into v_history
  from game25_private.game_rounds r where r.game_id = p_game and r.revealed_at is not null;

  if p_admin and v_game.phase in ('voting', 'closed') then
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'submitted', b.participant_id is not null)
      order by p.name, p.id), '[]'::jsonb) into v_readiness
    from game25_private.game_roster m join game25_private.participants p on p.id = m.participant_id
    left join game25_private.game_decisions b on b.game_id = p_game and b.round_id = v_round.id and b.participant_id = p.id
    where m.game_id = p_game;
  end if;

  if v_game.phase = 'completed' then
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'score', s.score, 'place', s.place, 'units', s.units)
      order by s.place, p.name, p.id), '[]'::jsonb) into v_standings
    from game25_private.score_ledger s join game25_private.participants p on p.id = s.participant_id
    where s.game_id = p_game;
  end if;

  return jsonb_build_object('id', v_game.id, 'key', v_game.module_code, 'rulesVersion', v_game.rules_version,
    'automatic', v_game.automatic, 'config', v_game.config, 'configLocked', v_game.config_locked, 'phase', v_game.phase, 'paused', v_game.paused,
    'reason', v_game.reason, 'timerEnd', v_game.timer_end, 'timerRemainingMs', v_game.timer_remaining_ms,
    'round', case when v_round.id is not null then jsonb_build_object('id', v_round.id, 'number', v_round.number,
      'submitted', v_cast, 'eligible', v_roster) end,
    'trialPlayed', exists (select 1 from game25_private.game_rounds where game_id = p_game and number = 0),
    'canVote', exists (select 1 from game25_private.game_roster where game_id = p_game and participant_id = p_player),
    'yourVoted', exists (select 1 from game25_private.game_decisions where game_id = p_game and round_id = v_round.id and participant_id = p_player),
    'readiness', v_readiness, 'rounds', v_history, 'standings', v_standings);
end;
$$;

create or replace function public.game25_minority_vote(p_tournament uuid, p_game uuid, p_round uuid, p_color text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_participant uuid;
  v_result jsonb;
  v_combined boolean;
begin
  if not game25_private.is_anonymous() then return jsonb_build_object('error', 'forbidden'); end if;
  perform 1 from game25_private.tournaments where id = p_tournament for update;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  select participant_id into v_participant from game25_private.player_sessions
    where tournament_id = p_tournament and user_id = auth.uid() and revoked_at is null;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;

  select automatic and rules_version >= 2 into v_combined from game25_private.game_instances
    where id = p_game and tournament_id = p_tournament and module_code = 'minority';
  v_result := game25_private.record_minority_vote(p_tournament, p_game, p_round, v_participant, p_color, false);
  if v_result ? 'error' then
    -- A late retry confirms receipt only. Its response must not identify the stored color.
    if v_combined and v_result->>'error' = 'invalid_phase' and exists (
      select 1 from game25_private.game_decisions
        where game_id = p_game and round_id = p_round and participant_id = v_participant
    ) then return jsonb_build_object('ok', true); end if;
    return v_result;
  end if;
  if (v_result->>'recorded')::boolean then
    if v_combined and game25_private.phase_ready(p_game) then
      perform game25_private.advance_auto_phase(p_tournament, p_game, clock_timestamp(), null, null);
    end if;
    perform game25_private.bump(p_tournament);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

commit;
