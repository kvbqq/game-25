begin;

alter table game25_private.game_instances drop constraint game_instances_phase_check;
alter table game25_private.game_instances add constraint game_instances_phase_check check (phase in (
  'rules','negotiation','voting','closed','revealed','market_summary','reward','completed','cancelled',
  'dict_roles','dict_nominate','dict_vote','dict_result','dict_discard','dict_enact','dict_law',
  'dict_final_talk','dict_final_vote','dict_winner','dict_identity','dict_reveal_roles','dict_history','dict_abilities','dict_scoring','dict_summary',
  'race_allies','race_positions','race_points','race_reveal','race_results','race_summary'
));

insert into game25_private.game_modules values ('race',1,'{
  "rounds":6,"reveal":"after_game","rulesSeconds":60,"allySeconds":30,"negotiationSeconds":90,"votingSeconds":30,
  "resultSeconds":15,"positionsSeconds":8,"pointsSeconds":8,"allyRevealSeconds":8,"victorySeconds":12,"standingsSeconds":30
}');

create table game25_private.race_members (
  game_id uuid not null,
  participant_id uuid not null,
  ally uuid not null,
  track_position integer not null default 0,
  primary key (game_id,participant_id),
  unique (game_id,ally),
  foreign key (game_id,participant_id) references game25_private.game_roster on delete cascade,
  foreign key (game_id,ally) references game25_private.game_roster on delete cascade,
  check (ally <> participant_id)
);

create table game25_private.race_moves (
  game_id uuid not null,
  round_id uuid not null,
  participant_id uuid not null,
  target uuid not null,
  card integer not null check (card between 1 and 6),
  direction integer not null check (direction in (-1,1)),
  primary key (game_id,round_id,participant_id),
  unique (game_id,participant_id,card),
  foreign key (game_id,round_id,participant_id) references game25_private.game_decisions on delete cascade,
  foreign key (game_id,target) references game25_private.race_members on delete cascade,
  check ((card <= 3) = (participant_id = target))
);

alter table game25_private.race_members enable row level security;
alter table game25_private.race_moves enable row level security;
revoke all on game25_private.race_members,game25_private.race_moves from public,anon,authenticated,service_role;

create function game25_private.race_config(p_options jsonb,p_test boolean,p_fast boolean) returns jsonb
language plpgsql stable set search_path = '' as $$
declare v_config jsonb; v_key text; v_value int;
begin
  select default_config into strict v_config from game25_private.game_modules where code='race';
  if p_fast and not p_test then return jsonb_build_object('error','test_only'); end if;
  for v_key in select key from jsonb_each(v_config) where key like '%Seconds' loop
    if p_fast then
      v_config := v_config || jsonb_build_object(v_key,case v_key when 'votingSeconds' then 10 else 4 end);
    elsif p_options ? v_key then
      v_value := game25_private.option_integer(p_options,v_key,1,3600);
      if v_value is null then return jsonb_build_object('error','invalid_config'); end if;
      v_config := v_config || jsonb_build_object(v_key,v_value);
    end if;
  end loop;
  return v_config;
end;
$$;

create function game25_private.race_deal(p_game uuid) returns void language plpgsql set search_path = '' as $$
declare v_people uuid[]; v_allies uuid[]; v_size int;
begin
  select array_agg(participant_id order by participant_id) into v_people
    from game25_private.game_roster where game_id=p_game;
  v_size := cardinality(v_people);
  if coalesce(v_size,0) not between 12 and 15 then raise exception 'invalid race roster'; end if;
  loop
    select array_agg(id order by random()) into v_allies from unnest(v_people) as id;
    exit when not exists (
      select 1 from generate_subscripts(v_people,1) i
      where v_people[i]=v_allies[i] or v_allies[array_position(v_people,v_allies[i])]=v_people[i]
    );
  end loop;
  insert into game25_private.race_members(game_id,participant_id,ally)
    select p_game,v_people[i],v_allies[i] from generate_subscripts(v_people,1) i;
end;
$$;

