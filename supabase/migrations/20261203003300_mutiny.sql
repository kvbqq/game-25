begin;

alter table game25_private.game_instances drop constraint game_instances_phase_check;
alter table game25_private.game_instances add constraint game_instances_phase_check check (phase in (
  'rules','negotiation','voting','closed','revealed','market_summary','reward','completed','cancelled',
  'dict_roles','dict_nominate','dict_vote','dict_result','dict_discard','dict_enact','dict_law',
  'dict_final_talk','dict_final_vote','dict_winner','dict_identity','dict_reveal_roles','dict_history','dict_abilities','dict_scoring','dict_summary',
  'race_allies','race_positions','race_points','race_reveal','race_results','race_highlights','race_summary',
  'mutiny_expedition','mutiny_recruit','mutiny_crews','mutiny_vote','mutiny_summary'
));

insert into game25_private.game_modules values ('mutiny',1,'{
  "rounds":5,"reveal":"each_round","rulesSeconds":30,"expeditionSeconds":30,"recruitSeconds":180,
  "crewsSeconds":10,"mutinySeconds":120,"resultSeconds":20,"standingsSeconds":30
}');

create table game25_private.mutiny_captains (
  game_id uuid not null,
  round_no int not null check (round_no between 1 and 5),
  seat int not null check (seat between 1 and 3),
  captain uuid not null,
  primary key (game_id,round_no,seat),
  unique (game_id,round_no,captain),
  foreign key (game_id,captain) references game25_private.game_roster on delete cascade
);

create table game25_private.mutiny_choices (
  game_id uuid not null,
  round_id uuid not null,
  participant_id uuid not null,
  kind text not null check (kind in ('expedition','recruit','vote')),
  value text not null,
  primary key (game_id,round_id,participant_id,kind),
  foreign key (game_id,round_id) references game25_private.game_rounds(game_id,id) on delete cascade,
  foreign key (game_id,participant_id) references game25_private.game_roster on delete cascade
);

alter table game25_private.mutiny_captains enable row level security;
alter table game25_private.mutiny_choices enable row level security;
revoke all on game25_private.mutiny_captains,game25_private.mutiny_choices from public,anon,authenticated,service_role;

create function game25_private.mutiny_expeditions()
returns table(code text, minimum int, treasure int) language sql immutable set search_path = '' as $$
  values ('safe',3,6), ('treasure',5,20), ('cursed',7,42)
$$;

