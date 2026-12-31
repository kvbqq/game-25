begin;

create function game25_private.readiness_projection(p_game uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'submitted', d.submitted)
    order by p.name, p.id), '[]'::jsonb)
  from game25_private.phase_decisions(p_game) d join game25_private.participants p on p.id = d.participant_id;
$$;

create function game25_private.market_game(p_game uuid, p_player uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_game game25_private.game_instances;
  v_round uuid;
  v_full boolean;
  v_roster jsonb;
  v_history jsonb;
  v_changes jsonb;
  v_positions jsonb;
  v_own jsonb;
  v_award uuid;
  v_submitted integer;
  v_eligible integer;
  v_ready jsonb;
begin
  select * into strict v_game from game25_private.game_instances where id = p_game and module_code = 'market';
  v_full := v_game.phase in ('market_summary', 'reward', 'completed');
  select id into v_round from game25_private.game_rounds where game_id = p_game and number = v_game.round_no;
  select count(*) filter (where submitted), count(*) into v_submitted, v_eligible from game25_private.phase_decisions(p_game);
  if v_game.phase in ('voting', 'reward') then v_ready := game25_private.readiness_projection(p_game); end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', h.participant_id, 'name', p.name, 'fruits', jsonb_build_array(h.fruit_a, h.fruit_b))
    order by p.name, p.id), '[]'::jsonb) into v_roster
  from game25_private.market_holdings h join game25_private.participants p on p.id = h.participant_id where h.game_id = p_game;

  select coalesce(jsonb_agg(jsonb_build_object('number', r.number, 'markets',
    game25_private.market_public_result(r.result, v_full), 'reason', r.close_reason) order by r.number), '[]'::jsonb)
    into v_history from game25_private.game_rounds r where r.game_id = p_game and r.revealed_at is not null;

  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'participant', a.participant_id, 'name', p.name,
    'round', r.number, 'from', a.from_fruit, 'to', a.fruit, 'at', a.occurred_at) order by a.id), '[]'::jsonb) into v_changes
  from game25_private.market_abilities a join game25_private.participants p on p.id = a.participant_id
  join game25_private.game_rounds r on r.id = a.round_id
  where a.game_id = p_game and a.kind = 'change';

  if v_full then
    if v_game.phase = 'completed' then v_award := game25_private.market_recipient(p_game); end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', m.participant_id, 'name', p.name, 'score', m.score,
      'place', m.place, 'standardUnits', m.units, 'units', s.units) order by m.place, p.name, p.id), '[]'::jsonb)
      into v_positions from game25_private.market_positions(p_game) m
    join game25_private.participants p on p.id = m.participant_id
    left join game25_private.score_ledger s on s.game_id = p_game and s.participant_id = m.participant_id;
  end if;

  select jsonb_build_object(
    'fruits', jsonb_build_array(h.fruit_a, h.fruit_b),
    'ability', a.kind,
    'canChange', a.kind is null and v_game.phase = 'negotiation' and not v_game.paused and v_game.timer_end > statement_timestamp(),
    'prices', (select jsonb_object_agg(o.fruit, o.price) from game25_private.market_offers o
      where o.round_id = v_round and o.participant_id = p_player),
    'secret', case when a.kind = 'secret' and a.round_id = v_round then a.fruit end,
    'canAward', v_game.phase = 'reward' and exists (select 1 from game25_private.phase_decisions(p_game)
      where participant_id = p_player and not submitted)
  ) into v_own
  from game25_private.market_holdings h left join game25_private.market_abilities a
    on a.game_id = h.game_id and a.participant_id = h.participant_id and a.trial = coalesce(v_game.round_no = 0, false)
  where h.game_id = p_game and h.participant_id = p_player;

  return jsonb_build_object('id', v_game.id, 'key', v_game.module_code, 'rulesVersion', v_game.rules_version,
    'automatic', v_game.automatic, 'config', v_game.config, 'configLocked', v_game.config_locked,
    'phase', v_game.phase, 'paused', v_game.paused, 'reason', v_game.reason, 'timerEnd', v_game.timer_end,
    'timerRemainingMs', v_game.timer_remaining_ms, 'round',
    case when v_round is not null then jsonb_build_object('id', v_round, 'number', v_game.round_no, 'submitted', v_submitted, 'eligible', v_eligible) end,
    'trialPlayed', exists (select 1 from game25_private.game_rounds where game_id = p_game and number = 0),
    'canVote', exists (select 1 from game25_private.phase_decisions(p_game) where participant_id = p_player),
    'yourVoted', exists (select 1 from game25_private.phase_decisions(p_game) where participant_id = p_player and submitted),
    'readiness', v_ready, 'rounds', '[]'::jsonb, 'standings', null,
    'market', jsonb_build_object('roster', v_roster, 'rounds', v_history, 'changes', v_changes, 'positions', v_positions,
      'own', v_own, 'rewardRecipient', v_award));
end;
$$;

alter function game25_private.engine_game(uuid, boolean, uuid) rename to minority_game_projection;

create function game25_private.engine_game(p_game uuid, p_admin boolean, p_player uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare v_result jsonb;
begin
  if exists (select 1 from game25_private.game_instances where id = p_game and module_code = 'market') then
    return game25_private.market_game(p_game, p_player);
  end if;
  v_result := game25_private.minority_game_projection(p_game, p_admin, p_player);
  if v_result->>'phase' in ('voting', 'closed') then
    return v_result || jsonb_build_object('readiness', game25_private.readiness_projection(p_game));
  end if;
  return v_result;
end;
$$;

revoke all on function game25_private.readiness_projection(uuid), game25_private.market_game(uuid, uuid),
  game25_private.engine_game(uuid, boolean, uuid) from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';

commit;
