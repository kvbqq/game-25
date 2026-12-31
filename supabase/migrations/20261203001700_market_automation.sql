begin;

create function game25_private.market_bot_price(p_fruit text, p_style integer, p_seed integer, p_previous jsonb)
returns integer language sql immutable set search_path = '' as $$
  select case p_style
    when 0 then 48 + p_seed % 3
    when 1 then 5 + p_seed % 20
    when 2 then greatest(0, coalesce((select (m->>'lowest')::integer from jsonb_array_elements(p_previous) m
      where m->>'fruit' = p_fruit), 44) - 1)
    when 3 then least(50, coalesce((select (m->>'lowest')::integer from jsonb_array_elements(p_previous) m
      where m->>'fruit' = p_fruit), 35) + 2)
    when 4 then p_seed % 51
    else case when p_seed % 4 = 0 then 0 else 31 + p_seed % 20 end
  end;
$$;

create function game25_private.market_bots(p_tournament uuid, p_game uuid, p_at timestamptz)
returns integer language plpgsql set search_path = '' as $$
declare
  v_game game25_private.game_instances;
  v_round uuid;
  v_turn timestamptz;
  v_bot record;
  v_prior jsonb;
  v_options jsonb;
  v_action text;
  v_result jsonb;
  v_target text;
  v_updates integer := 0;
begin
  select g.* into v_game from game25_private.game_instances g join game25_private.tournaments t on t.id = g.tournament_id
  where g.id = p_game and g.module_code = 'market' and t.id = p_tournament and t.current_game_id = p_game
    and t.is_test and not g.paused and t.archived_at is null;
  if not found or v_game.phase not in ('negotiation', 'voting', 'reward') then return 0; end if;
  select id into v_round from game25_private.game_rounds where game_id = p_game and number = v_game.round_no;
  select max(created_at) into v_turn from game25_private.engine_events where game_id = p_game and phase = v_game.phase
    and round_no is not distinct from v_game.round_no and action in ('auto_advance', 'skip_phase', 'finish_game');
  if v_turn is null then return 0; end if;
  select game25_private.market_public_result(result, false) into v_prior
    from game25_private.game_rounds where game_id = p_game and number > 0 and number < v_game.round_no
      and revealed_at is not null order by number desc limit 1;

  for v_bot in
    select h.*, ((abs(hashtext(p.name)::bigint) % 6000)::int) seed,
      not exists (select 1 from game25_private.market_abilities a where a.game_id = p_game
        and a.participant_id = p.id and a.trial = (v_game.round_no = 0)) as available
    from game25_private.market_holdings h join game25_private.participants p on p.id = h.participant_id
    where h.game_id = p_game and p.is_bot
    order by p.name, p.id
  loop
    if p_at < v_turn + (1 + v_bot.seed % 5) * interval '1 second' then continue; end if;
    v_options := null;
    case v_game.phase
      when 'negotiation' then
        if v_game.config->>'botMode' is distinct from 'high' and v_bot.available
          and p_at < v_game.timer_end and (v_bot.seed + v_game.round_no) % 11 = 0 then
          select code into v_target from game25_private.market_fruits where code not in (v_bot.fruit_a, v_bot.fruit_b)
            order by code offset v_bot.seed % 4 limit 1;
          v_action := 'change';
          v_options := jsonb_build_object('from', v_bot.fruit_a, 'to', v_target);
        end if;
      when 'voting' then
        if not exists (select 1 from game25_private.game_decisions where round_id = v_round and participant_id = v_bot.participant_id) then
          v_target := null;
          if v_game.config->>'botMode' is distinct from 'high' and v_bot.available and (v_bot.seed + v_game.round_no) % 13 = 0 then
            select code into v_target from game25_private.market_fruits order by code offset v_bot.seed % 6 limit 1;
          end if;
          v_action := 'prices';
          v_options := jsonb_build_object('prices', jsonb_build_object(
            v_bot.fruit_a, case when v_game.config->>'botMode' = 'high' then 50
              else game25_private.market_bot_price(v_bot.fruit_a, v_bot.seed % 6, v_bot.seed + v_game.round_no * 23, v_prior) end,
            v_bot.fruit_b, case when v_game.config->>'botMode' = 'high' then 50
              else game25_private.market_bot_price(v_bot.fruit_b, v_bot.seed % 6, v_bot.seed + v_game.round_no * 13 + 19, v_prior) end),
            'secret', v_target);
        end if;
      when 'reward' then
        if exists (select 1 from game25_private.phase_decisions(p_game) where participant_id = v_bot.participant_id and not submitted) then
          v_target := null;
          if v_bot.seed % 3 <> 0 then
            select m.participant_id::text into v_target from game25_private.market_positions(p_game) m
              join game25_private.participants p on p.id = m.participant_id
              where m.place > 1 order by m.place desc, p.name, p.id limit 1;
          end if;
          v_action := 'reward';
          v_options := jsonb_build_object('recipient', v_target);
        end if;
    end case;
    if v_options is not null then
      v_result := game25_private.market_decide(p_tournament, p_game, case when v_action <> 'reward' then v_round end,
        v_bot.participant_id, v_action, v_options, true);
      if v_result->>'error' = 'invalid_phase' and v_action = 'change' then continue; end if;
      if v_result ? 'error' then raise exception using message = 'bot_job_failed'; end if;
      if (v_result->>'recorded')::boolean then v_updates := v_updates + 1; end if;
    end if;
  end loop;
  return v_updates;