create function game25_private.mutiny_config(p_tournament uuid,p_options jsonb,p_test boolean,p_fast boolean,p_config jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare v_key text; v_value int; v_tester text; v_round int;
begin
  if not p_test and (p_fast or p_options ?| array['testerId','captainRound']) then return jsonb_build_object('error','test_only'); end if;
  for v_key in select key from jsonb_each(p_config) where key like '%Seconds' loop
    if p_fast then v_value := case when v_key in ('expeditionSeconds','recruitSeconds','mutinySeconds') then 10 else 4 end;
    elsif p_options ? v_key then
      v_value := game25_private.option_integer(p_options,v_key,1,3600);
      if v_value is null then return jsonb_build_object('error','invalid_config'); end if;
    else continue;
    end if;
    p_config := p_config || jsonb_build_object(v_key,v_value);
  end loop;
  if p_options ? 'testerId' or p_options ? 'captainRound' then
    v_tester := coalesce(p_options->>'testerId',p_config->>'testerId');
    if coalesce(v_tester,'')='' then return p_config - 'testerId' - 'captainRound'; end if;
    v_round := game25_private.option_integer(p_config || p_options,'captainRound',1,5);
    if v_round is null or not exists (
      select 1 from game25_private.participants where id::text=v_tester and tournament_id=p_tournament and withdrawn_at is null and not is_bot
    ) then return jsonb_build_object('error','invalid_config'); end if;
    p_config := p_config || jsonb_build_object('testerId',v_tester,'captainRound',v_round);
  end if;
  return p_config;
end;
$$;

create function game25_private.mutiny_deal(p_game uuid,p_test boolean,p_config jsonb) returns void
language plpgsql set search_path = '' as $$
declare v_people uuid[]; v_slots uuid[]; v_source uuid[]; v_count int; v_tester text; v_round int;
begin
  select array_agg(participant_id order by random()) into v_people from game25_private.game_roster where game_id=p_game;
  v_count:=cardinality(v_people);
  if coalesce(v_count,0) not between 12 and 15 then raise exception 'invalid mutiny roster'; end if;
  v_source:=v_people || v_people[1:15-v_count];
  if p_test then
    v_tester:=p_config->>'testerId';
    v_round:=(p_config->>'captainRound')::int;
  end if;
  loop
    select array_agg(person order by random()) into v_slots from unnest(v_source) person;
    exit when (v_tester is null or v_slots[(v_round-1)*3+1]::text=v_tester)
      and not exists (
        select 1 from generate_series(1,13,3) i
        where v_slots[i]=v_slots[i+1] or v_slots[i]=v_slots[i+2] or v_slots[i+1]=v_slots[i+2]
      );
  end loop;
  insert into game25_private.mutiny_captains select p_game,(i-1)/3+1,(i-1)%3+1,v_slots[i] from generate_subscripts(v_slots,1) i;
end;
$$;

-- The fleet includes only already assigned members. Sail eligibility uses the whole crew, including its captain.
create function game25_private.mutiny_crew(p_game uuid,p_round uuid,p_number int)
returns table(seat int,captain uuid,participant_id uuid) language sql stable set search_path = '' as $$
  select c.seat,c.captain,c.captain from game25_private.mutiny_captains c where c.game_id=p_game and c.round_no=p_number
  union all
  select c.seat,c.captain,v.participant_id from game25_private.mutiny_captains c
  join game25_private.mutiny_choices v on v.game_id=c.game_id and v.round_id=p_round and v.kind='recruit' and v.value=c.captain::text
  where c.game_id=p_game and c.round_no=p_number
$$;

create function game25_private.mutiny_fleet(p_game uuid,p_round uuid,p_number int)
returns table(seat int,captain uuid,expedition text,minimum int,treasure int,crew_size int) language sql stable set search_path = '' as $$
  select c.seat,c.captain,e.code,e.minimum,e.treasure,count(*)::int
  from game25_private.mutiny_crew(p_game,p_round,p_number) c
  left join game25_private.mutiny_choices v on v.game_id=p_game and v.round_id=p_round and v.participant_id=c.captain and v.kind='expedition'
  left join game25_private.mutiny_expeditions() e on e.code=v.value
  group by c.seat,c.captain,e.code,e.minimum,e.treasure
$$;

create function game25_private.mutiny_kind(p_phase text) returns text language sql immutable set search_path = '' as $$
  select case p_phase when 'mutiny_expedition' then 'expedition' when 'mutiny_recruit' then 'recruit' when 'mutiny_vote' then 'vote' end
$$;

create function game25_private.mutiny_cards(p_game uuid,p_actor uuid,p_except uuid default null)
returns int language sql stable set search_path = '' as $$
  select 2-count(*)::int from game25_private.mutiny_choices
    where game_id=p_game and participant_id=p_actor and kind='vote' and value='mutiny' and round_id is distinct from p_except
$$;

create function game25_private.mutiny_eligible(p_game uuid,p_round uuid,p_number int,p_kind text)
returns table(participant_id uuid) language sql stable set search_path = '' as $$
  select c.captain from game25_private.mutiny_captains c
    where p_kind='expedition' and c.game_id=p_game and c.round_no=p_number
  union all
  select r.participant_id from game25_private.game_roster r
    where p_kind='recruit' and r.game_id=p_game and not exists (
      select 1 from game25_private.mutiny_captains c where c.game_id=p_game and c.round_no=p_number and c.captain=r.participant_id
    )
  union all
  select m.participant_id from game25_private.mutiny_crew(p_game,p_round,p_number) m
  join game25_private.mutiny_fleet(p_game,p_round,p_number) f on m.seat=f.seat
    where p_kind='vote' and m.participant_id<>m.captain and f.crew_size>=f.minimum
      and game25_private.mutiny_cards(p_game,m.participant_id,p_round)>0
$$;

create function game25_private.mutiny_pending(p_game uuid,p_round uuid,p_number int,p_kind text)
returns table(participant_id uuid) language sql stable set search_path = '' as $$
  select e.participant_id from game25_private.mutiny_eligible(p_game,p_round,p_number,p_kind) e
  where not exists (select 1 from game25_private.mutiny_choices v
    where v.game_id=p_game and v.round_id=p_round and v.participant_id=e.participant_id and v.kind=p_kind)
$$;

-- Every write goes through the same eligibility and history checks under the tournament lock.
create function game25_private.mutiny_record(p_game uuid,p_round uuid,p_number int,p_kind text,p_actor uuid,p_value text)
returns text language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from game25_private.mutiny_choices
    where game_id=p_game and round_id=p_round and participant_id=p_actor and kind=p_kind)
  then return 'already_decided'; end if;
  if not exists (select 1 from game25_private.mutiny_eligible(p_game,p_round,p_number,p_kind) e where e.participant_id=p_actor)
  then return 'not_eligible'; end if;
  if p_value is null or not coalesce(case p_kind
    when 'expedition' then exists(select 1 from game25_private.mutiny_expeditions() where code=p_value)
    when 'recruit' then exists(select 1 from game25_private.mutiny_captains where game_id=p_game and round_no=p_number and captain::text=p_value)
    when 'vote' then p_value in ('loyal','mutiny')
  end,false) then return 'invalid_choice'; end if;
  insert into game25_private.mutiny_choices values (p_game,p_round,p_actor,p_kind,p_value);
  return null;
