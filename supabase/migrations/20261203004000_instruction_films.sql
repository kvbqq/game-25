begin;

create table game25_private.film_catalog (
  module_code text primary key check (module_code in ('minority','market','dictator','race','mutiny')),
  object_name text not null check (object_name ~ '^[a-z]+-[0-9a-f]{64}\.mp4$'),
  duration_ms integer not null check (duration_ms between 1000 and 3600000)
);
create table game25_private.film_sessions (
  tournament_id uuid primary key references game25_private.tournaments(id) on delete cascade,
  enabled boolean not null default true,
  game_id uuid references game25_private.game_instances(id) on delete set null,
  object_name text, duration_ms integer, start_action text,
  state text, position_ms integer not null default 0, changed_at timestamptz not null default now()
);
alter table game25_private.film_catalog enable row level security;
alter table game25_private.film_sessions enable row level security;
revoke all on game25_private.film_catalog, game25_private.film_sessions from public, anon, authenticated, service_role;

-- Preserve 039's exact projection and access checks. Only the operator and TV need media paths.
alter function public.game25_engine_snapshot(uuid) set schema game25_private;
alter function game25_private.game25_engine_snapshot(uuid) rename to snapshot_before_films;
revoke all on function game25_private.snapshot_before_films(uuid) from public, anon, authenticated, service_role;
create function public.game25_engine_snapshot(p_tournament uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s jsonb := game25_private.snapshot_before_films(p_tournament);
  f game25_private.film_sessions;
  privileged boolean;
  catalog jsonb;
  playing boolean;
begin
  if s ? 'error' or coalesce((s#>>'{game,configLocked}')::boolean,false)
    or s->>'finale' is not null then return s; end if;
  select * into f from game25_private.film_sessions where tournament_id=p_tournament;
  privileged := s->>'automationReady' is not null or exists(select 1 from game25_private.display_sessions
    where tournament_id=p_tournament and user_id=auth.uid());
  playing := f.game_id::text=s#>>'{game,id}' and s#>>'{game,phase}'='rules';
  if privileged then
    select jsonb_object_agg(module_code,jsonb_build_object('path',object_name,'duration',duration_ms))
      into catalog from game25_private.film_catalog;
  end if;
  return s || jsonb_build_object('filmsEnabled',coalesce(f.enabled,true),'films',catalog,
    'filmPending',coalesce(f.enabled,true) and s#>>'{game,phase}'='rules' and s#>>'{game,automatic}'='true'
      and exists(select 1 from game25_private.film_catalog where module_code=s#>>'{game,key}'),
    'film',case when playing then jsonb_build_object('state',f.state,'offset',f.position_ms,
      'at',f.changed_at,'duration',f.duration_ms,'path',case when privileged then f.object_name end) end);
end;
$$;

-- Reuse just the validated automatic start branch from 035, without changing that RPC,
-- impersonating the owner, granting TV admin rights or maintaining another set of deal rules.
do $migration$
declare
  body text := replace(pg_get_functiondef('public.game25_engine_change(uuid,uuid,integer,uuid,text,jsonb)'::regprocedure),chr(13),'');
  branch text;
begin
  branch := split_part(split_part(body, 'when ''begin_game'', ''begin_trial'' then',2),'when ''pause'' then',1);
  if strpos(branch,'perform game25_private.set_auto_phase(p_game, ''rules''')=0
    or strpos(branch,'game25_private.mutiny_deal')=0 or strpos(branch,'auth.uid')>0 then
    raise exception 'Unexpected automatic start definition';
  end if;
  execute $definition$
    create function game25_private.start_after_film(v_room game25_private.tournaments,
      v_game game25_private.game_instances,p_action text) returns jsonb
    language plpgsql set search_path = '' as $start$
    declare
      p_tournament uuid := v_room.id;
      p_game uuid := v_game.id;
      v_result jsonb;
      v_players integer;
      v_now timestamptz := clock_timestamp();
    begin
  $definition$ || branch || $definition$
      perform game25_private.auto_event(p_tournament,p_game,p_action,v_room.owner_id,null);
      return jsonb_build_object('ok',true);
    end;
    $start$;
  $definition$;
end;
$migration$;
revoke all on function game25_private.start_after_film(game25_private.tournaments,game25_private.game_instances,text)
  from public, anon, authenticated, service_role;

create function public.game25_film(p_tournament uuid,p_game uuid,p_version integer,p_action text,p_ms integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r game25_private.tournaments;
  g game25_private.game_instances;
  f game25_private.film_sessions;
  c game25_private.film_catalog;
  owner_access boolean;
  tv_access boolean;
  elapsed integer;
  result jsonb;
  t timestamptz;
begin
  if p_action is null then return jsonb_build_object('error','invalid_request'); end if;
  owner_access := game25_private.is_admin() and exists(select 1 from game25_private.tournaments
    where id=p_tournament and owner_id=auth.uid());
  tv_access := game25_private.is_anonymous() and exists(select 1 from game25_private.display_sessions
    where tournament_id=p_tournament and user_id=auth.uid());
  if not coalesce(case when p_action in ('playing','blocked','buffering','failed','ended') then tv_access
      else owner_access end,false) then return jsonb_build_object('error','forbidden'); end if;
  select * into r from game25_private.tournaments where id=p_tournament for update;
  if not found or r.status not in ('lobby','in_progress') or r.engine_version is distinct from p_version
    or r.current_game_id is distinct from p_game then return jsonb_build_object('error','state_changed'); end if;
  select * into g from game25_private.game_instances where id=p_game;
  select * into f from game25_private.film_sessions where tournament_id=p_tournament;
  t := clock_timestamp();
  if p_action in ('enable','disable') then
    if f.game_id=p_game and g.phase='rules' and not g.config_locked then return jsonb_build_object('error','invalid_phase'); end if;
    insert into game25_private.film_sessions(tournament_id,enabled) values(p_tournament,p_action='enable')
      on conflict(tournament_id) do update set enabled=excluded.enabled;
  elsif r.status<>'in_progress' or g.id is null or not g.automatic or g.phase<>'rules' or g.config_locked or g.timer_end is not null then
    return jsonb_build_object('error','invalid_phase');
  elsif p_action in ('begin_game','begin_trial') then
    if f.game_id=g.id or (p_action='begin_trial' and g.module_code not in ('minority','market')) then
      return jsonb_build_object('error','invalid_phase'); end if;
    select * into c from game25_private.film_catalog where module_code=g.module_code;
    if not found or f.enabled=false then
      return public.game25_engine_change(p_tournament,p_game,p_version,gen_random_uuid(),p_action,'{}'::jsonb);
    end if;
    if not game25_private.automation_ready() then return jsonb_build_object('error','automation_unavailable'); end if;
    insert into game25_private.film_sessions(tournament_id,game_id,object_name,duration_ms,start_action,state,changed_at)
      values(p_tournament,p_game,c.object_name,c.duration_ms,p_action,'loading',t)
      on conflict(tournament_id) do update set game_id=p_game,object_name=c.object_name,duration_ms=c.duration_ms,
        start_action=p_action,state='loading',position_ms=0,changed_at=t;
  elsif f.game_id is distinct from p_game then return jsonb_build_object('error','invalid_phase');
  else
    elapsed := least(f.duration_ms,f.position_ms+case when f.state='playing'
      then greatest(0,floor(extract(epoch from (t-f.changed_at))*1000))::bigint else 0 end);
    if p_action in ('skip','ended') then
      if p_action='ended' and (f.state<>'playing' or elapsed<f.duration_ms-2500) then
        return jsonb_build_object('error','invalid_phase'); end if;
      result := game25_private.start_after_film(r,g,f.start_action);
      if result ? 'error' then return result; end if;
      update game25_private.film_sessions set game_id=null,state=null where tournament_id=p_tournament;
      perform game25_private.bump(p_tournament);
      return result;
    elsif p_action='restart' or (p_action='resume' and f.state in ('paused','failed','blocked','buffering')) then
      update game25_private.film_sessions set state='loading',changed_at=t,
        position_ms=case when p_action='restart' then 0 else elapsed end where tournament_id=p_tournament;
    elsif p_action='pause' and f.state<>'paused' then
      update game25_private.film_sessions set state='paused',position_ms=elapsed,changed_at=t where tournament_id=p_tournament;
    elsif p_action in ('playing','blocked','buffering','failed') and f.state<>'paused' and p_action<>f.state then
      update game25_private.film_sessions set state=p_action,changed_at=t,
        position_ms=greatest(0,least(elapsed,coalesce(p_ms,elapsed))) where tournament_id=p_tournament;
    else return jsonb_build_object('error','invalid_phase');
    end if;
  end if;
  update game25_private.tournaments set engine_version=engine_version+1 where id=p_tournament;
  perform game25_private.bump(p_tournament);
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.game25_film(uuid,uuid,integer,text,integer),public.game25_engine_snapshot(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.game25_film(uuid,uuid,integer,text,integer),public.game25_engine_snapshot(uuid) to authenticated;
commit;
