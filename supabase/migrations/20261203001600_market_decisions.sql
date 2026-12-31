begin;

create function game25_private.market_decide(p_tournament uuid, p_game uuid, p_round uuid,
  p_participant uuid, p_action text, p_options jsonb, p_bot boolean) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_game game25_private.game_instances;
  v_round uuid;
  v_held game25_private.market_holdings;
  v_ability game25_private.market_abilities;
  v_prices jsonb;
  v_first integer;
  v_second integer;
  v_fruit text;
  v_from text;
  v_recipient uuid;
  v_previous uuid;
  v_trial boolean;
begin
  select * into v_room from game25_private.tournaments where id = p_tournament for update;
  if not found or v_room.archived_at is not null or (p_bot and not v_room.is_test) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  select * into v_game from game25_private.game_instances where id = p_game and tournament_id = p_tournament and module_code = 'market';
  if not found or v_room.status <> 'in_progress' or v_room.current_game_id is distinct from p_game then
    return jsonb_build_object('error', 'invalid_phase');
  end if;
  select h.* into v_held from game25_private.market_holdings h join game25_private.participants p on p.id = h.participant_id
    where h.game_id = p_game and h.participant_id = p_participant and p.withdrawn_at is null and p.is_bot = p_bot;
  if not found then return jsonb_build_object('error', 'not_eligible'); end if;
  if v_game.paused then return jsonb_build_object('error', 'game_paused'); end if;
  if p_options is null or jsonb_typeof(p_options) <> 'object' or octet_length(p_options::text) > 1024 then
    return jsonb_build_object('error', 'invalid_request');
  end if;

  if p_action = 'reward' then
    if v_game.phase <> 'reward' or p_round is not null then return jsonb_build_object('error', 'invalid_phase'); end if;
    if not exists (select 1 from game25_private.market_positions(p_game) where participant_id = p_participant and place = 1) then
      return jsonb_build_object('error', 'not_eligible');
    end if;
    if not (p_options ? 'recipient') then return jsonb_build_object('error', 'invalid_reward'); end if;
    v_fruit := p_options->>'recipient';
    if v_fruit is not null then
      if v_fruit !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return jsonb_build_object('error', 'invalid_reward'); end if;
      v_recipient := v_fruit::uuid;
      if not exists (select 1 from game25_private.market_positions(p_game) where participant_id = v_recipient and place > 1) then
        return jsonb_build_object('error', 'invalid_reward');
      end if;
    end if;
    select recipient_id into v_previous from game25_private.market_awards where game_id = p_game and participant_id = p_participant;
    if found then
      if v_previous is not distinct from v_recipient then return jsonb_build_object('recorded', false); end if;
      return jsonb_build_object('error', 'already_voted');
    end if;
    insert into game25_private.market_awards values (p_game, p_participant, v_recipient);
    return jsonb_build_object('recorded', true);
  end if;

  select id into v_round from game25_private.game_rounds where game_id = p_game and number = v_game.round_no;
  if v_round is null or v_round is distinct from p_round then return jsonb_build_object('error', 'invalid_phase'); end if;
  v_trial := v_game.round_no = 0;
  select * into v_ability from game25_private.market_abilities
    where game_id = p_game and participant_id = p_participant and trial = v_trial;

  if p_action = 'change' then
    if v_game.phase <> 'negotiation' or v_game.timer_end is null or clock_timestamp() >= v_game.timer_end then
      return jsonb_build_object('error', 'invalid_phase');
    end if;
    v_from := p_options->>'from';
    v_fruit := p_options->>'to';
    if v_ability.id is not null then
      if v_ability.kind = 'change' and v_ability.round_id = p_round and v_ability.fruit = v_fruit
        and v_ability.from_fruit = v_from then return jsonb_build_object('recorded', false); end if;
      return jsonb_build_object('error', 'ability_used');
    end if;
    if v_from is null or v_from not in (v_held.fruit_a, v_held.fruit_b) or v_fruit is null or v_fruit in (v_held.fruit_a, v_held.fruit_b)
      or not exists (select 1 from game25_private.market_fruits where code = v_fruit) then
      return jsonb_build_object('error', 'invalid_change');
    end if;
    update game25_private.market_holdings set fruit_a = case when fruit_a = v_from then v_fruit else fruit_a end,
      fruit_b = case when fruit_b = v_from then v_fruit else fruit_b end where game_id = p_game and participant_id = p_participant;
    insert into game25_private.market_abilities (game_id, participant_id, round_id, trial, kind, fruit, from_fruit)
      values (p_game, p_participant, p_round, v_trial, 'change', v_fruit, v_from);
    return jsonb_build_object('recorded', true);
  end if;

  if p_action is distinct from 'prices' or v_game.phase <> 'voting' then return jsonb_build_object('error', 'invalid_phase'); end if;
  v_prices := p_options->'prices';
  if v_prices is null or jsonb_typeof(v_prices) <> 'object'
    or (select count(*) from jsonb_object_keys(v_prices)) <> 2
    or jsonb_typeof(v_prices->v_held.fruit_a) is distinct from 'number'
    or jsonb_typeof(v_prices->v_held.fruit_b) is distinct from 'number' then
    return jsonb_build_object('error', 'invalid_prices');
  end if;
  v_first := game25_private.option_integer(v_prices, v_held.fruit_a, 0, 50);
  v_second := game25_private.option_integer(v_prices, v_held.fruit_b, 0, 50);
  if v_first is null or v_second is null then return jsonb_build_object('error', 'invalid_prices'); end if;
  v_fruit := p_options->>'secret';
  if v_fruit is not null and not exists (select 1 from game25_private.market_fruits where code = v_fruit) then
    return jsonb_build_object('error', 'invalid_secret');
  end if;
  if exists (select 1 from game25_private.game_decisions where game_id = p_game and round_id = p_round and participant_id = p_participant) then
    if v_prices = (select jsonb_object_agg(fruit, price) from game25_private.market_offers
      where round_id = p_round and participant_id = p_participant)
      and v_fruit is not distinct from (case when v_ability.kind = 'secret' and v_ability.round_id = p_round then v_ability.fruit end) then
      return jsonb_build_object('recorded', false);
    end if;
    return jsonb_build_object('error', 'already_voted');
  end if;
  if v_fruit is not null then
    if v_ability.id is not null then return jsonb_build_object('error', 'ability_used'); end if;
    insert into game25_private.market_abilities (game_id, participant_id, round_id, trial, kind, fruit)
      values (p_game, p_participant, p_round, v_trial, 'secret', v_fruit);
  end if;
  insert into game25_private.game_decisions values (p_game, p_round, p_participant);
  insert into game25_private.market_offers values
    (p_round, p_participant, v_held.fruit_a, v_first), (p_round, p_participant, v_held.fruit_b, v_second);
  return jsonb_build_object('recorded', true);
