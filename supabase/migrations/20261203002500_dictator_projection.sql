begin;

create function game25_private.dict_projection(p_game uuid,p_admin boolean,p_player uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  g game25_private.game_instances;
  s game25_private.dictator_state;
  a game25_private.dictator_attempts;
  m game25_private.dictator_members;
  v_config jsonb;
  v_roster jsonb := '[]';
  v_laws jsonb := '[]';
  v_events jsonb := '[]';
  v_readiness jsonb;
  v_round uuid;
  v_total int := 0;
  v_submitted int := 0;
  v_own jsonb;
  v_all_roles jsonb;
  v_identity uuid;
  v_history jsonb;
  v_abilities jsonb;
  v_scores jsonb;
  v_controls boolean := false;
  v_choice text;
  v_candidates jsonb;
  v_hand jsonb;
  v_known jsonb;
  v_actions jsonb;
  v_live_ability boolean;
begin
  select * into strict g from game25_private.game_instances where id = p_game;
  v_config := case when p_admin and not g.config_locked then g.config else g.config - 'forcedRole' - 'dictScenario' end;
  select * into s from game25_private.dictator_state where game_id = p_game;
  select * into a from game25_private.dictator_attempts where game_id = p_game and turn = s.turn;
  select id into v_round from game25_private.game_rounds where game_id = p_game and number = g.round_no;
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'seat',d.seat,'convicted',exists (
    select 1 from game25_private.dictator_abilities z where z.game_id = p_game and z.target = p.id and z.kind = 'politician'
      and z.revealed_at is not null)) order by d.seat),'[]') into v_roster
    from game25_private.dictator_members d join game25_private.participants p on p.id = d.participant_id where d.game_id = p_game;
  select coalesce(jsonb_agg(r.result || jsonb_build_object('number',r.number) order by r.number),'[]') into v_laws
    from game25_private.game_rounds r where r.game_id = p_game and r.revealed_at is not null;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,'target',target,'at',at) order by id),'[]') into v_events
    from (select * from game25_private.dictator_events where game_id = p_game order by id desc limit 24) e;
  if g.phase in ('dict_vote','dict_final_vote') then
    select count(*),count(c.participant_id),
      case when p_admin then jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'submitted',c.participant_id is not null) order by p.name) end
      into v_total,v_submitted,v_readiness
    from game25_private.dict_eligible(p_game,g.phase) e join game25_private.participants p on p.id = e.participant_id
    left join game25_private.dictator_choices c on c.game_id = p_game and c.phase = g.phase and c.turn = s.turn
      and c.participant_id = e.participant_id;
  end if;

  select * into m from game25_private.dictator_members where game_id = p_game and participant_id = p_player;
  if found and g.phase not in ('rules','cancelled') then
    select choice into v_choice from game25_private.dictator_choices where game_id=p_game and turn=s.turn
      and phase=g.phase and participant_id=p_player;
    v_controls := (g.phase = 'negotiation' and s.leader = p_player) or exists (
      select 1 from game25_private.dict_eligible(p_game,g.phase) where participant_id=p_player
    );
    if v_controls and g.phase in ('negotiation','dict_nominate','dict_final_vote') then
      select coalesce(jsonb_agg(participant_id order by seat),'[]') into v_candidates from game25_private.dictator_members
        where game_id=p_game and (g.phase='dict_final_vote' or game25_private.dict_can_target(p_game,participant_id));
    end if;
    if (g.phase='dict_discard' and s.leader=p_player) or (g.phase='dict_enact' and s.deputy=p_player) then
      select jsonb_agg(jsonb_build_object('index',i,'law',a.cards[i]) order by i) into v_hand
        from generate_subscripts(a.cards,1) i where g.phase='dict_discard' or i <> a.discarded;
    end if;
    if m.role in ('politician','fascist') then
      select jsonb_agg(jsonb_build_object('id',participant_id,'role',role) order by seat) into v_known
        from game25_private.dictator_members where game_id=p_game and participant_id <> p_player
          and game25_private.dict_faction(role)='fascist';
    end if;
    v_live_ability := not g.paused and g.phase in ('negotiation','dict_nominate','dict_vote','dict_result','dict_discard','dict_enact')
      and m.role in ('doctor','detective','politician','agent')
      and not exists (select 1 from game25_private.dictator_abilities where game_id=p_game and actor=p_player
        and (m.role='politician' or m.role in ('doctor','detective') and round=g.round_no));
    select coalesce(jsonb_agg(jsonb_build_object('round',round,'target',target,'result',observation) order by id),'[]')
      into v_actions from game25_private.dictator_abilities where game_id=p_game and actor=p_player;
    v_own := jsonb_build_object('role',m.role,'faction',game25_private.dict_faction(m.role),'known',coalesce(v_known,'[]'),
      'abilityAvailable',v_live_ability,'actions',v_actions,'canDecide',v_controls and v_choice is null,'choice',v_choice,
      'hand',coalesce(v_hand,'[]'),'candidates',coalesce(v_candidates,'[]'));
  end if;

  if g.phase in ('dict_identity','dict_reveal_roles','dict_history','dict_abilities','dict_scoring','completed') then
    select participant_id into v_identity from game25_private.dictator_members where game_id=p_game and role='dictator';
  end if;
  if g.phase in ('dict_reveal_roles','dict_history','dict_abilities','dict_scoring','completed') then
    select jsonb_agg(jsonb_build_object('id',participant_id,'role',role,'faction',game25_private.dict_faction(role)) order by seat)
      into v_all_roles from game25_private.dictator_members where game_id=p_game;
  end if;
  if g.phase in ('dict_history','dict_abilities','dict_scoring','completed') then
    select jsonb_agg(r.result || jsonb_build_object('number',r.number,'attempts',(
      select jsonb_agg(jsonb_build_object('leader',x.leader,'deputy',x.deputy,'yes',x.votes_for,'no',x.votes_against,
        'approved',x.approved,'skipped',x.skipped,'cards',x.cards,'discarded',x.discarded,'enacted',x.enacted) order by x.turn)
      from game25_private.dictator_attempts x where x.game_id=p_game and x.round=r.number)) order by r.number)
      into v_history from game25_private.game_rounds r where r.game_id=p_game and r.revealed_at is not null;
  end if;
  if g.phase in ('dict_abilities','dict_scoring','completed') then
    select jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'actor',x.actor,'target',x.target,'round',x.round,
      'at',x.occurred_at,'revealedAt',x.revealed_at,'blocked',x.blocked_by is not null,'observation',x.observation,'points',x.points,
      'blockedCount',(select count(*) from game25_private.dictator_abilities where game_id=p_game and blocked_by=x.id),
      'late',x.kind='doctor' and exists (select 1 from game25_private.dictator_abilities z where z.game_id=p_game
        and z.round=x.round and z.target=x.target and z.id<x.id and z.kind in ('politician','agent') and z.blocked_by is null),
      'maverick',target.role='maverick' and x.id=(select min(id) from game25_private.dictator_abilities z
        where z.game_id=p_game and z.target=x.target and z.kind in ('politician','agent') and z.blocked_by is null)) order by x.id)
      into v_abilities from game25_private.dictator_abilities x join game25_private.dictator_members target
        on target.game_id=x.game_id and target.participant_id=x.target
      where x.game_id=p_game;
  end if;
  if g.phase in ('dict_scoring','completed') then
    select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'score',z.score,'place',z.place,'units',z.units) order by z.place,p.name)
      into v_scores from game25_private.dict_scores(p_game) z join game25_private.participants p on p.id=z.participant_id;
  end if;
  return jsonb_build_object('id',g.id,'key','dictator','rulesVersion',g.rules_version,'config',v_config,
    'configLocked',g.config_locked,'automatic',g.automatic,'phase',g.phase,'paused',g.paused,'timerEnd',g.timer_end,
    'timerRemainingMs',g.timer_remaining_ms,'reason',g.reason,'trialPlayed',false,
    'round',case when v_round is not null then jsonb_build_object('id',v_round,'number',g.round_no,'submitted',v_submitted,'eligible',v_total) end,
    'readiness',v_readiness,'yourVoted',v_choice is not null,'canVote',v_controls,'rounds','[]'::jsonb,
    'standings',case when g.phase='completed' then v_scores end,
    'dictator',jsonb_build_object('turn',coalesce(s.turn,0),'review',s.review,'leader',s.leader,'deputy',s.deputy,'failed',coalesce(s.failed,0),
      'roster',v_roster,'laws',v_laws,'events',v_events,'own',v_own,'winner',s.winner,'identity',v_identity,
      'roles',v_all_roles,'history',v_history,'abilities',v_abilities,'scores',v_scores,'finalCounts',s.final_counts,
      'government',case when a.approved is not null then jsonb_build_object('yes',a.votes_for,'no',a.votes_against,'approved',a.approved) end));
end;
$$;

create or replace function game25_private.engine_game(p_game uuid,p_admin boolean,p_player uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare v_result jsonb; v_module text;
begin
  select module_code into v_module from game25_private.game_instances where id=p_game;
  if v_module='market' then return game25_private.market_game(p_game,p_player); end if;
  if v_module='dictator' then return game25_private.dict_projection(p_game,p_admin,p_player); end if;
  v_result := game25_private.minority_game_projection(p_game,p_admin,p_player);
  if v_result->>'phase' in ('voting','closed') then
    return v_result || jsonb_build_object('readiness',game25_private.readiness_projection(p_game));
  end if;
  return v_result;
end;
$$;

revoke all on function game25_private.dict_projection(uuid,boolean,uuid) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