end;
$$;

-- Integer units are exact because 360360 is divisible by every possible crew size.
create function game25_private.mutiny_award(p_treasure int,p_size int,p_rebels int,p_rebel boolean,p_sailed boolean)
returns bigint language sql immutable set search_path = '' as $$
  select case when not p_sailed then 0
    when 2*p_rebels>p_size then case when p_rebel then 360360::bigint*p_treasure/p_rebels else 0 end
    when p_rebel then 0 else 360360::bigint*p_treasure/p_size end
$$;

-- Before results, public ships expose no votes. Before crew reveal, they expose no crew counts.
create function game25_private.mutiny_ships(p_game uuid,p_round uuid,p_number int,p_show_expeditions boolean,p_show_crew boolean,p_show_results boolean)
returns jsonb language sql stable set search_path = '' as $$
  with fleet as (select * from game25_private.mutiny_fleet(p_game,p_round,p_number)), crew as (
    select m.*,p.name,coalesce(v.value='mutiny',false) as rebel
    from game25_private.mutiny_crew(p_game,p_round,p_number) m
    join game25_private.participants p on p.id=m.participant_id
    left join game25_private.mutiny_choices v on p_show_results and v.game_id=p_game and v.round_id=p_round
      and v.participant_id=m.participant_id and v.kind='vote'
  ), tally as (select seat,count(*) filter(where rebel)::int as rebels from crew group by seat)
  select coalesce(jsonb_agg(jsonb_build_object('captain',f.captain,'name',p.name,'seat',f.seat,
    'expedition',case when p_show_expeditions then f.expedition end,
    'sailed',case when p_show_crew then f.crew_size>=f.minimum end,
    'threshold',case when p_show_crew and f.crew_size>=f.minimum then f.crew_size/2+1 end,
    'shareUnits',case when p_show_crew and f.crew_size>=f.minimum then 360360::bigint*f.treasure/f.crew_size end,
    'outcome',case when p_show_results then case when f.crew_size<f.minimum then 'stranded'
      when t.rebels=0 then 'loyal' when 2*t.rebels>f.crew_size then 'seized' else 'defended' end end,
    'crew',case when p_show_crew then (
      select jsonb_agg(jsonb_build_object('id',c.participant_id,'name',c.name,
        'decision',case when p_show_results and f.crew_size>=f.minimum and c.participant_id<>f.captain
          then case when c.rebel then 'mutiny' else 'loyal' end end,
        'units',case when p_show_results then game25_private.mutiny_award(f.treasure,f.crew_size,t.rebels,c.rebel,f.crew_size>=f.minimum) end)
      order by (c.participant_id=f.captain) desc,c.name,c.participant_id) from crew c where c.seat=f.seat
    ) end) order by f.seat),'[]'::jsonb)
  from fleet f join tally t on t.seat=f.seat join game25_private.participants p on p.id=f.captain
$$;

create function game25_private.mutiny_results(p_game uuid)
returns table(participant_id uuid,units bigint,seized int,largest bigint,stranded int)
language sql stable set search_path = '' as $$
  with plunder as (
    select (sailor->>'id')::uuid as id,(sailor->>'units')::bigint as points,ship->>'outcome' as outcome,sailor->>'decision' as decision
    from game25_private.game_rounds r cross join lateral jsonb_array_elements(r.result->'ships') ship
    cross join lateral jsonb_array_elements(ship->'crew') sailor where r.game_id=p_game and r.revealed_at is not null
  )
  select id,sum(points)::bigint,count(*) filter(where outcome='seized' and decision='mutiny')::int,max(points),
    count(*) filter(where outcome='stranded')::int from plunder group by id
$$;

create function game25_private.mutiny_records(p_game uuid) returns jsonb language sql stable set search_path = '' as $$
  with scores as (select * from game25_private.mutiny_results(p_game)), results as (
    select p.name,k.metric,k.value from scores s join game25_private.participants p on p.id=s.participant_id
    cross join lateral (values('traitor',s.seized::bigint),('pirate',s.largest),('cursed',s.stranded::bigint)) k(metric,value)
  ), winners as (select metric,max(value) as value from results group by metric)
  select jsonb_object_agg(metric,jsonb_build_object('value',value,'people',coalesce((
    select jsonb_agg(name order by name) from results r where r.metric=w.metric and r.value=w.value and w.value>0
  ),'[]'::jsonb))) from winners w
$$;

create function game25_private.mutiny_stage(p_game uuid,p_round uuid,p_phase text,p_seconds int,p_at timestamptz)
returns void language plpgsql set search_path = '' as $$
begin
  if game25_private.mutiny_kind(p_phase) is not null then
    update game25_private.game_rounds set result=jsonb_build_object('openedAt',p_at) where id=p_round;
  end if;
  perform game25_private.set_auto_phase(p_game,p_phase,p_seconds,p_at);
end;
$$;

