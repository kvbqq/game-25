begin;

create function game25_private.dict_can_target(p_game uuid, p_target uuid) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from game25_private.dictator_members m join game25_private.dictator_state s using (game_id)
    where m.game_id = p_game and m.participant_id = p_target and p_target <> s.leader
    and p_target is distinct from s.last_leader and p_target is distinct from s.last_deputy
    and not exists (select 1 from game25_private.dictator_abilities a where a.game_id = p_game
      and a.kind = 'politician' and a.target = p_target and a.revealed_at is not null))
$$;

create function game25_private.dict_apply(p_game uuid, p_actor uuid, p_turn int, p_phase text,
  p_action text, p_value text, p_at timestamptz) returns jsonb language plpgsql set search_path = '' as $$
declare
  g game25_private.game_instances;
  s game25_private.dictator_state;
  a game25_private.dictator_attempts;
  v_role text;
  v_target uuid;
  v_target_role text;
  v_index int;
  v_block bigint;
  v_at timestamptz;
  v_old text;
  v_visible boolean := false;
begin
  select * into strict g from game25_private.game_instances where id = p_game;
  select * into s from game25_private.dictator_state where game_id = p_game;
  select role into v_role from game25_private.dictator_members where game_id = p_game and participant_id = p_actor;
  if not found then return jsonb_build_object('error','not_eligible'); end if;
  if g.paused then return jsonb_build_object('error','game_paused'); end if;
  if p_turn is distinct from s.turn or p_phase is distinct from g.phase then return jsonb_build_object('error','invalid_phase'); end if;
  if p_value ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    v_target := p_value::uuid;
    select role into v_target_role from game25_private.dictator_members where game_id = p_game and participant_id = v_target;
  end if;

  if p_action = 'ability' then
    if g.phase not in ('negotiation','dict_nominate','dict_vote','dict_result','dict_discard','dict_enact') then
      return jsonb_build_object('error','invalid_phase');
    end if;
    if v_role not in ('detective','doctor','politician','agent') or v_target_role is null or (v_target = p_actor and v_role <> 'doctor') then
      return jsonb_build_object('error','invalid_target');
    end if;
    if exists (select 1 from game25_private.dictator_abilities where game_id = p_game and kind = v_role
      and (v_role <> 'doctor' and target = v_target or actor = p_actor and
        (v_role = 'politician' or v_role in ('detective','doctor') and round = g.round_no))) then
      return jsonb_build_object('error','ability_used');
    end if;
    if v_role in ('politician','agent') then
      select id into v_block from game25_private.dictator_abilities
        where game_id = p_game and round = g.round_no and kind = 'doctor' and target = v_target;
      if v_role = 'politician' and v_block is null then
        v_at := p_at + (45 + floor(random()*46)) * interval '1 second';
      end if;
    end if;
    insert into game25_private.dictator_abilities (game_id,round,actor,target,kind,occurred_at,blocked_by,observation,points,reveal_due)
    values (p_game,g.round_no,p_actor,v_target,v_role,p_at,v_block,
      case when v_role = 'detective' then game25_private.dict_observe(v_target_role,g.config->>'detective') end,
      case when v_role = 'agent' then case when v_block is not null then 0
        when v_target_role in ('politician','fascist') then 2 else -2 end end,v_at);
    if v_at is not null and s.deputy = v_target and g.phase in ('negotiation','dict_nominate') then
      v_visible := game25_private.dict_convict(p_game,v_target,p_at,true);
    end if;
    return jsonb_build_object('ok',true,'public',v_visible);
  end if;

  if p_action in ('plan','nominate') then
    if p_actor <> s.leader or (p_action = 'plan' and g.phase <> 'negotiation')
      or (p_action = 'nominate' and g.phase <> 'dict_nominate') then return jsonb_build_object('error','invalid_phase'); end if;
    if not game25_private.dict_can_target(p_game,v_target) then return jsonb_build_object('error','invalid_target'); end if;
    select choice into v_old from game25_private.dictator_choices where game_id = p_game and turn = p_turn
      and phase = 'dict_nominate' and participant_id = p_actor;
    if found then
      if v_old = p_value then return jsonb_build_object('ok',true); end if;
      return jsonb_build_object('error','already_voted');
    end if;
    if game25_private.dict_convict(p_game,v_target,p_at,true) then
      return jsonb_build_object('error','nomination_rejected','public',true);
    end if;
    if s.deputy is distinct from v_target then perform game25_private.dict_event(p_game,'nomination',v_target,p_at); end if;
    update game25_private.dictator_state set deputy = v_target where game_id = p_game;
    if p_action = 'nominate' then
      insert into game25_private.dictator_choices values (p_game,p_turn,p_phase,p_actor,p_value);
    end if;
    return jsonb_build_object('ok',true,'public',true);
  end if;

  if not exists (select 1 from game25_private.dict_eligible(p_game,p_phase) where participant_id = p_actor) then
    return jsonb_build_object('error','not_eligible');
  end if;
  if (p_action,p_phase) not in (('vote','dict_vote'),('discard','dict_discard'),('enact','dict_enact'),('identify','dict_final_vote')) then
    return jsonb_build_object('error','invalid_phase');
  end if;
  if (p_action = 'vote' and p_value not in ('yes','no')) or (p_action = 'identify' and v_target_role is null) then
    return jsonb_build_object('error','invalid_vote');
  end if;
  if p_action in ('discard','enact') then
    select * into strict a from game25_private.dictator_attempts where game_id = p_game and turn = p_turn;
    if p_value !~ '^[1-3]$' then return jsonb_build_object('error','invalid_vote'); end if;
    v_index := p_value::int;
    if a.cards[v_index] is null or (p_action = 'enact' and v_index = a.discarded) then return jsonb_build_object('error','invalid_vote'); end if;
  end if;
  select choice into v_old from game25_private.dictator_choices where game_id = p_game and turn = p_turn
    and phase = p_phase and participant_id = p_actor;
  if found then
    if v_old = p_value then return jsonb_build_object('ok',true); end if;
    return jsonb_build_object('error','already_voted');
  end if;
  insert into game25_private.dictator_choices values (p_game,p_turn,p_phase,p_actor,p_value);
  -- Only aggregate vote progress is public. Hand and ability choices can be refreshed privately.
  return jsonb_build_object('ok',true,'public',p_action in ('vote','identify'));
