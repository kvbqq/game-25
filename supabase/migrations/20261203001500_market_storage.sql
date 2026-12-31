begin;

alter table game25_private.game_instances drop constraint game_instances_phase_check;
alter table game25_private.game_instances add check (
  phase in ('rules', 'negotiation', 'voting', 'closed', 'revealed', 'market_summary', 'reward', 'completed', 'cancelled')
);
alter table game25_private.score_ledger alter column score type bigint;

insert into game25_private.game_modules values (
  'market', 2, '{"rounds":5,"reveal":"each_round","rulesSeconds":60,"negotiationSeconds":300,"votingSeconds":60,"resultSeconds":45,"summarySeconds":60,"rewardSeconds":60,"standingsSeconds":60}'
);

create table game25_private.market_fruits (code text primary key);
insert into game25_private.market_fruits values ('apple'), ('banana'), ('strawberry'), ('grape'), ('watermelon'), ('pineapple');

create table game25_private.market_holdings (
  game_id uuid not null,
  participant_id uuid not null,
  fruit_a text not null references game25_private.market_fruits,
  fruit_b text not null references game25_private.market_fruits,
  original_a text not null references game25_private.market_fruits,
  original_b text not null references game25_private.market_fruits,
  primary key (game_id, participant_id),
  foreign key (game_id, participant_id) references game25_private.game_roster on delete cascade,
  check (fruit_a <> fruit_b and original_a <> original_b)
);

create table game25_private.market_sellers (
  game_id uuid not null,
  round_id uuid not null,
  participant_id uuid not null,
  fruit text not null references game25_private.market_fruits,
  primary key (round_id, participant_id, fruit),
  foreign key (game_id, round_id) references game25_private.game_rounds(game_id, id) on delete cascade,
  foreign key (game_id, participant_id) references game25_private.game_roster on delete cascade
);

create table game25_private.market_offers (
  round_id uuid not null,
  participant_id uuid not null,
  fruit text not null,
  price integer not null check (price between 0 and 50),
  primary key (round_id, participant_id, fruit),
  foreign key (round_id, participant_id, fruit) references game25_private.market_sellers on delete cascade
);

create table game25_private.market_abilities (
  id bigint generated always as identity unique,
  game_id uuid not null,
  participant_id uuid not null,
  round_id uuid not null,
  trial boolean not null,
  kind text not null check (kind in ('secret', 'change')),
  fruit text not null references game25_private.market_fruits,
  from_fruit text references game25_private.market_fruits,
  occurred_at timestamptz not null default clock_timestamp(),
  primary key (game_id, participant_id, trial),
  foreign key (game_id, participant_id) references game25_private.game_roster on delete cascade,
  foreign key (game_id, round_id) references game25_private.game_rounds(game_id, id) on delete cascade,
  check ((kind = 'change') = (from_fruit is not null))
);

create table game25_private.market_awards (
  game_id uuid not null,
  participant_id uuid not null,
  recipient_id uuid,
  primary key (game_id, participant_id),
  foreign key (game_id, participant_id) references game25_private.game_roster on delete cascade,
  foreign key (game_id, recipient_id) references game25_private.game_roster on delete cascade,
  check (participant_id is distinct from recipient_id)
);

alter table game25_private.market_fruits enable row level security;
alter table game25_private.market_holdings enable row level security;
alter table game25_private.market_sellers enable row level security;
alter table game25_private.market_offers enable row level security;
alter table game25_private.market_abilities enable row level security;
alter table game25_private.market_awards enable row level security;
revoke all on game25_private.market_fruits, game25_private.market_holdings, game25_private.market_sellers,
  game25_private.market_offers, game25_private.market_abilities, game25_private.market_awards
  from public, anon, authenticated, service_role;

-- A randomized relabeling of K6. Remove disjoint pairs, then shuffle the remaining pairs.
create function game25_private.market_deal(p_game uuid) returns void
language sql set search_path = '' as $$
  with fruits as materialized (select code, row_number() over (order by random()) n from game25_private.market_fruits),
  roster as materialized (
    select participant_id, row_number() over (order by random()) n from game25_private.game_roster where game_id = p_game
  ), pairs as (
    select f.code fruit_a, s.code fruit_b, row_number() over (order by random()) n
    from fruits f join fruits s on f.n < s.n
    where not (s.n = f.n + 1 and f.n % 2 = 1 and s.n <= 2 * (15 - (select count(*) from roster)))
  )
  insert into game25_private.market_holdings (game_id, participant_id, fruit_a, fruit_b, original_a, original_b)
  select p_game, participant_id, fruit_a, fruit_b, fruit_a, fruit_b from roster join pairs using (n);
$$;