create function game25_private.mutiny_advance(p_game uuid,p_at timestamptz) returns void
language plpgsql set search_path = '' as $$
declare g game25_private.game_instances; r uuid; v_new text; v_timer text; v_kind text; v_number int;
begin
  select * into strict g from game25_private.game_instances where id=p_game and module_code='mutiny';
  select id into r from game25_private.game_rounds where game_id=p_game and number=g.round_no;
  v_kind:=game25_private.mutiny_kind(g.phase);
  if v_kind is not null and exists (select 1 from game25_private.mutiny_pending(p_game,r,g.round_no,v_kind)) then
    raise exception 'missing mutiny choices';
  end if;

  if g.phase='rules' or (g.phase='revealed' and g.round_no<5) then
    v_number:=case when g.phase='rules' then 1 else g.round_no+1 end;
    insert into game25_private.game_rounds(game_id,number) values(p_game,v_number) returning id into r;
    update game25_private.game_instances set round_no=v_number where id=p_game;
    perform game25_private.mutiny_stage(p_game,r,'mutiny_expedition',(g.config->>'expeditionSeconds')::int,p_at);
    return;
  end if;

  case g.phase
    when 'mutiny_expedition' then v_new:='mutiny_recruit'; v_timer:='recruitSeconds';
    when 'mutiny_recruit' then v_new:='mutiny_crews'; v_timer:='crewsSeconds';
    when 'mutiny_crews' then
      if exists (select 1 from game25_private.mutiny_eligible(p_game,r,g.round_no,'vote')) then
        v_new:='mutiny_vote'; v_timer:='mutinySeconds';
      else
        v_new:='revealed'; v_timer:='resultSeconds';
      end if;
    when 'mutiny_vote' then v_new:='revealed'; v_timer:='resultSeconds';
    when 'revealed' then
      update game25_private.game_instances set phase='mutiny_summary',timer_end=null,timer_remaining_ms=0,paused=false where id=p_game;
      return;
    when 'completed' then
      update game25_private.game_instances set timer_end=null,timer_remaining_ms=0,paused=false where id=p_game;
      update game25_private.tournaments set current_game_id=null,show_ranking=true where id=g.tournament_id;
      return;
    else raise exception 'invalid mutiny phase';
  end case;

  if v_new='revealed' then
    update game25_private.game_rounds set result=jsonb_build_object('ships',game25_private.mutiny_ships(p_game,r,g.round_no,true,true,true)),
      revealed_at=p_at where id=r;
    if g.round_no=5 then
      insert into game25_private.score_ledger(game_id,participant_id,score,place,units)
      select p_game,participant_id,units,place,game25_private.placement_units(n,place,place+tied-1)
      from (
        select participant_id,units,rank() over(order by units desc) as place,
          count(*) over (partition by units) as tied,count(*) over() as n
        from game25_private.mutiny_results(p_game)
      ) scored on conflict(game_id,participant_id) do nothing;
    end if;
  end if;
  perform game25_private.mutiny_stage(p_game,r,v_new,(g.config->>v_timer)::int,p_at);
end;
$$;

