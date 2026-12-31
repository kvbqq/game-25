begin;

create function game25_private.dict_config(p_config jsonb,p_test boolean,p_fast boolean) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_default jsonb;
  v_config jsonb;
  v_key text;
  v_seconds int;
begin
  select default_config into strict v_default from game25_private.game_modules where code = 'dictator';
  if p_fast then
    if not p_test then return jsonb_build_object('error','test_only'); end if;
    v_config := p_config;
    for v_key in select key from jsonb_each(v_default) where key like '%Seconds' loop
      v_config := v_config || jsonb_build_object(v_key,case when v_key in ('negotiationSeconds','finalTalkSeconds') then 7
        when v_key in ('nominationSeconds','votingSeconds','discardSeconds','enactSeconds','finalVoteSeconds') then 10 else 4 end);
    end loop;
    return v_config;
  end if;
  if (p_config ? 'forcedRole' or p_config ? 'dictScenario') and not p_test then return jsonb_build_object('error','test_only'); end if;
  if coalesce(p_config->>'detective','faction') not in ('faction','role') or coalesce(p_config->>'dictScenario','normal') not in ('normal','democrat','fascist','reject')
    or coalesce(p_config->>'forcedRole','') not in ('','democrat','detective','doctor','politician','fascist','dictator','agent','maverick') then
    return jsonb_build_object('error','invalid_config');
  end if;
  v_config := v_default || jsonb_build_object('detective',coalesce(p_config->>'detective','faction'));
  for v_key in select key from jsonb_each(v_default) where key like '%Seconds' loop
    if p_config ? v_key then
      v_seconds := game25_private.option_integer(p_config,v_key,1,3600);
      if v_seconds is null then return jsonb_build_object('error','invalid_config'); end if;
      v_config := v_config || jsonb_build_object(v_key,v_seconds);
    end if;
  end loop;
  if p_test and nullif(p_config->>'forcedRole','') is not null then
    v_config := v_config || jsonb_build_object('forcedRole',p_config->>'forcedRole');
  end if;
  if p_test and p_config ? 'dictScenario' then v_config := v_config || jsonb_build_object('dictScenario',p_config->>'dictScenario'); end if;
  return v_config;
end;
$$;

create function game25_private.dict_trust(p_game uuid,p_actor uuid,p_subject uuid) returns integer
language sql stable set search_path = '' as $$
  select coalesce((select sum(case when r.result->>'law'='democrat' then 2 else -1 end)::integer
    from game25_private.game_rounds r join game25_private.dictator_attempts a on a.game_id = r.game_id
      and a.turn = (r.result->>'turn')::int where r.game_id = p_game and r.result->>'random'='false'
      and p_subject in (a.leader,a.deputy)),0)
  + coalesce((select case when observation in ('democrat','detective','doctor') then 5 else -5 end
    from game25_private.dictator_abilities where game_id = p_game and actor = p_actor
      and kind = 'detective' and target = p_subject),0)
$$;

create function game25_private.dict_bots(p_game uuid,p_at timestamptz) returns boolean
language plpgsql set search_path = '' as $$
declare
  g game25_private.game_instances;
  s game25_private.dictator_state;
  a game25_private.dictator_attempts;
  m record;
  v_action text;
  v_value text;
  v_pref text;
  v_result jsonb;
  v_public boolean := false;
  v_seed int;
