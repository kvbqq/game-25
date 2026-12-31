begin;

alter table game25_private.game_instances drop constraint game_instances_phase_check;
alter table game25_private.game_instances add constraint game_instances_phase_check check (phase in (
  'rules','negotiation','voting','closed','revealed','market_summary','reward','completed','cancelled',
  'dict_roles','dict_nominate','dict_vote','dict_result','dict_discard','dict_enact','dict_law',
  'dict_final_talk','dict_final_vote','dict_winner','dict_identity','dict_reveal_roles','dict_history','dict_abilities','dict_scoring','dict_summary',
  'race_allies','race_positions','race_points','race_reveal','race_results','race_highlights','race_summary'
));

update game25_private.game_modules set rules_version=2, default_config='{
  "rounds":6,"reveal":"after_game","rulesSeconds":30,"votingSeconds":180,"resultSeconds":8,
  "positionsSeconds":6,"victorySeconds":12,"highlightsSeconds":14,"standingsSeconds":30
}' where code='race';

create function game25_private.race_config(p_options jsonb,p_test boolean,p_fast boolean,p_config jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare v_key text; v_value int;
begin
  if p_fast and not p_test then return jsonb_build_object('error','test_only'); end if;
  for v_key in select key from jsonb_each(p_config) where key like '%Seconds' loop
    if p_fast then
      v_value := case v_key when 'votingSeconds' then 10 else 4 end;
    elsif p_options ? v_key then
      v_value := game25_private.option_integer(p_options,v_key,1,3600);
      if v_value is null then return jsonb_build_object('error','invalid_config'); end if;
    else
      continue;
    end if;
    p_config := p_config || jsonb_build_object(v_key,v_value);
  end loop;
  return p_config;
end;
$$;

create function game25_private.race_positions(p_game uuid,p_before_last boolean)
returns table(participant_id uuid,track_position integer,place bigint,tied bigint,middle boolean,own_units bigint)
language sql stable set search_path = '' as $$
  with previous as (
    select result->'delta' as delta from game25_private.game_rounds
    where p_before_last and game_id=p_game and revealed_at is not null order by number desc limit 1
  ), track as (
    select m.participant_id,m.track_position-coalesce((previous.delta->>m.participant_id::text)::int,0) as track_position
    from game25_private.race_members m left join previous on true where m.game_id=p_game
  ), ordered as (
    select m.participant_id,m.track_position,rank() over (order by m.track_position desc) as place,
      count(*) over (partition by m.track_position) as tied,count(*) over () as n
    from track m
  ), points as (
    select *,case n
      when 12 then array[0,1,2,4,7,10,10,7,4,2,1,0]
      when 13 then array[0,1,2,3,5,7,10,7,5,3,2,1,0]
      when 14 then array[0,1,2,3,5,7,10,10,7,5,3,2,1,0]
      when 15 then array[0,1,2,3,4,5,7,10,7,5,4,3,2,1,0]
    end as scores from ordered
  )
  select p.participant_id,p.track_position,p.place,p.tied,
    p.place <= (p.n+2)/2 and p.place+p.tied-1 >= (p.n+1)/2,
    (select 360360 * sum(score) / p.tied from unnest(p.scores[p.place:p.place+p.tied-1]) score)
  from points p
$$;

create or replace function game25_private.race_positions(p_game uuid)
returns table(participant_id uuid,track_position integer,place bigint,tied bigint,middle boolean,own_units bigint)
language sql stable set search_path = '' as $$
  select * from game25_private.race_positions(p_game,false)
$$;

create function game25_private.race_scores(p_game uuid,p_before_last boolean)
returns table(participant_id uuid,score bigint,place bigint,units bigint)
language sql stable set search_path = '' as $$
  with positions as (select * from game25_private.race_positions(p_game,p_before_last)),
  raw as (
    select m.participant_id,p.own_units+a.own_units as score
    from game25_private.race_members m join positions p on p.participant_id=m.participant_id
    join positions a on a.participant_id=m.ally where m.game_id=p_game
  ), ordered as (
    select *,rank() over (order by score desc) as place,
      count(*) over (partition by score) as tied,count(*) over () as n from raw
  )
  select participant_id,score,place,game25_private.placement_units(n,place,place+tied-1) from ordered
$$;

create or replace function game25_private.race_scores(p_game uuid)
returns table(participant_id uuid,score bigint,place bigint,units bigint)
language sql stable set search_path = '' as $$
  select * from game25_private.race_scores(p_game,false)
$$;

-- Called only in the statistics presentation and the durable finale.
create function game25_private.race_highlights(p_game uuid) returns jsonb
language sql stable set search_path = '' as $$
  with roster as (
    select m.participant_id as id,p.name from game25_private.race_members m
    join game25_private.participants p on p.id=m.participant_id where m.game_id=p_game
  ), targets as (
    select r.id,r.name,count(m.target) as value from roster r
    left join game25_private.race_moves m on m.game_id=p_game and m.target=r.id and m.card>3
    group by r.id,r.name
  ), rounds as (
    select r.id,r.name,g.number,coalesce((g.result->'delta'->>r.id::text)::int,0) as delta
    from roster r cross join game25_private.game_rounds g where g.game_id=p_game and g.revealed_at is not null
  ), steady as (
    select id,name,sum(abs(delta)) as value from rounds group by id,name
  ), climbs as (
    select r.id,r.name,b.place as previous,l.place as current,b.place-l.place as value
    from roster r join game25_private.race_scores(p_game,true) b on b.participant_id=r.id
    join game25_private.score_ledger l on l.game_id=p_game and l.participant_id=r.id
  ), last_peak as (
    select id,name,delta,number,abs(delta) as value from rounds where number=6
  ), game_peak as (
    select distinct on (id) id,name,delta,number,abs(delta) as value
    from rounds order by id,abs(delta) desc,number
  )
  select jsonb_build_object(
    'targeted', jsonb_build_object('value',(select max(value) from targets),'people',(
      select jsonb_agg(name order by name,id) from targets where value=(select max(value) from targets)
    )),
    'steady', jsonb_build_object('value',(select min(value) from steady),'people',(
      select jsonb_agg(name order by name,id) from steady where value=(select min(value) from steady)
    )),
    'twist', case
      when (select max(value) from climbs)>0 then jsonb_build_object('kind','climb',
        'value',(select max(value) from climbs),'people',(
          select jsonb_agg(jsonb_build_object('name',name,'from',previous,'to',current) order by name,id)
          from climbs where value=(select max(value) from climbs)
        ))
      when (select max(value) from last_peak)>0 then jsonb_build_object('kind','last_move',
        'value',(select max(value) from last_peak),'people',(
          select jsonb_agg(jsonb_build_object('name',name,'delta',delta,'round',number) order by name,id)
          from last_peak where value=(select max(value) from last_peak)
        ))
      else jsonb_build_object('kind','game_move',
        'value',(select max(value) from game_peak),'people',(
          select jsonb_agg(jsonb_build_object('name',name,'delta',delta,'round',number) order by name,id)
          from game_peak where value=(select max(value) from game_peak)
        ))
    end
  )
$$;

create function game25_private.race_open_round(p_game uuid,p_number integer,p_seconds integer,p_at timestamptz)
returns void language plpgsql set search_path = '' as $$
begin
  insert into game25_private.game_rounds (game_id,number,result)
    values (p_game,p_number,jsonb_build_object('openedAt',p_at));
  update game25_private.game_instances set round_no=p_number where id=p_game;
  perform game25_private.set_auto_phase(p_game,'voting',p_seconds,p_at);
end;
$$;

create or replace function game25_private.race_advance(p_game uuid,p_at timestamptz) returns void language plpgsql set search_path = '' as $$
declare g game25_private.game_instances; r uuid; v_phase text; v_timer text; v_delta jsonb;
begin
  select * into strict g from game25_private.game_instances where id=p_game and module_code='race';
  select id into r from game25_private.game_rounds where game_id=p_game and number=g.round_no;
  case g.phase
    when 'rules' then
      if g.rules_version>=2 then
        perform game25_private.race_open_round(p_game,1,(g.config->>'votingSeconds')::int,p_at);
        return;
      end if;
      v_phase:='race_allies'; v_timer:='allySeconds';
    when 'race_allies' then perform game25_private.auto_round(p_game,1,p_at); return;
    when 'negotiation' then
      update game25_private.game_rounds set result=jsonb_build_object('openedAt',p_at) where id=r;
      v_phase:='voting'; v_timer:='votingSeconds';
    when 'voting' then
      if not game25_private.race_ready(p_game,r) then raise exception 'missing race moves'; end if;
      with changes as (
        select target,sum(((card-1)%3+1)*direction)::int as delta from game25_private.race_moves
          where game_id=p_game and round_id=r group by target
      ), updated as (
        update game25_private.race_members m set track_position=m.track_position+c.delta
          from changes c where m.game_id=p_game and m.participant_id=c.target returning m.participant_id,c.delta
      ) select coalesce(jsonb_object_agg(participant_id,delta),'{}') into v_delta from updated;
      update game25_private.game_rounds set result=jsonb_build_object('delta',v_delta),revealed_at=p_at where id=r;
      if g.round_no=6 then
        insert into game25_private.score_ledger(game_id,participant_id,score,place,units)
          select p_game,s.participant_id,s.score,s.place,s.units from game25_private.race_scores(p_game) s
          on conflict (game_id,participant_id) do nothing;
      end if;
      v_phase:='revealed'; v_timer:='resultSeconds';
    when 'revealed' then
      if g.round_no<6 then
        if g.rules_version>=2 then
          perform game25_private.race_open_round(p_game,g.round_no+1,(g.config->>'votingSeconds')::int,p_at);
        else
          perform game25_private.auto_round(p_game,g.round_no+1,p_at);
        end if;
        return;
      end if;
      v_phase:='race_positions'; v_timer:='positionsSeconds';
    when 'race_positions' then
      if g.rules_version>=2 then v_phase:='race_results'; v_timer:='victorySeconds';
      else v_phase:='race_points'; v_timer:='pointsSeconds'; end if;
    when 'race_points' then v_phase:='race_reveal'; v_timer:='allyRevealSeconds';
    when 'race_reveal' then v_phase:='race_results'; v_timer:='victorySeconds';
    when 'race_results' then
      if g.rules_version>=2 then
        perform game25_private.set_auto_phase(p_game,'race_highlights',(g.config->>'highlightsSeconds')::int,p_at);
        return;
      end if;
      update game25_private.game_instances set phase='race_summary',timer_end=null,timer_remaining_ms=0,paused=false where id=p_game;
      return;
    when 'race_highlights' then
      update game25_private.game_instances set phase='race_summary',timer_end=null,timer_remaining_ms=0,paused=false where id=p_game;
      return;
    when 'completed' then
      update game25_private.game_instances set timer_end=null,timer_remaining_ms=0,paused=false where id=p_game;
      update game25_private.tournaments set current_game_id=null,show_ranking=true where id=g.tournament_id;
      return;
    else raise exception 'invalid race phase';
  end case;
  perform game25_private.set_auto_phase(p_game,v_phase,(g.config->>v_timer)::integer,p_at);
end;
$$;

create or replace function game25_private.race_projection(p_game uuid,p_player uuid) returns jsonb language plpgsql stable set search_path = '' as $$
declare g game25_private.game_instances; r uuid; v_ready jsonb; v_total int; v_submitted int;
  v_roster jsonb; v_delta jsonb; v_own jsonb; v_history jsonb; v_points boolean; v_allies boolean; v_final boolean; v_highlights jsonb;
begin
  select * into strict g from game25_private.game_instances where id=p_game;
  select id into r from game25_private.game_rounds where game_id=p_game and number=g.round_no;
  v_final := g.phase in ('race_results','race_highlights','race_summary','completed');
  v_allies := v_final or g.phase='race_reveal';
  v_points := v_allies or g.phase='race_points';
  select result->'delta' into v_delta from game25_private.game_rounds
    where game_id=p_game and revealed_at is not null order by number desc limit 1;
  with positions as (select * from game25_private.race_positions(p_game)),
  before_move as (select * from game25_private.race_positions(p_game,true) where g.phase='revealed')
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'position',z.track_position,'positionPlace',z.place,
    'middle',z.middle,'positionUnits',z.own_units,'previousPositionUnits',b.own_units,'delta',coalesce((v_delta->>p.id::text)::int,0),
    'ownUnits',case when v_points then z.own_units end,'ally',case when v_allies then m.ally end,
    'allyUnits',case when v_allies then a.own_units end,'totalUnits',case when v_final then l.score end,
    'place',case when v_final then l.place end,'rankingUnits',case when g.phase='completed' then l.units end)
    order by case when v_final then l.place end,z.track_position desc,p.name,p.id),'[]') into v_roster
  from positions z join game25_private.participants p on p.id=z.participant_id
  join game25_private.race_members m on m.game_id=p_game and m.participant_id=p.id
  join positions a on a.participant_id=m.ally
  left join before_move b on b.participant_id=m.participant_id
  left join game25_private.score_ledger l on l.game_id=p_game and l.participant_id=p.id;
  if g.phase in ('voting','revealed') then
    select count(*),count(d.participant_id),jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'submitted',d.participant_id is not null) order by p.name,p.id)
    into v_total,v_submitted,v_ready
    from game25_private.race_members m join game25_private.participants p on p.id=m.participant_id
    left join game25_private.game_decisions d on d.game_id=p_game and d.round_id=r and d.participant_id=p.id
    where m.game_id=p_game;
  end if;
  if g.config_locked and g.phase<>'cancelled' and (g.rules_version>=2 or g.phase<>'rules') then
    select jsonb_build_object('ally',m.ally,'moves',coalesce((
      select jsonb_agg(jsonb_build_object('round',gr.number,'card',x.card,'direction',x.direction,'target',x.target) order by gr.number)
      from game25_private.race_moves x join game25_private.game_rounds gr on gr.id=x.round_id
      where x.game_id=p_game and x.participant_id=p_player
    ),'[]')) into v_own from game25_private.race_members m where m.game_id=p_game and m.participant_id=p_player;
  end if;
  if g.phase in ('race_summary','completed') then
    select jsonb_agg(jsonb_build_object('round',gr.number,'actor',x.participant_id,'card',x.card,'direction',x.direction,'target',x.target)
      order by gr.number,p.name,p.id) into v_history
    from game25_private.race_moves x join game25_private.game_rounds gr on gr.id=x.round_id
    join game25_private.participants p on p.id=x.participant_id where x.game_id=p_game;
  end if;
  if g.phase in ('race_highlights','race_summary','completed') and v_final then
    v_highlights := game25_private.race_highlights(p_game);
  end if;
  return jsonb_build_object('id',g.id,'key','race','rulesVersion',g.rules_version,'config',g.config,'configLocked',g.config_locked,
    'phase',g.phase,'automatic',g.automatic,'paused',g.paused,'timerEnd',g.timer_end,'timerRemainingMs',g.timer_remaining_ms,
    'reason',g.reason,'trialPlayed',false,'canVote',v_own is not null and g.phase='voting','yourVoted',
    g.phase='voting' and exists (select 1 from game25_private.race_moves where game_id=p_game and round_id=r and participant_id=p_player),'readiness',v_ready,
    'round',case when r is not null then jsonb_build_object('id',r,'number',g.round_no,'submitted',coalesce(v_submitted,0),'eligible',coalesce(v_total,0)) end,
    'rounds','[]'::jsonb,'standings',null,'race',jsonb_build_object('roster',v_roster,'own',v_own,'history',v_history,'highlights',v_highlights));