end;
$$;

create or replace function game25_private.advance_auto_phase(p_tournament uuid, p_game uuid, p_at timestamptz,
  p_actor uuid, p_reason text) returns void language plpgsql set search_path = '' as $$
declare
  v_game game25_private.game_instances;
  v_round uuid;
  v_result jsonb;
begin
  select * into strict v_game from game25_private.game_instances where id = p_game and tournament_id = p_tournament;
  case v_game.phase
    when 'rules' then
      perform game25_private.auto_round(p_game, case when v_game.auto_trial then 0 else 1 end, p_at);
    when 'negotiation' then
      if v_game.module_code = 'market' then
        select id into strict v_round from game25_private.game_rounds where game_id = p_game and number = v_game.round_no;
        perform game25_private.market_freeze(p_game, v_round);
      end if;
      perform game25_private.set_auto_phase(p_game, 'voting', (v_game.config->>'votingSeconds')::integer, p_at);
    when 'voting' then
      if p_actor is null and not game25_private.phase_ready(p_game) then raise exception using message = 'missing_votes'; end if;
      select id into strict v_round from game25_private.game_rounds where game_id = p_game and number = v_game.round_no;
      case v_game.module_code
        when 'minority' then v_result := game25_private.minority_round_result(v_round);
        when 'market' then v_result := game25_private.market_result(v_round);
        else raise exception using message = 'module_unavailable';
      end case;
      update game25_private.game_rounds set result = v_result, revealed_at = p_at, close_reason = p_reason where id = v_round;
      perform game25_private.set_auto_phase(p_game, 'revealed', (v_game.config->>'resultSeconds')::integer, p_at);
    when 'revealed' then
      if v_game.round_no < (v_game.config->>'rounds')::integer then
        if v_game.module_code = 'market' and v_game.round_no = 0 then
          update game25_private.market_holdings set fruit_a = original_a, fruit_b = original_b where game_id = p_game;
        end if;
        perform game25_private.auto_round(p_game, v_game.round_no + 1, p_at);
      elsif v_game.module_code = 'market' then
        perform game25_private.set_auto_phase(p_game, 'market_summary', (v_game.config->>'summarySeconds')::integer, p_at);
      else
        perform game25_private.auto_finish(p_game, v_game.round_no, p_at, null);
      end if;
    when 'market_summary' then
      if exists (select 1 from game25_private.market_positions(p_game) where place > 1) then
        perform game25_private.set_auto_phase(p_game, 'reward', (v_game.config->>'rewardSeconds')::integer, p_at);
      else
        perform game25_private.market_post_scores(p_game);
        perform game25_private.set_auto_phase(p_game, 'completed', (v_game.config->>'standingsSeconds')::integer, p_at);
      end if;
    when 'reward' then
      if not game25_private.phase_ready(p_game) then raise exception using message = 'missing_votes'; end if;
      perform game25_private.market_post_scores(p_game);
      perform game25_private.set_auto_phase(p_game, 'completed', (v_game.config->>'standingsSeconds')::integer, p_at);
    when 'completed' then
      update game25_private.game_instances set timer_end = null, timer_remaining_ms = 0, paused = false where id = p_game;
      update game25_private.tournaments set current_game_id = null, show_ranking = true where id = p_tournament;
    else raise exception using message = 'invalid_phase';
  end case;
  perform game25_private.auto_event(p_tournament, p_game, case when p_actor is null then 'auto_advance' else 'skip_phase' end, p_actor, p_reason);
end;
$$;

revoke all on function game25_private.market_bots(uuid, uuid, timestamptz),
  game25_private.market_bot_price(text, integer, integer, jsonb) from public, anon, authenticated, service_role;

commit;