create function public.game25_mutiny_decide(p_tournament uuid,p_game uuid,p_round uuid,p_request uuid,p_kind text,p_value text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t game25_private.tournaments; g game25_private.game_instances; v_actor uuid; v_hash bytea; v_previous bytea; v_error text;
begin
  if not game25_private.is_anonymous() then return jsonb_build_object('error','forbidden'); end if;
  if p_request is null or p_kind is null or length(p_kind)>12 or p_value is null or length(p_value)>36 then
    return jsonb_build_object('error','invalid_request');
  end if;
  select * into t from game25_private.tournaments where id=p_tournament for update;
  select participant_id into v_actor from game25_private.player_sessions
    where tournament_id=p_tournament and user_id=auth.uid() and revoked_at is null;
  if not found or t.archived_at is not null then return jsonb_build_object('error','forbidden'); end if;
  v_hash:=game25_private.code_hash(jsonb_build_array('mutiny',p_game,p_round,p_kind,p_value)::text);
  select fingerprint into v_previous from game25_private.requests where tournament_id=p_tournament
    and actor_id=auth.uid() and request_id=p_request;
  if found then
    return case when v_hash=v_previous then jsonb_build_object('ok',true) else jsonb_build_object('error','invalid_request') end;
  end if;
  select * into g from game25_private.game_instances where id=t.current_game_id;
  if t.status<>'in_progress' or g.id is distinct from p_game or g.module_code<>'mutiny' or game25_private.mutiny_kind(g.phase) is distinct from p_kind
    or not exists(select 1 from game25_private.game_rounds where id=p_round and game_id=p_game and number=g.round_no)
  then return jsonb_build_object('error','invalid_phase'); end if;
  if g.paused then return jsonb_build_object('error','game_paused'); end if;
  v_error:=game25_private.mutiny_record(p_game,p_round,g.round_no,p_kind,v_actor,p_value);
  if v_error is not null then return jsonb_build_object('error',v_error); end if;
  insert into game25_private.requests(tournament_id,actor_id,request_id,fingerprint) values(p_tournament,auth.uid(),p_request,v_hash);
  if not exists(select 1 from game25_private.mutiny_pending(p_game,p_round,g.round_no,p_kind)) then
    perform game25_private.mutiny_advance(p_game,clock_timestamp());
    perform game25_private.auto_event(p_tournament,p_game,'auto_advance',null,null);
  end if;
  perform game25_private.bump(p_tournament);
  return jsonb_build_object('ok',true);
end;
$$;

create function game25_private.mutiny_bots(p_game uuid,p_round uuid,p_number int,p_kind text,p_at timestamptz)
returns boolean language plpgsql set search_path = '' as $$
declare bot record; v_opened timestamptz; v_value text; v_size int; v_changed boolean:=false;
begin
  if not exists (
    select 1 from game25_private.game_instances g join game25_private.tournaments t on t.id=g.tournament_id
    where g.id=p_game and t.current_game_id=g.id and t.is_test and t.archived_at is null and not g.paused
  ) then return false; end if;
  select (result->>'openedAt')::timestamptz into v_opened from game25_private.game_rounds where id=p_round and game_id=p_game;
  for bot in select e.participant_id,(hashtext(e.participant_id::text) & 2147483647) as seed
    from game25_private.mutiny_pending(p_game,p_round,p_number,p_kind) e
    join game25_private.participants p on p.id=e.participant_id and p.is_bot
  loop
    if v_opened+(1+bot.seed%5)*interval '1 second'>p_at then continue; end if;
    case p_kind
      when 'expedition' then
        v_value:=case bot.seed%6 when 0 then 'safe' when 1 then 'cursed' when 2 then 'treasure'
          when 3 then 'safe' when 4 then 'treasure' else (array['safe','treasure','cursed'])[1+(p_number%3)] end;
      when 'recruit' then
        -- Only published expedition information is used. Current crew sizes are private here.
        select f.captain::text into strict v_value from game25_private.mutiny_captains f
        join game25_private.mutiny_choices c on c.game_id=f.game_id and c.round_id=p_round and c.participant_id=f.captain and c.kind='expedition'
        join game25_private.mutiny_expeditions() e on e.code=c.value
        where f.game_id=p_game and f.round_no=p_number
        order by case bot.seed%6
          when 0 then -e.minimum*2+random()
          when 1 then e.treasure+random()
          when 2 then -abs(e.minimum-5)*2+random()
          when 3 then random()
          when 4 then e.treasure::numeric/e.minimum+random()*3
          else -abs(e.minimum-5)*3-f.seat*0.1
        end desc limit 1;
      when 'vote' then
        -- Crew membership and size are already public. The bot never reads other votes or card balances.
        select crew_size into strict v_size from game25_private.mutiny_fleet(p_game,p_round,p_number) f
        join game25_private.mutiny_crew(p_game,p_round,p_number) c using(seat)
        where c.participant_id=bot.participant_id;
        v_value:=case when case bot.seed%6 when 0 then false when 1 then random()<0.58
          when 2 then p_number>=4 and random()<0.70 when 3 then v_size<=5 and random()<0.55
          when 4 then random()<0.28 else v_size>=5 and p_number in (2,4,5) end then 'mutiny' else 'loyal' end;
    end case;
    if game25_private.mutiny_record(p_game,p_round,p_number,p_kind,bot.participant_id,v_value) is null then v_changed:=true; end if;
  end loop;
  return v_changed;
end;
$$;

create function game25_private.mutiny_tick(p_game uuid,p_at timestamptz) returns boolean language plpgsql set search_path = '' as $$
declare g game25_private.game_instances; r uuid; v_kind text; v_changed boolean:=false;
begin
  select * into strict g from game25_private.game_instances where id=p_game;
  if g.timer_end is null or g.paused or not g.config_locked then return false; end if;
  v_kind:=game25_private.mutiny_kind(g.phase);
  if v_kind is not null then
    select id into strict r from game25_private.game_rounds where game_id=p_game and number=g.round_no;
    v_changed:=game25_private.mutiny_bots(p_game,r,g.round_no,v_kind,p_at);
  end if;
  if (v_kind is null and g.timer_end<=p_at) or (v_kind is not null and not exists(
    select 1 from game25_private.mutiny_pending(p_game,r,g.round_no,v_kind)
  )) then
    perform game25_private.mutiny_advance(p_game,p_at);
    perform game25_private.auto_event(g.tournament_id,p_game,'auto_advance',null,null);
    v_changed:=true;
  end if;
  if v_changed then perform game25_private.bump(g.tournament_id); end if;
  return v_changed;
end;
$$;

create function game25_private.mutiny_projection(p_game uuid,p_admin boolean,p_player uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare g game25_private.game_instances; r game25_private.game_rounds; v_kind text; v_ships jsonb;
  v_own jsonb; v_history jsonb; v_standings jsonb; v_records jsonb; v_eligible int:=0; v_pending int:=0;
  v_can_decide boolean:=false; v_choice text; v_captain boolean; v_ship uuid;
begin
  select * into strict g from game25_private.game_instances where id=p_game;
  select * into r from game25_private.game_rounds where game_id=p_game and number=g.round_no;
  v_kind:=game25_private.mutiny_kind(g.phase);
  if v_kind is not null then
    select count(*) into v_eligible from game25_private.mutiny_eligible(p_game,r.id,g.round_no,v_kind);
    select count(*) into v_pending from game25_private.mutiny_pending(p_game,r.id,g.round_no,v_kind);
  end if;
  if r.id is not null then
    v_ships:=case when r.revealed_at is not null then r.result->'ships' else game25_private.mutiny_ships(
      p_game,r.id,g.round_no,g.phase in ('mutiny_recruit','mutiny_crews','mutiny_vote'),g.phase in ('mutiny_crews','mutiny_vote'),false) end;
  end if;
  if exists(select 1 from game25_private.game_roster where game_id=p_game and participant_id=p_player) then
    v_captain:=exists(select 1 from game25_private.mutiny_captains where game_id=p_game and round_no=g.round_no and captain=p_player);
    select captain into v_ship from game25_private.mutiny_crew(p_game,r.id,g.round_no) where participant_id=p_player;
    if v_kind is not null then
      select value into v_choice from game25_private.mutiny_choices
        where game_id=p_game and round_id=r.id and participant_id=p_player and kind=v_kind;
      v_can_decide:=exists(select 1 from game25_private.mutiny_pending(p_game,r.id,g.round_no,v_kind) where participant_id=p_player);
    end if;
    v_own:=jsonb_build_object('captain',v_captain,'ship',v_ship,'cards',game25_private.mutiny_cards(p_game,p_player),
      'choice',v_choice,'canDecide',v_can_decide);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('number',number,'ships',result->'ships') order by number),'[]') into v_history
    from game25_private.game_rounds where game_id=p_game and revealed_at is not null;
  if g.phase in ('mutiny_summary','completed') then
    select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'scoreUnits',l.score,'place',l.place,
      'rankingUnits',case when g.phase='completed' then l.units end) order by l.place,p.name,p.id) into v_standings
    from game25_private.score_ledger l join game25_private.participants p on p.id=l.participant_id where l.game_id=p_game;
    v_records:=game25_private.mutiny_records(p_game);
  end if;
  return jsonb_build_object('id',g.id,'key','mutiny','rulesVersion',g.rules_version,'config',
    case when p_admin and not g.config_locked then g.config else g.config - 'testerId' - 'captainRound' end,
    'configLocked',g.config_locked,'phase',g.phase,'automatic',g.automatic,'paused',g.paused,'timerEnd',g.timer_end,
    'timerRemainingMs',g.timer_remaining_ms,'reason',g.reason,'trialPlayed',false,'canVote',v_can_decide,
    'yourVoted',v_choice is not null,'readiness',null,
    'round',case when r.id is not null then jsonb_build_object('id',r.id,'number',g.round_no,'submitted',v_eligible-v_pending,'eligible',v_eligible) end,
    'rounds','[]'::jsonb,'standings',null,'mutiny',jsonb_build_object(
      'ships',coalesce(v_ships,'[]'::jsonb),'own',v_own,'history',v_history,'standings',v_standings,'records',v_records));
