begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema game25_private;
revoke all on schema game25_private from public, anon, authenticated;

create table game25_private.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table game25_private.tournaments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  creation_request uuid not null,
  room_code text not null unique,
  display_token text not null unique default encode(extensions.gen_random_bytes(24), 'hex'),
  recovery_seed bytea not null default extensions.gen_random_bytes(32),
  status text not null default 'lobby' check (status in ('lobby', 'in_progress', 'finished')),
  registration_open boolean not null default false,
  version integer not null default 0,
  created_at timestamptz not null default now(),
  unique (owner_id, creation_request),
  check (status <> 'finished' or not registration_open)
);

create table game25_private.participants (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references game25_private.tournaments(id),
  name text not null,
  normalized_name text generated always as (lower(normalize(name, NFC))) stored,
  recovery_hash bytea,
  created_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  last_seen_at timestamptz,
  unique (tournament_id, id),
  unique (tournament_id, normalized_name),
  unique (tournament_id, recovery_hash),
  check (char_length(name) between 1 and 32)
);

create table game25_private.player_sessions (
  tournament_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  participant_id uuid not null,
  revoked_at timestamptz,
  primary key (tournament_id, user_id),
  foreign key (tournament_id, participant_id) references game25_private.participants(tournament_id, id)
);

create unique index game25_current_player_session
  on game25_private.player_sessions (participant_id) where revoked_at is null;

create table game25_private.display_sessions (
  tournament_id uuid not null references game25_private.tournaments(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (tournament_id, user_id)
);

create table game25_private.attempts (
  scope text primary key,
  minute_bucket timestamptz not null,
  attempts integer not null
);

create table game25_private.requests (
  tournament_id uuid not null references game25_private.tournaments(id),
  actor_id uuid not null,
  request_id uuid not null,
  fingerprint bytea not null,
  participant_id uuid,
  primary key (tournament_id, actor_id, request_id)
);

alter table game25_private.admins enable row level security;
alter table game25_private.tournaments enable row level security;
alter table game25_private.participants enable row level security;
alter table game25_private.player_sessions enable row level security;
alter table game25_private.display_sessions enable row level security;
alter table game25_private.attempts enable row level security;
alter table game25_private.requests enable row level security;

-- Realtime carries only an invalidation, never a lobby snapshot.
create table public.game25_updates (
  tournament_id uuid primary key references game25_private.tournaments(id),
  revision bigint not null default 0
);

alter table public.game25_updates enable row level security;
revoke all on public.game25_updates from public, anon, authenticated, service_role;
grant select on public.game25_updates to authenticated;

create function game25_private.is_admin() returns boolean
language sql stable set search_path = '' as $$
  select not coalesce(auth.jwt()->>'is_anonymous' = 'true', false)
    and exists (select 1 from game25_private.admins where user_id = auth.uid());
$$;

create function game25_private.is_anonymous() returns boolean
language sql stable set search_path = '' as $$
  select auth.uid() is not null and coalesce(auth.jwt()->>'is_anonymous' = 'true', false);
$$;

create function game25_private.can_watch(p_tournament uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (game25_private.is_admin() and exists (
    select 1 from game25_private.tournaments where id = p_tournament and owner_id = auth.uid()
  )) or (game25_private.is_anonymous() and (
    exists (select 1 from game25_private.player_sessions
      where tournament_id = p_tournament and user_id = auth.uid() and revoked_at is null)
    or exists (select 1 from game25_private.display_sessions
      where tournament_id = p_tournament and user_id = auth.uid())
  ));
$$;

create policy game25_watch_own_room on public.game25_updates for select to authenticated
  using (game25_private.can_watch(tournament_id));

create function game25_private.bump(p_tournament uuid) returns void
language sql set search_path = '' as $$
  update public.game25_updates set revision = revision + 1 where tournament_id = p_tournament;
$$;

create function game25_private.consume_attempt(p_scope text, p_limit integer) returns boolean
language plpgsql set search_path = '' as $$
declare
  v_minute timestamptz := date_trunc('minute', statement_timestamp());
  v_attempts integer;
begin
  insert into game25_private.attempts as a (scope, minute_bucket, attempts) values (p_scope, v_minute, 1)
  on conflict (scope) do update set
    minute_bucket = excluded.minute_bucket,
    attempts = case when a.minute_bucket < excluded.minute_bucket then 1 else a.attempts + 1 end
  where a.minute_bucket < excluded.minute_bucket or a.attempts < p_limit
  returning attempts into v_attempts;
  return v_attempts is not null;
end;
$$;

create function game25_private.clean_name(p_name text) returns text
language sql immutable set search_path = '' as $$
  select normalize(btrim(regexp_replace(p_name, '[[:space:]]+', ' ', 'g')), NFC);
$$;

create function game25_private.valid_name(p_name text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(char_length(p_name) between 1 and 32 and p_name !~ '[[:cntrl:]]', false);
$$;

create function game25_private.room_is_full(p_tournament uuid) returns boolean
language sql stable set search_path = '' as $$
  select count(*) >= 15 from game25_private.participants
  where tournament_id = p_tournament and withdrawn_at is null;
$$;

create function game25_private.online(p_seen timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(p_seen > statement_timestamp() - interval '65 seconds', false);
$$;

create function game25_private.code_hash(p_value text) returns bytea
language sql immutable set search_path = '' as $$
  select sha256(convert_to(p_value, 'UTF8'));
$$;

create function game25_private.recovery_code(p_seed bytea, p_actor uuid, p_request uuid, p_action text)
returns text language sql immutable set search_path = '' as $$
  select substr(encode(extensions.hmac(
    convert_to(jsonb_build_array(p_actor, p_request, p_action)::text, 'UTF8'), p_seed, 'sha256'), 'hex'), 1, 32);
$$;

revoke all on all functions in schema game25_private from public, anon, authenticated, service_role;
grant execute on function game25_private.can_watch(uuid) to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end $$;

alter publication supabase_realtime add table public.game25_updates;

commit;