-- An integer unit is 1/360360 point. Every possible tie size divides 360360.
create function game25_private.race_positions(p_game uuid)
returns table(participant_id uuid,track_position integer,place bigint,tied bigint,middle boolean,own_units bigint)
language sql stable set search_path = '' as $$
  with ordered as (
    select m.participant_id,m.track_position,rank() over (order by m.track_position desc) as place,
      count(*) over (partition by m.track_position) as tied,count(*) over () as n
    from game25_private.race_members m where m.game_id=p_game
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

create function game25_private.race_scores(p_game uuid)
returns table(participant_id uuid,score bigint,place bigint,units bigint)
language sql stable set search_path = '' as $$
  with raw as (
    select m.participant_id,p.own_units + a.own_units as score
    from game25_private.race_members m join game25_private.race_positions(p_game) p on p.participant_id=m.participant_id
    join game25_private.race_positions(p_game) a on a.participant_id=m.ally where m.game_id=p_game
  ), ordered as (
    select *,rank() over (order by score desc) as place,
      count(*) over (partition by score) as tied,count(*) over () as n from raw
  )
  select participant_id,score,place,game25_private.placement_units(n,place,place+tied-1) from ordered
$$;

create function game25_private.race_ready(p_game uuid,p_round uuid) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from game25_private.race_members where game_id=p_game)
    and (select count(*) from game25_private.race_members where game_id=p_game)
      = (select count(*) from game25_private.race_moves where game_id=p_game and round_id=p_round)
$$;

-- All callers hold the tournament row lock.
create function game25_private.race_record(p_game uuid,p_round uuid,p_actor uuid,p_card int,p_direction int,p_target uuid)
returns text language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from game25_private.race_members where game_id=p_game and participant_id=p_actor) then
    return 'not_eligible';
  end if;
  if p_card is null or p_card not between 1 and 6 or p_direction is null or p_direction not in (-1,1) then return 'invalid_move'; end if;
  if p_target is null or (p_card <= 3) <> (p_target=p_actor) or not exists (
    select 1 from game25_private.race_members where game_id=p_game and participant_id=p_target
  ) then return 'invalid_target'; end if;
  if exists (select 1 from game25_private.race_moves where game_id=p_game and participant_id=p_actor and round_id=p_round) then
    return 'already_moved';
  end if;
  if exists (select 1 from game25_private.race_moves where game_id=p_game and participant_id=p_actor and card=p_card) then
    return 'card_used';
  end if;
  insert into game25_private.game_decisions values(p_game,p_round,p_actor);
  insert into game25_private.race_moves values(p_game,p_round,p_actor,p_target,p_card,p_direction);
  return null;
end;
$$;

create function game25_private.race_advance(p_game uuid,p_at timestamptz) returns void language plpgsql set search_path = '' as $$
declare g game25_private.game_instances; r uuid; v_phase text; v_timer text; v_delta jsonb;
begin
  select * into strict g from game25_private.game_instances where id=p_game and module_code='race';
  select id into r from game25_private.game_rounds where game_id=p_game and number=g.round_no;
  case g.phase
    when 'rules' then v_phase:='race_allies'; v_timer:='allySeconds';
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
      if g.round_no<6 then perform game25_private.auto_round(p_game,g.round_no+1,p_at); return; end if;
      v_phase:='race_positions'; v_timer:='positionsSeconds';
    when 'race_positions' then v_phase:='race_points'; v_timer:='pointsSeconds';
    when 'race_points' then v_phase:='race_reveal'; v_timer:='allyRevealSeconds';
    when 'race_reveal' then v_phase:='race_results'; v_timer:='victorySeconds';
    when 'race_results' then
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