create function game25_private.market_freeze(p_game uuid, p_round uuid) returns void
language sql set search_path = '' as $$
  insert into game25_private.market_sellers (game_id, round_id, participant_id, fruit)
  select p_game, p_round, h.participant_id, fruits.code
  from game25_private.market_holdings h cross join lateral (values (h.fruit_a), (h.fruit_b)) fruits(code)
  where h.game_id = p_game
  on conflict do nothing;
$$;

-- One price tick is PLN 0.10. 360360 units per tick is divisible by all possible tie sizes 1–15.
create function game25_private.market_result(p_round uuid) returns jsonb
language sql stable set search_path = '' as $$
  with offers as (
    select s.fruit, s.participant_id, p.name, o.price,
      count(*) over (partition by s.fruit) as size, min(o.price) over (partition by s.fruit) as lowest
    from game25_private.market_sellers s
    join game25_private.participants p on p.id = s.participant_id
    left join game25_private.market_offers o using (round_id, participant_id, fruit)
    where s.round_id = p_round
  ), proceeds as (
    select *, case when price = lowest then
      lowest * size * 360360 / count(*) filter (where price = lowest) over (partition by fruit)
      else 0 end as earned
    from offers
  ), market as (
    select f.code as fruit, max(lowest) as lowest, count(p.participant_id) as sellers,
      coalesce(max(lowest * size), 0) as value,
      coalesce(jsonb_agg(jsonb_build_object('id', p.participant_id, 'name', p.name, 'price', p.price,
        'earned', p.earned, 'winner', coalesce(p.price = p.lowest, false)) order by p.name, p.participant_id)
        filter (where p.participant_id is not null), '[]'::jsonb) as offers,
      array(select a.participant_id from game25_private.market_abilities a
        where a.round_id = p_round and a.kind = 'secret' and a.fruit = f.code order by a.id) as authors
    from game25_private.market_fruits f left join proceeds p on p.fruit = f.code
    group by f.code
  )
  select jsonb_agg(jsonb_build_object('fruit', fruit, 'lowest', lowest, 'sellers', sellers, 'value', value,
    'offers', offers, 'secret', cardinality(authors) > 0, 'authors', authors) order by fruit) from market;
$$;

create function game25_private.market_public_result(p_result jsonb, p_full boolean) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(case when p_full then item
    when item->>'secret' = 'true' then jsonb_build_object('fruit', item->'fruit', 'secret', true)
    else item - 'authors' end order by n), '[]'::jsonb)
  from jsonb_array_elements(p_result) with ordinality as markets(item, n);
$$;

create function game25_private.market_positions(p_game uuid)
returns table (participant_id uuid, score bigint, place integer, units bigint)
language sql stable set search_path = '' as $$
  with totals as (
    select (offer->>'id')::uuid id, sum((offer->>'earned')::bigint)::bigint earned
    from game25_private.game_rounds r
    cross join lateral jsonb_array_elements(case when jsonb_typeof(r.result) = 'array' then r.result end) market
    cross join lateral jsonb_array_elements(market->'offers') offer
    where r.game_id = p_game and r.number > 0 and r.revealed_at is not null
    group by 1
  ), ranking as (
    select m.participant_id, coalesce(t.earned, 0) earned,
      rank() over (order by coalesce(t.earned, 0) desc) position,
      count(*) over (partition by coalesce(t.earned, 0)) tied,
      count(*) over () size
    from game25_private.game_roster m left join totals t on t.id = m.participant_id where m.game_id = p_game
  )
  select participant_id, earned, position::integer,
    case when position = 1 then 3603600 else game25_private.placement_units(size, position, position + tied - 1) end
  from ranking;
$$;

create function game25_private.market_recipient(p_game uuid) returns uuid
language sql stable set search_path = '' as $$
  select case when count(*) = (select count(*) from game25_private.market_positions(p_game) where place = 1)
    and count(distinct recipient_id) = 1 and count(recipient_id) = count(*)
    then (array_agg(recipient_id))[1] end from game25_private.market_awards where game_id = p_game;
$$;

create function game25_private.market_post_scores(p_game uuid) returns void
language sql set search_path = '' as $$
  insert into game25_private.score_ledger (game_id, participant_id, score, place, units)
  select p_game, participant_id, score, place,
    case when participant_id = game25_private.market_recipient(p_game) then 3603600 else units end
  from game25_private.market_positions(p_game) on conflict do nothing;
$$;

revoke all on function game25_private.market_deal(uuid), game25_private.market_freeze(uuid, uuid),
  game25_private.market_result(uuid), game25_private.market_public_result(jsonb, boolean),
  game25_private.market_positions(uuid), game25_private.market_recipient(uuid), game25_private.market_post_scores(uuid)
  from public, anon, authenticated, service_role;

commit;