end;
$$;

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
    if p_action = 'prepare' and p_options->>'module' in ('market','dictator','race','mutiny') and p_options->>'mode' = 'manual' then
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
      if v_game.module_code = 'mutiny' then
        v_result := game25_private.mutiny_config(p_tournament,p_options,v_room.is_test,p_action='fast_profile',v_game.config);
        if v_result ? 'error' then return v_result; end if;
      elsif v_game.module_code = 'race' then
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
      if v_game.module_code = 'mutiny' then
        if p_action='begin_trial' then return jsonb_build_object('error','invalid_phase'); end if;
        v_result:=game25_private.mutiny_config(p_tournament,v_game.config,v_room.is_test,false,v_game.config);
        if v_result ? 'error' then return v_result; end if;
      end if;
      if v_game.module_code = 'race' and p_action = 'begin_trial' then return jsonb_build_object('error','invalid_phase'); end if;
      insert into game25_private.game_roster (game_id, tournament_id, participant_id)
        select p_game, p_tournament, id from game25_private.participants where tournament_id = p_tournament and withdrawn_at is null;
      if v_game.module_code = 'mutiny' then perform game25_private.mutiny_deal(p_game,v_room.is_test,v_game.config); end if;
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
      if game25_private.mutiny_kind(v_game.phase) is not null then return jsonb_build_object('error','missing_decisions'); end if;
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
          'race_allies','race_positions','race_points','race_reveal','race_results','race_highlights','mutiny_crews'
        ) then return jsonb_build_object('error','invalid_reason'); end if;
        v_reason := 'Test rozgrywki';
      end if;
      if v_game.module_code = 'dictator' then
        perform game25_private.dict_advance(p_game,v_now);
        perform game25_private.auto_event(p_tournament,p_game,p_action,auth.uid(),v_reason);
      elsif v_game.module_code = 'mutiny' then
        perform game25_private.mutiny_advance(p_game,v_now);
        perform game25_private.auto_event(p_tournament,p_game,p_action,auth.uid(),v_reason);
      elsif v_game.module_code = 'race' then
        if v_game.phase = 'voting' then return jsonb_build_object('error','missing_moves'); end if;
        perform game25_private.race_advance(p_game,v_now);
        perform game25_private.auto_event(p_tournament,p_game,p_action,auth.uid(),v_reason);
      else perform game25_private.advance_auto_phase(p_tournament, p_game, v_now, auth.uid(), v_reason); end if;
    when 'finish_mutiny_summary' then
      if v_game.module_code<>'mutiny' or v_game.phase<>'mutiny_summary' then return jsonb_build_object('error','invalid_phase'); end if;
      perform game25_private.set_auto_phase(p_game,'completed',(v_game.config->>'standingsSeconds')::int,v_now);
    when 'finish_race_summary' then
      if v_game.module_code <> 'race' or v_game.phase <> 'race_summary' then return jsonb_build_object('error','invalid_phase'); end if;
      perform game25_private.set_auto_phase(p_game,'completed',(v_game.config->>'standingsSeconds')::int,v_now);
    when 'finish_dictator_summary' then
      if v_game.module_code <> 'dictator' or v_game.rules_version < 3 or v_game.phase <> 'dict_summary' then
        return jsonb_build_object('error','invalid_phase');
      end if;
      perform game25_private.dict_phase(p_game,'completed','standingsSeconds',v_now);
    when 'finish_game' then
      if v_game.module_code in ('dictator','race','mutiny') then return jsonb_build_object('error','invalid_phase'); end if;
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
      if v_game.module_code in ('race','mutiny') and exists (select 1 from game25_private.score_ledger where game_id=p_game) then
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