end;
$$;

create function public.game25_market_decide(p_tournament uuid, p_game uuid, p_round uuid, p_action text, p_options jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_participant uuid; v_result jsonb;
begin
  if not game25_private.is_anonymous() then return jsonb_build_object('error', 'forbidden'); end if;
  perform 1 from game25_private.tournaments where id = p_tournament for update;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  select participant_id into v_participant from game25_private.player_sessions
    where tournament_id = p_tournament and user_id = auth.uid() and revoked_at is null;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  v_result := game25_private.market_decide(p_tournament, p_game, p_round, v_participant, p_action, p_options, false);
  if v_result ? 'error' then return v_result; end if;
  if (v_result->>'recorded')::boolean then perform game25_private.bump(p_tournament); end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Each module specifies who must decide and where the submitted decisions are stored.
create function game25_private.phase_decisions(p_game uuid)
returns table (participant_id uuid, submitted boolean)
language sql stable set search_path = '' as $$
  select m.participant_id, d.participant_id is not null
  from game25_private.game_instances g
  join game25_private.game_roster m on m.game_id = g.id
  left join game25_private.game_rounds r on r.game_id = g.id and r.number = g.round_no
  left join game25_private.game_decisions d on d.round_id = r.id and d.participant_id = m.participant_id
  where g.id = p_game and g.phase in ('voting', 'closed')
  union all
  select m.participant_id, a.participant_id is not null
  from game25_private.game_instances g cross join lateral game25_private.market_positions(g.id) m
  left join game25_private.market_awards a on a.game_id = g.id and a.participant_id = m.participant_id
  where g.id = p_game and g.module_code = 'market' and g.phase = 'reward' and m.place = 1;
$$;

create function game25_private.phase_ready(p_game uuid) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(bool_and(submitted), false) from game25_private.phase_decisions(p_game);
$$;

revoke all on function game25_private.market_decide(uuid, uuid, uuid, uuid, text, jsonb, boolean),
  game25_private.phase_decisions(uuid), game25_private.phase_ready(uuid),
  public.game25_market_decide(uuid, uuid, uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.game25_market_decide(uuid, uuid, uuid, text, jsonb) to authenticated;

commit;