create function public.game25_race_move(p_tournament uuid,p_game uuid,p_round uuid,p_request uuid,p_card int,p_direction int,p_target uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t game25_private.tournaments; g game25_private.game_instances; v_actor uuid; v_hash bytea; v_previous bytea; v_error text;
begin
  if not game25_private.is_anonymous() then return jsonb_build_object('error','forbidden'); end if;
  if p_request is null then return jsonb_build_object('error','invalid_request'); end if;
  select * into t from game25_private.tournaments where id=p_tournament for update;
  select participant_id into v_actor from game25_private.player_sessions
    where tournament_id=p_tournament and user_id=auth.uid() and revoked_at is null;
  if not found or t.archived_at is not null then return jsonb_build_object('error','forbidden'); end if;
  v_hash := game25_private.code_hash(jsonb_build_array('race',p_game,p_round,p_card,p_direction,p_target)::text);
  select fingerprint into v_previous from game25_private.requests where tournament_id=p_tournament
    and actor_id=auth.uid() and request_id=p_request;
  if found then
    if v_hash=v_previous then return jsonb_build_object('ok',true); end if;
    return jsonb_build_object('error','invalid_request');
  end if;
  select * into g from game25_private.game_instances where id=t.current_game_id;
  if t.status <> 'in_progress' or g.id is distinct from p_game or g.module_code <> 'race' or g.phase <> 'voting'
    or not exists (select 1 from game25_private.game_rounds where id=p_round and game_id=p_game and number=g.round_no)
  then return jsonb_build_object('error','invalid_phase'); end if;
  if g.paused then return jsonb_build_object('error','game_paused'); end if;
  v_error := game25_private.race_record(p_game,p_round,v_actor,p_card,p_direction,p_target);
  if v_error is not null then return jsonb_build_object('error',v_error); end if;
  insert into game25_private.requests(tournament_id,actor_id,request_id,fingerprint) values(p_tournament,auth.uid(),p_request,v_hash);
  if game25_private.race_ready(p_game,p_round) then
    perform game25_private.race_advance(p_game,clock_timestamp());
    perform game25_private.auto_event(p_tournament,p_game,'auto_advance',null,null);
  end if;
  perform game25_private.bump(p_tournament);
  return jsonb_build_object('ok',true);
end;
$$;

create function game25_private.race_bots(p_game uuid,p_round uuid,p_at timestamptz) returns boolean language plpgsql set search_path = '' as $$
declare m record; v_opened timestamptz; v_center double precision; v_changed boolean := false;
  v_card int; v_direction int; v_target uuid; v_round int;
begin
  if not exists (
    select 1 from game25_private.game_instances g join game25_private.tournaments t on t.id=g.tournament_id
    where g.id=p_game and t.current_game_id=g.id and t.is_test and t.archived_at is null and not g.paused and g.phase='voting'
  ) then return false; end if;
  select (result->>'openedAt')::timestamptz,number into v_opened,v_round
    from game25_private.game_rounds where id=p_round and game_id=p_game;
  select percentile_cont(0.5) within group (order by track_position) into v_center from game25_private.race_members where game_id=p_game;
  for m in
    select rm.*,(hashtext(rm.participant_id::text) & 2147483647) as seed
    from game25_private.race_members rm join game25_private.participants p on p.id=rm.participant_id
    where rm.game_id=p_game and p.is_bot
      and not exists (select 1 from game25_private.race_moves e where e.game_id=p_game and e.round_id=p_round and e.participant_id=rm.participant_id)
  loop
    if v_opened + (1 + m.seed%5) * interval '1 second' > p_at then continue; end if;
    select c.card,d.direction,x.participant_id into strict v_card,v_direction,v_target
    from generate_series(1,6) c(card) cross join unnest(array[-1,1]) d(direction)
    cross join game25_private.race_members x
    cross join lateral (select (c.card-1)%3+1 as step) size
    cross join lateral (select abs(x.track_position-v_center)-abs(x.track_position+d.direction*size.step-v_center) as improvement) move
    where x.game_id=p_game and (c.card<=3)=(x.participant_id=m.participant_id)
      and not exists(select 1 from game25_private.race_moves used where used.game_id=p_game
        and used.participant_id=m.participant_id and used.card=c.card)
    order by case m.seed%6
      when 0 then 0
      when 1 then case when x.participant_id=m.participant_id then 3*move.improvement else -0.5*move.improvement end
      when 2 then case when x.participant_id=m.ally then 4*move.improvement
        when x.participant_id=m.participant_id then move.improvement else 0 end
      when 3 then case when x.participant_id in (m.participant_id,m.ally) then move.improvement
        else -2*move.improvement/(1+abs(x.track_position-v_center)) end
      when 4 then -size.step*(6-v_round) + move.improvement
      else case when x.participant_id in (m.participant_id,m.ally) then 2.5*move.improvement else -0.65*move.improvement end
    end + random() desc limit 1;
    if game25_private.race_record(p_game,p_round,m.participant_id,v_card,v_direction,v_target) is null then v_changed:=true; end if;
  end loop;
  return v_changed;
end;
$$;

create function game25_private.race_tick(p_game uuid,p_at timestamptz) returns boolean language plpgsql set search_path = '' as $$
declare g game25_private.game_instances; r uuid; v_changed boolean := false;
begin
  select * into strict g from game25_private.game_instances where id=p_game;
  if g.timer_end is null or g.paused or not g.config_locked then return false; end if;
  if g.phase='voting' then
    select id into strict r from game25_private.game_rounds where game_id=p_game and number=g.round_no;
    v_changed := game25_private.race_bots(p_game,r,p_at);
  end if;
  if (g.phase='voting' and game25_private.race_ready(p_game,r)) or (g.phase<>'voting' and g.timer_end<=p_at) then
    perform game25_private.race_advance(p_game,p_at);
    perform game25_private.auto_event(g.tournament_id,p_game,'auto_advance',null,null);
    v_changed := true;
  end if;
  if v_changed then perform game25_private.bump(g.tournament_id); end if;
  return v_changed;
end;
$$;

create function game25_private.race_projection(p_game uuid,p_player uuid) returns jsonb language plpgsql stable set search_path = '' as $$
declare g game25_private.game_instances; r uuid; v_ready jsonb; v_total int; v_submitted int;
  v_roster jsonb; v_delta jsonb; v_own jsonb; v_history jsonb; v_points boolean; v_allies boolean; v_final boolean;
begin
  select * into strict g from game25_private.game_instances where id=p_game;
  select id into r from game25_private.game_rounds where game_id=p_game and number=g.round_no;
  v_final := g.phase in ('race_results','race_summary','completed');
  v_allies := v_final or g.phase='race_reveal';
  v_points := v_allies or g.phase='race_points';
  select result->'delta' into v_delta from game25_private.game_rounds
    where game_id=p_game and revealed_at is not null order by number desc limit 1;
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'position',z.track_position,'positionPlace',z.place,
    'middle',z.middle,'delta',coalesce((v_delta->>p.id::text)::int,0),
    'ownUnits',case when v_points then z.own_units end,'ally',case when v_allies then m.ally end,
    'allyUnits',case when v_allies then a.own_units end,'totalUnits',case when v_final then l.score end,
    'place',case when v_final then l.place end,'rankingUnits',case when g.phase='completed' then l.units end)
    order by case when v_final then l.place end,z.track_position desc,p.name,p.id),'[]') into v_roster
  from game25_private.race_positions(p_game) z join game25_private.participants p on p.id=z.participant_id
  join game25_private.race_members m on m.game_id=p_game and m.participant_id=p.id
  join game25_private.race_positions(p_game) a on a.participant_id=m.ally
  left join game25_private.score_ledger l on l.game_id=p_game and l.participant_id=p.id;
  if g.phase='voting' then
    select count(*),count(d.participant_id),jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'submitted',d.participant_id is not null) order by p.name,p.id)
    into v_total,v_submitted,v_ready
    from game25_private.race_members m join game25_private.participants p on p.id=m.participant_id
    left join game25_private.game_decisions d on d.game_id=p_game and d.round_id=r and d.participant_id=p.id
    where m.game_id=p_game;
  end if;
  if g.phase not in ('rules','cancelled') then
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
  return jsonb_build_object('id',g.id,'key','race','rulesVersion',g.rules_version,'config',g.config,'configLocked',g.config_locked,
    'phase',g.phase,'automatic',g.automatic,'paused',g.paused,'timerEnd',g.timer_end,'timerRemainingMs',g.timer_remaining_ms,
    'reason',g.reason,'trialPlayed',false,'canVote',v_own is not null,'yourVoted',false,'readiness',v_ready,
    'round',case when r is not null then jsonb_build_object('id',r,'number',g.round_no,'submitted',coalesce(v_submitted,0),'eligible',coalesce(v_total,0)) end,
    'rounds','[]'::jsonb,'standings',null,'race',jsonb_build_object('roster',v_roster,'own',v_own,'history',v_history));
end;
$$;

revoke all on function game25_private.race_config(jsonb,boolean,boolean),game25_private.race_deal(uuid),
  game25_private.race_positions(uuid),game25_private.race_scores(uuid),game25_private.race_ready(uuid,uuid),
  game25_private.race_record(uuid,uuid,uuid,int,int,uuid),game25_private.race_advance(uuid,timestamptz),
  game25_private.race_bots(uuid,uuid,timestamptz),game25_private.race_tick(uuid,timestamptz),
  game25_private.race_projection(uuid,uuid),public.game25_race_move(uuid,uuid,uuid,uuid,int,int,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.game25_race_move(uuid,uuid,uuid,uuid,int,int,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