create or replace function game25_private.run_automation() returns integer
language plpgsql set search_path = '' as $$
declare
  v_room game25_private.tournaments;
  v_game game25_private.game_instances;
  v_round uuid;
  v_now timestamptz;
  v_changed integer := 0;
  v_bots integer;
  v_ready boolean;
  v_failed boolean := false;
begin
  if not pg_try_advisory_xact_lock(252025, 1) then return 0; end if;

  for v_room in
    select t.* from game25_private.tournaments t join game25_private.game_instances g on g.id = t.current_game_id
    where t.status = 'in_progress' and t.archived_at is null and not g.paused and (
      (g.module_code = 'dictator' and g.config_locked and g.timer_end is not null)
      or (g.module_code = 'race' and g.config_locked and g.timer_end is not null and
        (g.phase<>'voting' and g.timer_end <= clock_timestamp() or g.phase='voting' and t.is_test))
      or (g.module_code='mutiny' and g.config_locked and g.timer_end is not null and
        (game25_private.mutiny_kind(g.phase) is null and g.timer_end<=clock_timestamp()
          or game25_private.mutiny_kind(g.phase) is not null and t.is_test))
      or (g.module_code not in ('dictator','race','mutiny') and (
      (g.automatic and g.timer_end is not null and (
        (g.phase not in ('voting', 'reward') and g.timer_end <= clock_timestamp())
        or (g.phase in ('voting', 'reward') and game25_private.phase_ready(g.id))
      ))
      or (t.is_test and g.module_code = 'market' and g.phase in ('negotiation', 'voting', 'reward'))
      or (t.is_test and g.module_code = 'minority' and g.phase = 'voting' and exists (
        select 1 from game25_private.game_rounds r join game25_private.bot_jobs b on b.round_id = r.id and b.game_id = r.game_id
        where r.game_id = g.id and r.number = g.round_no and b.completed_at is null and b.suspended_at is null
          and b.due_at <= clock_timestamp()
      )))
      ))
    order by coalesce(g.timer_end, 'infinity'::timestamptz), t.id limit 50 for update of t skip locked
  loop
    begin
      select * into strict v_game from game25_private.game_instances where id = v_room.current_game_id;
      if v_game.paused then continue; end if;
      v_now := clock_timestamp();
      v_bots := 0;
      v_ready := false;

      if v_game.automatic and v_game.phase = 'negotiation'
        and v_now >= v_game.timer_end + interval '30 seconds' then
        update game25_private.game_instances set paused = true, timer_end = null,
          timer_remaining_ms = 1000 * (v_game.config->>'negotiationSeconds')::integer
          where id = v_game.id;
        perform game25_private.auto_event(v_room.id, v_game.id, 'automation_pause', null,
          'Po wznowieniu serwera administrator może ponownie uruchomić czas tej fazy.');
        perform game25_private.bump(v_room.id);
        v_changed := v_changed + 1;
        continue;
      end if;

      if v_game.module_code='mutiny' then
        if game25_private.mutiny_tick(v_game.id,v_now) then v_changed := v_changed + 1; end if;
        continue;
      end if;
      if v_game.module_code = 'race' then
        if game25_private.race_tick(v_game.id,v_now) then v_changed := v_changed + 1; end if;
        continue;
      end if;
      if v_game.module_code = 'dictator' then
        if game25_private.dict_tick(v_game.id,v_now) then v_changed := v_changed + 1; end if;
        continue;
      end if;

      if v_room.is_test and v_game.module_code = 'market' then
        v_bots := game25_private.market_bots(v_room.id, v_game.id, v_now);
      elsif v_room.is_test and v_game.phase = 'voting' then
        select id into v_round from game25_private.game_rounds where game_id = v_game.id and number = v_game.round_no;
        v_bots := game25_private.process_bot_jobs(v_room.id, v_game.id, v_round, v_now);
      end if;
      if v_game.phase in ('voting', 'reward') then v_ready := game25_private.phase_ready(v_game.id); end if;

      if v_game.automatic and v_game.timer_end is not null and (
        v_ready or (v_game.phase not in ('voting', 'reward') and v_game.timer_end <= v_now)) then
        perform game25_private.advance_auto_phase(v_room.id, v_game.id, v_now, null, null);
        perform game25_private.bump(v_room.id);
        v_changed := v_changed + 1;
      elsif v_bots > 0 then
        perform game25_private.bump(v_room.id);
      end if;
    exception when others then
      v_failed := true;
      insert into game25_private.automation_errors (tournament_id, occurred_at, error_code)
      values (v_room.id, clock_timestamp(), sqlstate)
      on conflict (tournament_id) do update set occurred_at = excluded.occurred_at, error_code = excluded.error_code;
      raise warning 'GAME25 automation failed for tournament % [%]', v_room.id, sqlstate;
    end;
  end loop;

  v_now := clock_timestamp();
  update game25_private.automation_health set last_tick_at = v_now,
    last_success_at = case when v_failed then last_success_at else v_now end
  where singleton and (last_tick_at is null or last_tick_at < v_now - interval '5 seconds'
    or (not v_failed and (last_success_at is null or last_success_at < v_now - interval '5 seconds')));
  return v_changed;