end;
$$;

-- Retain the shared engine and pass the locked version's configuration to the Race branch.

create or replace function public.game25_engine_change(p_tournament uuid, p_game uuid, p_version integer, p_request uuid,
  p_action text, p_options jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_game game25_private.game_instances;
  v_prior game25_private.requests;
  v_hash bytea;
  v_out jsonb;
  v_now timestamptz;
  v_reason text;
  v_round integer;
  v_result jsonb;
  v_players integer;
  v_ms integer;
  v_seconds integer;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error', 'forbidden'); end if;
  if p_request is null or p_action is null or length(p_action) > 40 or p_options is null
    or jsonb_typeof(p_options) <> 'object' or octet_length(p_options::text) > 2048 then
    return jsonb_build_object('error', 'invalid_request');
  end if;
  select * into v_room from game25_private.tournaments where id = p_tournament and owner_id = auth.uid() for update;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;
  v_hash := game25_private.code_hash(jsonb_build_array('engine', p_action, p_game, p_version, p_options)::text);
  select * into v_prior from game25_private.requests where tournament_id = p_tournament and actor_id = auth.uid() and request_id = p_request;
  if found then
    if v_prior.fingerprint <> v_hash then return jsonb_build_object('error', 'invalid_request'); end if;
    return jsonb_build_object('ok', true);
  end if;

  select * into v_game from game25_private.game_instances where id = v_room.current_game_id;
  if p_action = 'prepare' or not coalesce(v_game.automatic, false) or v_game.phase = 'cancelled' then
    if p_action = 'prepare' and coalesce(p_options->>'mode', 'automatic') not in ('manual', 'automatic') then
      return jsonb_build_object('error', 'invalid_config');
    end if;
    if p_action = 'prepare' and p_options->>'module' in ('market','dictator','race') and p_options->>'mode' = 'manual' then
      return jsonb_build_object('error', 'invalid_config');
    end if;
    v_out := game25_private.manual_engine_change(p_tournament, p_game, p_version, p_request, p_action, p_options);
    if p_action = 'prepare' and v_out ? 'ok' and coalesce(p_options->>'mode', 'automatic') = 'automatic' then
      update game25_private.game_instances set automatic = true, config = case when module_code = 'minority' then config ||
        '{"rulesSeconds":30,"negotiationSeconds":180,"votingSeconds":30,"resultSeconds":20,"standingsSeconds":45,"closeWhenReady":true}'::jsonb else config end
      where id = (select current_game_id from game25_private.tournaments where id = p_tournament);
    end if;
    return v_out;
  end if;

  if v_room.status <> 'in_progress' then return jsonb_build_object('error', 'invalid_phase'); end if;
  if p_version is distinct from v_room.engine_version or p_game is distinct from v_game.id then
    return jsonb_build_object('error', 'state_changed');
  end if;
  v_now := clock_timestamp();
  v_reason := nullif(btrim(p_options->>'reason'), '');
  if char_length(v_reason) > 160 then return jsonb_build_object('error', 'invalid_reason'); end if;
  if v_game.paused and p_action not in ('resume', 'cancel', 'finish_game', 'timer_extend') then
    return jsonb_build_object('error', 'game_paused');
  end if;

  case p_action
    when 'configure', 'fast_profile' then
      if v_game.phase <> 'rules' or v_game.config_locked then return jsonb_build_object('error', 'config_locked'); end if;
      if v_game.module_code = 'race' then
        v_result := game25_private.race_config(p_options,v_room.is_test,p_action='fast_profile',v_game.config);
        if v_result ? 'error' then return v_result; end if;
      elsif v_game.module_code = 'dictator' then
        v_result := game25_private.dict_config(case when p_action = 'fast_profile' then v_game.config else p_options end,
          v_room.is_test,p_action = 'fast_profile');
        if v_result ? 'error' then return v_result; end if;
        v_result := game25_private.dict_test_options(p_tournament,v_result);
        if v_result ? 'error' then return v_result; end if;
      elsif p_action = 'fast_profile' then
        if not v_room.is_test then return jsonb_build_object('error', 'test_only'); end if;
        v_result := v_game.config || '{"rulesSeconds":3,"negotiationSeconds":5,"votingSeconds":12,"resultSeconds":3,"standingsSeconds":6,"closeWhenReady":true}'::jsonb;
        if v_game.module_code = 'market' then
          v_result := v_result || '{"summarySeconds":5,"rewardSeconds":20}'::jsonb;
        end if;
      else
        v_result := jsonb_build_object(
          'rounds', game25_private.option_integer(p_options, 'rounds', 1, 20),
          'reveal', case when v_game.module_code = 'market' then 'each_round' else p_options->>'reveal' end,
          'rulesSeconds', game25_private.option_integer(p_options, 'rulesSeconds', 1, 3600),
          'negotiationSeconds', game25_private.option_integer(p_options, 'negotiationSeconds', 1, 3600),
          'votingSeconds', game25_private.option_integer(p_options, 'votingSeconds', 1, 3600),
          'resultSeconds', game25_private.option_integer(p_options, 'resultSeconds', 1, 3600),
          'standingsSeconds', game25_private.option_integer(p_options, 'standingsSeconds', 1, 3600),
          'closeWhenReady', true);
        if v_game.module_code = 'market' then
          v_result := v_result || jsonb_build_object(
            'summarySeconds', game25_private.option_integer(p_options, 'summarySeconds', 1, 3600),
            'rewardSeconds', game25_private.option_integer(p_options, 'rewardSeconds', 1, 3600));
          if coalesce(p_options->>'botMode', 'mixed') not in ('mixed', 'high') then
            return jsonb_build_object('error', 'invalid_config');
          end if;
          if p_options->>'botMode' = 'high' and not v_room.is_test then
            return jsonb_build_object('error', 'test_only');
          end if;
          if v_room.is_test then v_result := v_result || jsonb_build_object('botMode', coalesce(p_options->>'botMode', 'mixed')); end if;
        end if;
        if exists (select 1 from jsonb_each(v_result) where value = 'null'::jsonb)
            or v_result->>'reveal' not in ('each_round', 'after_game') or jsonb_typeof(v_result->'closeWhenReady') <> 'boolean' then
          return jsonb_build_object('error', 'invalid_config');
        end if;
      end if;
      update game25_private.game_instances set config = v_result where id = p_game;
    when 'begin_game', 'begin_trial' then
      if v_game.phase <> 'rules' or v_game.config_locked then return jsonb_build_object('error', 'invalid_phase'); end if;
      if not game25_private.automation_ready() then return jsonb_build_object('error', 'automation_unavailable'); end if;
      select count(*) into v_players from game25_private.participants where tournament_id = p_tournament and withdrawn_at is null;
      if v_players < (select case when allow_small_games and v_game.module_code = 'minority' then 2 else 12 end
        from game25_private.engine_settings where singleton) then
        return jsonb_build_object('error', 'too_few_players');
      end if;
      if v_game.module_code = 'dictator' then
        if p_action = 'begin_trial' then return jsonb_build_object('error','invalid_phase'); end if;
        v_result := game25_private.dict_test_options(p_tournament,v_game.config);
        if v_result ? 'error' then return v_result; end if;
        if v_result is distinct from v_game.config then
          update game25_private.game_instances set config = v_result where id = p_game;
        end if;
      end if;
      if v_game.module_code = 'race' and p_action = 'begin_trial' then return jsonb_build_object('error','invalid_phase'); end if;
      insert into game25_private.game_roster (game_id, tournament_id, participant_id)
        select p_game, p_tournament, id from game25_private.participants where tournament_id = p_tournament and withdrawn_at is null;
      if v_game.module_code = 'race' then perform game25_private.race_deal(p_game); end if;
      if v_game.module_code = 'market' then perform game25_private.market_deal(p_game); end if;
      if v_game.module_code = 'dictator' then perform game25_private.dict_deal(p_tournament,p_game,v_now); end if;
      update game25_private.game_instances set config_locked = true, auto_trial = p_action = 'begin_trial' where id = p_game;
      perform game25_private.set_auto_phase(p_game, 'rules', (v_game.config->>'rulesSeconds')::integer, v_now);
    when 'pause' then
      if v_game.timer_end is null then return jsonb_build_object('error', 'invalid_phase'); end if;
      update game25_private.game_instances set paused = true,
        timer_remaining_ms = game25_private.running_ms(timer_end, timer_remaining_ms, v_now), timer_end = null where id = p_game;
    when 'resume' then
      if not v_game.paused then return jsonb_build_object('error', 'invalid_phase'); end if;
      update game25_private.game_instances set paused = false, timer_end = v_now + timer_remaining_ms * interval '1 millisecond' where id = p_game;
    when 'timer_extend' then
      if v_game.timer_end is null and not v_game.paused then return jsonb_build_object('error', 'invalid_timer'); end if;
      v_seconds := game25_private.option_integer(p_options, 'seconds', 1, 900);
      v_ms := game25_private.running_ms(v_game.timer_end, v_game.timer_remaining_ms, v_now);
      if v_seconds is null or v_ms + v_seconds * 1000 > 3600000 then return jsonb_build_object('error', 'invalid_timer'); end if;
      v_ms := v_ms + v_seconds * 1000;
      update game25_private.game_instances set timer_remaining_ms = v_ms,
        timer_end = case when not paused then v_now + v_ms * interval '1 millisecond' end where id = p_game;
    when 'skip_leader' then
      if v_game.module_code <> 'dictator' or v_game.phase not in ('negotiation','dict_nominate') then
        return jsonb_build_object('error','invalid_phase');
      end if;
      if v_reason is null then return jsonb_build_object('error','invalid_reason'); end if;
      if game25_private.dict_ready(p_game,'dict_nominate',(select turn from game25_private.dictator_state where game_id = p_game)) then
        return jsonb_build_object('error','invalid_phase');
      end if;
      update game25_private.dictator_attempts set skipped = true where game_id = p_game
        and turn = (select turn from game25_private.dictator_state where game_id = p_game);
      perform game25_private.dict_new_leader(p_game,v_now);
    when 'skip_phase' then
      if v_game.timer_end is null then return jsonb_build_object('error', 'invalid_phase'); end if;
      if v_game.phase = 'reward' then return jsonb_build_object('error', 'invalid_phase'); end if;
      if v_game.module_code = 'market' and v_game.phase = 'market_summary' then
        return jsonb_build_object('error', 'invalid_phase');
      end if;
      if v_game.module_code = 'dictator' and v_game.phase in ('dict_nominate','dict_discard','dict_enact') then
        return jsonb_build_object('error','invalid_phase');
      end if;
      if v_reason is null then
        if not v_room.is_test or v_game.phase not in (
          'rules','negotiation','revealed','completed','dict_roles','dict_result','dict_law','dict_final_talk',
          'dict_winner','dict_identity','dict_reveal_roles','dict_history','dict_abilities','dict_scoring',
          'race_allies','race_positions','race_points','race_reveal','race_results','race_highlights'
        ) then return jsonb_build_object('error','invalid_reason'); end if;
        v_reason := 'Test rozgrywki';
      end if;
      if v_game.module_code = 'dictator' then
        perform game25_private.dict_advance(p_game,v_now);
        perform game25_private.auto_event(p_tournament,p_game,p_action,auth.uid(),v_reason);
      elsif v_game.module_code = 'race' then
        if v_game.phase = 'voting' then return jsonb_build_object('error','missing_moves'); end if;
        perform game25_private.race_advance(p_game,v_now);
        perform game25_private.auto_event(p_tournament,p_game,p_action,auth.uid(),v_reason);
      else perform game25_private.advance_auto_phase(p_tournament, p_game, v_now, auth.uid(), v_reason); end if;
    when 'finish_race_summary' then
      if v_game.module_code <> 'race' or v_game.phase <> 'race_summary' then return jsonb_build_object('error','invalid_phase'); end if;
      perform game25_private.set_auto_phase(p_game,'completed',(v_game.config->>'standingsSeconds')::int,v_now);
    when 'finish_dictator_summary' then
      if v_game.module_code <> 'dictator' or v_game.rules_version < 3 or v_game.phase <> 'dict_summary' then
        return jsonb_build_object('error','invalid_phase');
      end if;
      perform game25_private.dict_phase(p_game,'completed','standingsSeconds',v_now);
    when 'finish_game' then
      if v_game.module_code in ('dictator','race') then return jsonb_build_object('error','invalid_phase'); end if;
      if v_game.phase in ('rules', 'completed', 'market_summary', 'reward') then return jsonb_build_object('error', 'invalid_phase'); end if;
      select max(number) into v_round from game25_private.game_rounds where game_id = p_game and number > 0 and revealed_at is not null;
      if v_round is null then return jsonb_build_object('error', 'invalid_phase'); end if;
      if v_reason is null then return jsonb_build_object('error', 'invalid_reason'); end if;
      if v_game.module_code = 'market' then
        update game25_private.game_instances set round_no = v_round, reason = v_reason where id = p_game;
        perform game25_private.set_auto_phase(p_game, 'market_summary', (v_game.config->>'summarySeconds')::integer, v_now);
      else
        perform game25_private.auto_finish(p_game, v_round, v_now, v_reason);
      end if;
    when 'cancel' then
      if v_game.module_code='race' and exists (select 1 from game25_private.score_ledger where game_id=p_game) then
        return jsonb_build_object('error','invalid_phase');
      end if;
      if v_game.phase = 'completed' or (v_game.module_code = 'dictator' and exists (
        select 1 from game25_private.dictator_state where game_id = p_game and winner is not null
      )) or (v_game.module_code = 'dictator' and (select count(*) from game25_private.game_rounds
        where game_id = p_game and result->>'law'='democrat') = 5) then return jsonb_build_object('error', 'invalid_phase'); end if;
      if v_reason is null then return jsonb_build_object('error', 'invalid_reason'); end if;
      update game25_private.game_instances set phase = 'cancelled', reason = v_reason, timer_end = null,
        timer_remaining_ms = 0, paused = false, resume_timer = false where id = p_game;
    else return jsonb_build_object('error', 'invalid_phase');
  end case;

  if p_action <> 'skip_phase' then perform game25_private.auto_event(p_tournament, p_game, p_action, auth.uid(), v_reason); end if;
  insert into game25_private.requests (tournament_id, actor_id, request_id, fingerprint) values (p_tournament, auth.uid(), p_request, v_hash);
  perform game25_private.bump(p_tournament);
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function game25_private.race_config(jsonb,boolean,boolean,jsonb),
  game25_private.race_positions(uuid,boolean),game25_private.race_scores(uuid,boolean),
  game25_private.race_open_round(uuid,integer,integer,timestamptz),game25_private.race_highlights(uuid)
from public,anon,authenticated,service_role;

commit;


