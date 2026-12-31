begin;

-- Rebuild the private post-film start with the ten-player rule from 042.
-- Reuse just the validated automatic start branch from 042, without changing that RPC,
-- impersonating the owner, granting TV admin rights or maintaining another set of deal rules.
do $migration$
declare
  body text := replace(pg_get_functiondef('public.game25_engine_change(uuid,uuid,integer,uuid,text,jsonb)'::regprocedure),chr(13),'');
  branch text;
begin
  branch := split_part(split_part(body, 'when ''begin_game'', ''begin_trial'' then',2),'when ''pause'' then',1);
  if strpos(branch,'perform game25_private.set_auto_phase(p_game, ''rules''')=0
    or strpos(branch,'game25_private.mutiny_deal')=0 or strpos(branch,'then 2 else 10 end')=0 or strpos(branch,'auth.uid')>0 then
    raise exception 'Unexpected automatic start definition';
  end if;
  execute $definition$
    create or replace function game25_private.start_after_film(v_room game25_private.tournaments,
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

commit;