end;
$$;

create function public.game25_dictator_decide(p_tournament uuid,p_game uuid,p_turn int,p_phase text,
  p_request uuid,p_action text,p_value text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r game25_private.tournaments;
  v_actor uuid;
  v_fingerprint bytea;
  v_previous bytea;
  v_result jsonb;
begin
  if not game25_private.is_anonymous() then return jsonb_build_object('error','forbidden'); end if;
  if p_request is null or p_turn is null or p_phase is null or p_value is null or length(p_value) > 40 or p_action is null
    or p_action not in ('plan','nominate','vote','discard','enact','ability','identify') then
    return jsonb_build_object('error','invalid_request');
  end if;
  select * into r from game25_private.tournaments where id = p_tournament for update;
  if not found then return jsonb_build_object('error','forbidden'); end if;
  select participant_id into v_actor from game25_private.player_sessions where tournament_id = p_tournament
    and user_id = auth.uid() and revoked_at is null;
  if not found then return jsonb_build_object('error','forbidden'); end if;
  v_fingerprint := game25_private.code_hash(jsonb_build_array('dictator',p_game,p_turn,p_phase,p_action,p_value)::text);
  select fingerprint into v_previous from game25_private.requests where tournament_id = p_tournament
    and actor_id = auth.uid() and request_id = p_request;
  if found then
    if v_previous = v_fingerprint then return jsonb_build_object('ok',true); end if;
    return jsonb_build_object('error','invalid_request');
  end if;
  if r.current_game_id is distinct from p_game or r.status <> 'in_progress' or not exists
    (select 1 from game25_private.dictator_state s where s.game_id = p_game) then
    return jsonb_build_object('error','invalid_phase');
  end if;
  v_result := game25_private.dict_apply(p_game,v_actor,p_turn,p_phase,p_action,p_value,clock_timestamp());
  if (v_result->>'public')::boolean then perform game25_private.bump(p_tournament); end if;
  if v_result ? 'ok' then
    insert into game25_private.requests (tournament_id,actor_id,request_id,fingerprint)
      values (p_tournament,auth.uid(),p_request,v_fingerprint);
  end if;
  return v_result - 'public';
end;
$$;

create function game25_private.dict_finish_votes(p_game uuid) returns text language plpgsql set search_path = '' as $$
declare v_counts jsonb; v_winner text; v_turn int;
begin
  select turn into strict v_turn from game25_private.dictator_state where game_id = p_game;
  with tallies as (
    select c.choice as target,count(*) as votes from game25_private.dictator_choices c
    join game25_private.dictator_members m using (game_id,participant_id)
    where c.game_id = p_game and c.turn = v_turn and c.phase = 'dict_final_vote'
      and game25_private.dict_faction(m.role) = 'democrat' group by c.choice
  ), ranked as (
    select *,rank() over (order by votes desc) as place from tallies
  )
  select coalesce(jsonb_object_agg(target,votes),'{}'::jsonb),
    case when count(*) filter (where place = 1) = 1 and
      max(target) filter (where place = 1) = (select participant_id::text from game25_private.dictator_members
        where game_id = p_game and role = 'dictator') then 'democrat' else 'fascist' end
  into v_counts,v_winner from ranked;
  update game25_private.dictator_state set final_counts = v_counts, winner = v_winner where game_id = p_game;
  return v_winner;
end;
$$;

create function game25_private.dict_scores(p_game uuid) returns table (participant_id uuid,score bigint,place bigint,units bigint) language sql stable set search_path = '' as $$
  with scores as (
    select m.participant_id, case
      when m.role = 'agent' then coalesce((select sum(points) from game25_private.dictator_abilities
        where game_id = p_game and actor = m.participant_id and kind = 'agent'),0)
      when m.role = 'maverick' then greatest(0,7 - coalesce((select round from game25_private.dictator_abilities
        where game_id = p_game and target = m.participant_id and kind in ('politician','agent') and blocked_by is null order by id limit 1),7))
      when game25_private.dict_faction(m.role) = s.winner then case when s.winner = 'democrat' then 3 else 4 end
      else 0 end as score
    from game25_private.dictator_members m join game25_private.dictator_state s using (game_id) where m.game_id = p_game
  ), places as (
    select *,rank() over (order by score desc) as place,count(*) over (partition by score) as tied,count(*) over () as total from scores
  )
  select participant_id,score,place,game25_private.placement_units(total,place,place+tied-1) from places
$$;

create function game25_private.dict_post_scores(p_game uuid) returns void language sql set search_path = '' as $$
  insert into game25_private.score_ledger (game_id,participant_id,score,place,units)
  select p_game,participant_id,score,place,units from game25_private.dict_scores(p_game)
  on conflict (game_id,participant_id) do nothing
$$;

create function game25_private.dict_law(p_game uuid,p_type text,p_random boolean,p_at timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  g game25_private.game_instances;
  s game25_private.dictator_state;
begin
  select * into strict g from game25_private.game_instances where id = p_game;
  select * into strict s from game25_private.dictator_state where game_id = p_game;
  update game25_private.game_rounds set revealed_at = p_at,
    result = jsonb_build_object('law',p_type,'random',p_random,'turn',s.turn)
    where game_id = p_game and number = g.round_no and revealed_at is null;
  if not found then raise exception 'dictator round already resolved'; end if;
  update game25_private.dictator_state set failed = 0,
    last_leader = case when not p_random then leader end,last_deputy = case when not p_random then deputy end
    where game_id = p_game;
  if p_random then perform game25_private.dict_event(p_game,'random_law',null,p_at); end if;
  perform game25_private.dict_event(p_game,p_type || '_law',null,p_at);
  perform game25_private.dict_phase(p_game,'dict_law','lawSeconds',p_at);
end;
$$;

create function game25_private.dict_advance(p_game uuid,p_at timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  g game25_private.game_instances;
  s game25_private.dictator_state;
  a game25_private.dictator_attempts;
  v_yes int;
  v_no int;
  v_index int;
  v_dem int;
  v_fas int;
begin
  select * into strict g from game25_private.game_instances where id = p_game;
  select * into strict s from game25_private.dictator_state where game_id = p_game;
  select * into a from game25_private.dictator_attempts where game_id = p_game and turn = s.turn;
  case g.phase
    when 'rules' then perform game25_private.dict_phase(p_game,'dict_roles','roleSeconds',p_at);
    when 'dict_roles' then
      update game25_private.game_instances set round_no = 1 where id = p_game;
      insert into game25_private.game_rounds (game_id,number) values (p_game,1);
      perform game25_private.dict_new_leader(p_game,p_at);
    when 'negotiation' then perform game25_private.dict_phase(p_game,'dict_nominate','nominationSeconds',p_at);
    when 'dict_nominate' then
      if s.deputy is null or not game25_private.dict_ready(p_game,g.phase,s.turn) then return; end if;
      if game25_private.dict_convict(p_game,s.deputy,p_at,true) then return; end if;
      if not game25_private.dict_can_target(p_game,s.deputy) then raise exception 'dictator invalid nominee at transition'; end if;
      update game25_private.dictator_attempts set deputy = s.deputy where game_id = p_game and turn = s.turn;
      perform game25_private.dict_phase(p_game,'dict_vote','votingSeconds',p_at);
      perform game25_private.dict_event(p_game,'vote',null,p_at);
    when 'dict_vote' then
      select count(*) filter (where choice = 'yes'), count(*) filter (where choice = 'no') into v_yes,v_no
        from game25_private.dictator_choices where game_id = p_game and turn = s.turn and phase = g.phase;
      update game25_private.dictator_attempts set votes_for = v_yes,votes_against = v_no,
        approved = v_yes + v_no > 0 and v_yes >= v_no where game_id = p_game and turn = s.turn;
      if v_yes + v_no = 0 or v_yes < v_no then
        update game25_private.dictator_state set failed = failed + 1 where game_id = p_game;
        perform game25_private.dict_event(p_game,case when s.failed = 1 then 'rejected_twice' else 'rejected' end,null,p_at);
      else perform game25_private.dict_event(p_game,'approved',null,p_at); end if;
      perform game25_private.dict_phase(p_game,'dict_result','resultSeconds',p_at);
    when 'dict_result' then
      if a.approved then
        update game25_private.dictator_attempts set cards = s.deck[s.drawn+1:s.drawn+3]
          where game_id = p_game and turn = s.turn and cards is null;
        if not found then raise exception 'dictator cards already drawn'; end if;
        update game25_private.dictator_state set drawn = drawn + 3 where game_id = p_game;
        perform game25_private.dict_phase(p_game,'dict_discard','discardSeconds',p_at);
      elsif s.failed = 2 then
        update game25_private.dictator_state set drawn = drawn + 1 where game_id = p_game;
        perform game25_private.dict_law(p_game,s.deck[s.drawn+1],true,p_at);
      else perform game25_private.dict_new_leader(p_game,p_at); end if;
    when 'dict_discard' then
      select choice::int into strict v_index from game25_private.dictator_choices where game_id = p_game and turn = s.turn and phase = g.phase;
      update game25_private.dictator_attempts set discarded = v_index where game_id = p_game and turn = s.turn;
      perform game25_private.dict_phase(p_game,'dict_enact','enactSeconds',p_at);
    when 'dict_enact' then
      select choice::int into strict v_index from game25_private.dictator_choices where game_id = p_game and turn = s.turn and phase = g.phase;
      update game25_private.dictator_attempts set enacted = v_index where game_id = p_game and turn = s.turn;
      perform game25_private.dict_law(p_game,a.cards[v_index],false,p_at);
    when 'dict_law' then
      select count(*) filter (where result->>'law'='democrat'),count(*) filter (where result->>'law'='fascist')
        into v_dem,v_fas from game25_private.game_rounds where game_id = p_game and revealed_at is not null;
      if v_dem = 5 then
        update game25_private.dictator_state set winner = 'democrat' where game_id = p_game;
        perform game25_private.dict_phase(p_game,'dict_winner','winnerSeconds',p_at);
      elsif v_fas = 5 then
        perform game25_private.dict_phase(p_game,'dict_final_talk','finalTalkSeconds',p_at);
      else
        update game25_private.game_instances set round_no = round_no + 1 where id = p_game;
        insert into game25_private.game_rounds (game_id,number) values (p_game,g.round_no+1);
        perform game25_private.dict_new_leader(p_game,p_at);
      end if;
    when 'dict_final_talk' then
      perform game25_private.dict_phase(p_game,'dict_final_vote','finalVoteSeconds',p_at);
      perform game25_private.dict_event(p_game,'last_chance',null,p_at);
    when 'dict_final_vote' then
      perform game25_private.dict_finish_votes(p_game);
      perform game25_private.dict_phase(p_game,'dict_winner','winnerSeconds',p_at);
    when 'dict_winner' then perform game25_private.dict_phase(p_game,'dict_identity','identitySeconds',p_at);
    when 'dict_identity' then perform game25_private.dict_phase(p_game,'dict_reveal_roles','revealRolesSeconds',p_at);
    when 'dict_reveal_roles' then perform game25_private.dict_phase(p_game,'dict_history','historySeconds',p_at);
    when 'dict_history' then
      if s.review < g.round_no then
        update game25_private.dictator_state set review = review + 1 where game_id = p_game;
        perform game25_private.dict_phase(p_game,'dict_history','historySeconds',p_at);
      else perform game25_private.dict_phase(p_game,'dict_abilities','abilitiesSeconds',p_at); end if;
    when 'dict_abilities' then perform game25_private.dict_phase(p_game,'dict_scoring','scoringSeconds',p_at);
    when 'dict_scoring' then
      perform game25_private.dict_post_scores(p_game);
      perform game25_private.dict_phase(p_game,'completed','standingsSeconds',p_at);
    when 'completed' then
      update game25_private.game_instances set timer_end = null,timer_remaining_ms = 0,paused = false where id = p_game;
      update game25_private.tournaments set current_game_id = null,show_ranking = true where id = g.tournament_id;
    else raise exception 'dictator unknown phase';
  end case;
end;
$$;

revoke all on function game25_private.dict_can_target(uuid,uuid),game25_private.dict_apply(uuid,uuid,int,text,text,text,timestamptz),
  game25_private.dict_finish_votes(uuid),game25_private.dict_scores(uuid),game25_private.dict_post_scores(uuid),game25_private.dict_law(uuid,text,boolean,timestamptz),
  game25_private.dict_advance(uuid,timestamptz),public.game25_dictator_decide(uuid,uuid,int,text,uuid,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.game25_dictator_decide(uuid,uuid,int,text,uuid,text,text) to authenticated;

commit;