end;
$$;

create or replace function game25_private.engine_game(p_game uuid,p_admin boolean,p_player uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare v_result jsonb; v_module text;
begin
  select module_code into v_module from game25_private.game_instances where id=p_game;
  if v_module='market' then return game25_private.market_game(p_game,p_player); end if;
  if v_module='mutiny' then return game25_private.mutiny_projection(p_game,p_admin,p_player); end if;
  if v_module='race' then return game25_private.race_projection(p_game,p_player); end if;
  if v_module='dictator' then return game25_private.dict_projection(p_game,p_admin,p_player); end if;
  v_result := game25_private.minority_game_projection(p_game,p_admin,p_player);
  if v_result->>'phase' in ('voting','closed') then
    return v_result || jsonb_build_object('readiness',game25_private.readiness_projection(p_game));
  end if;
  return v_result;
end;
$$;

revoke all on function game25_private.mutiny_expeditions(),game25_private.mutiny_config(uuid,jsonb,boolean,boolean,jsonb),
  game25_private.mutiny_deal(uuid,boolean,jsonb),game25_private.mutiny_crew(uuid,uuid,int),game25_private.mutiny_fleet(uuid,uuid,int),
  game25_private.mutiny_kind(text),game25_private.mutiny_cards(uuid,uuid,uuid),game25_private.mutiny_eligible(uuid,uuid,int,text),
  game25_private.mutiny_pending(uuid,uuid,int,text),game25_private.mutiny_record(uuid,uuid,int,text,uuid,text),
  game25_private.mutiny_award(int,int,int,boolean,boolean),game25_private.mutiny_ships(uuid,uuid,int,boolean,boolean,boolean),
  game25_private.mutiny_results(uuid),game25_private.mutiny_records(uuid),game25_private.mutiny_stage(uuid,uuid,text,int,timestamptz),
  game25_private.mutiny_advance(uuid,timestamptz),game25_private.mutiny_bots(uuid,uuid,int,text,timestamptz),
  game25_private.mutiny_tick(uuid,timestamptz),game25_private.mutiny_projection(uuid,boolean,uuid),
  public.game25_mutiny_decide(uuid,uuid,uuid,uuid,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.game25_mutiny_decide(uuid,uuid,uuid,uuid,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