begin
  select g0.* into g from game25_private.game_instances g0 join game25_private.tournaments t on t.id = g0.tournament_id
    where g0.id = p_game and t.is_test and t.archived_at is null and t.current_game_id = p_game and not g0.paused;
  if not found or g.phase not in ('negotiation','dict_nominate','dict_vote','dict_discard','dict_enact','dict_final_vote') then return false; end if;
  select * into strict s from game25_private.dictator_state where game_id = p_game;
  select * into a from game25_private.dictator_attempts where game_id = p_game and turn = s.turn;
  for m in select m0.* from game25_private.dictator_members m0 join game25_private.participants p on p.id = m0.participant_id
    where m0.game_id = p_game and p.is_bot
    and s.phase_at + (1 + m0.seat % 5) * interval '1 second' <= p_at order by m0.seat
  loop
    v_seed := (m.seat*31 + s.turn*17 + g.round_no*7) % 100;
    v_pref := case when game25_private.dict_faction(m.role) = 'fascist' then 'fascist' else 'democrat' end;
    if g.config->>'dictScenario' in ('democrat','fascist') then v_pref := g.config->>'dictScenario'; end if;

    -- Heuristics use only public history, the bot's own knowledge and its own previous actions.
    if g.phase = 'negotiation' and (m.role in ('doctor','detective') or
      m.role in ('politician','agent') and (g.round_no > 1 or v_seed < 15)) then
      select x.participant_id::text into v_value from game25_private.dictator_members x
        where x.game_id = p_game and (m.role = 'doctor' or x.participant_id <> m.participant_id)
        and not exists (select 1 from game25_private.dictator_abilities z where z.game_id = p_game and z.actor = m.participant_id
          and (m.role = 'politician' or m.role in ('detective','doctor') and z.round = g.round_no
            or m.role = 'detective' and z.target = x.participant_id
            or m.role = 'agent' and (z.target = x.participant_id or z.round = g.round_no)))
        and (m.role <> 'agent' or game25_private.dict_trust(p_game,m.participant_id,x.participant_id) <= -2 or v_seed < 12)
        order by case when m.role = 'politician' and game25_private.dict_faction(x.role) = 'fascist' and v_seed >= 8 then 10 else 0 end,
          (case when m.role in ('detective','agent') then 1 else -1 end) *
            game25_private.dict_trust(p_game,m.participant_id,x.participant_id),
          (x.seat + v_seed) % 15 limit 1;
      if v_value is not null then
        v_result := game25_private.dict_apply(p_game,m.participant_id,s.turn,g.phase,'ability',v_value,p_at);
        v_public := v_public or coalesce((v_result->>'public')::boolean,false);
      end if;
      continue;
    end if;

    if not exists (select 1 from game25_private.dict_eligible(p_game,g.phase) e where e.participant_id = m.participant_id)
      or exists (select 1 from game25_private.dictator_choices c where c.game_id = p_game and c.turn = s.turn
        and c.phase = g.phase and c.participant_id = m.participant_id) then continue; end if;
    case g.phase
      when 'dict_nominate' then
        v_action := 'nominate';
        select x.participant_id::text into v_value from game25_private.dictator_members x where x.game_id = p_game
          and game25_private.dict_can_target(p_game,x.participant_id)
          order by (case when m.role in ('politician','fascist') and game25_private.dict_faction(x.role) = 'fascist' then 8 else 0 end
            + game25_private.dict_trust(p_game,m.participant_id,x.participant_id)) desc,(x.seat + v_seed) % 15 limit 1;
      when 'dict_vote' then
        v_action := 'vote';
        v_value := case when g.config->>'dictScenario' = 'reject' then 'no'
          when g.config->>'dictScenario' in ('democrat','fascist') then 'yes'
          when m.role = 'maverick' and v_seed < 38 then 'no'
          when s.failed = 1 or v_seed < 75 + game25_private.dict_trust(p_game,m.participant_id,s.deputy)*5 then 'yes' else 'no' end;
      when 'dict_discard' then
        v_action := 'discard';
        select i::text into v_value from generate_subscripts(a.cards,1) i order by (a.cards[i] = v_pref),(i+v_seed)%3 limit 1;
      when 'dict_enact' then
        v_action := 'enact';
        select i::text into v_value from generate_subscripts(a.cards,1) i where i <> a.discarded
          order by (a.cards[i] = v_pref) desc,(i+v_seed)%3 limit 1;
      when 'dict_final_vote' then
        v_action := 'identify';
        select x.participant_id::text into v_value from game25_private.dictator_members x where x.game_id = p_game
          and x.participant_id <> m.participant_id order by
          case when m.role in ('politician','fascist') and game25_private.dict_faction(x.role) = 'fascist' then 10 else 0 end,
          game25_private.dict_trust(p_game,m.participant_id,x.participant_id),(x.seat + v_seed)%15 limit 1;
      else continue;
    end case;
    if v_value is not null then
      v_result := game25_private.dict_apply(p_game,m.participant_id,s.turn,g.phase,v_action,v_value,p_at);
      v_public := v_public or coalesce((v_result->>'public')::boolean,false);
    end if;
  end loop;
  return v_public;
end;
$$;

create function game25_private.dict_tick(p_game uuid,p_at timestamptz) returns boolean language plpgsql set search_path = '' as $$
declare
  g game25_private.game_instances;
  s game25_private.dictator_state;
  v_target uuid;
  v_changed boolean := false;
  v_public boolean;
  v_decision boolean;
begin
  select * into strict g from game25_private.game_instances where id = p_game;
  if not g.config_locked or g.timer_end is null or g.paused or g.phase = 'cancelled' then return false; end if;
  select * into strict s from game25_private.dictator_state where game_id = p_game;
  for v_target in select target from game25_private.dictator_abilities where game_id = p_game
    and revealed_at is null and reveal_due is not null and (reveal_due <= p_at or s.winner is not null) order by reveal_due,id
  loop
    perform game25_private.dict_convict(p_game,v_target,p_at,false);
    v_changed := true;
  end loop;
  v_public := game25_private.dict_bots(p_game,p_at);
  -- Private bot decisions do not advance the public revision unless a public change occurs.
  select * into strict g from game25_private.game_instances where id = p_game;
  v_decision := g.phase in ('dict_nominate','dict_vote','dict_discard','dict_enact','dict_final_vote');
  if (v_decision and game25_private.dict_ready(p_game,g.phase,s.turn)) or (not v_decision and g.timer_end <= p_at) then
    perform game25_private.dict_advance(p_game,p_at);
    perform game25_private.auto_event(g.tournament_id,p_game,'auto_advance',null,null);
    v_changed := true;
  end if;
  if v_changed or v_public then perform game25_private.bump(g.tournament_id); end if;
  return v_changed or v_public;
end;
$$;

revoke all on function game25_private.dict_config(jsonb,boolean,boolean),game25_private.dict_trust(uuid,uuid,uuid),
  game25_private.dict_bots(uuid,timestamptz),game25_private.dict_tick(uuid,timestamptz) from public,anon,authenticated,service_role;

commit;
