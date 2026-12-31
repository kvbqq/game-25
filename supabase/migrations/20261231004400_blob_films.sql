begin;

-- Keep the existing hashed Supabase objects. Public Blob filenames are fixed per game.
alter table game25_private.film_catalog
  drop constraint film_catalog_object_name_check,
  add constraint film_catalog_object_name_check check (
    object_name ~ '^[a-z]+-[0-9a-f]{64}\.mp4$' or object_name = module_code || '.mp4'
  );

-- This catalogue is shared by the installation. Clients may never supply a URL.
create function public.game25_sync_films(p_tournament uuid, p_durations jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  room game25_private.tournaments;
  changed integer;
begin
  if not game25_private.is_admin() then return jsonb_build_object('error','forbidden'); end if;
  select * into room from game25_private.tournaments
    where id=p_tournament and owner_id=auth.uid() for update;
  if not found then return jsonb_build_object('error','forbidden'); end if;
  if room.status not in ('lobby','in_progress') or room.archived_at is not null or exists (
    select 1 from game25_private.film_sessions where tournament_id=p_tournament and game_id is not null
  ) then return jsonb_build_object('error','invalid_phase'); end if;
  if jsonb_typeof(p_durations) is distinct from 'object' or p_durations='{}'::jsonb then
    return jsonb_build_object('error','invalid_request');
  end if;
  if exists (select 1 from jsonb_each(p_durations)
    where key not in ('minority','market','dictator','race','mutiny')
      or jsonb_typeof(value)<>'number' or value::text !~ '^[0-9]{4,7}$'
      or value not between '1000'::jsonb and '3600000'::jsonb)
  then return jsonb_build_object('error','invalid_request'); end if;

  -- Missing or unreadable files must not erase previously registered clips.
  insert into game25_private.film_catalog as c(module_code,object_name,duration_ms)
    select key,key||'.mp4',value::integer from jsonb_each_text(p_durations) order by key
    on conflict(module_code) do update set object_name=excluded.object_name,duration_ms=excluded.duration_ms
      where (c.object_name,c.duration_ms) is distinct from (excluded.object_name,excluded.duration_ms);
  get diagnostics changed = row_count;
  if changed>0 then
    update game25_private.tournaments set engine_version=engine_version+1 where id=p_tournament;
    perform game25_private.bump(p_tournament);
  end if;
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.game25_sync_films(uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.game25_sync_films(uuid,jsonb) to authenticated;
commit;
