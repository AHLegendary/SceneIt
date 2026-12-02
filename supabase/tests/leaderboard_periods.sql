-- get_leaderboard against a real database: All Time / This Month / This Week
-- x Highest Ranked / Most Watched, genres, ties, boundaries, bad input.
--
-- Runs inside one transaction and rolls back, so it leaves the database as
-- it found it. now() is fixed for the whole transaction, which is the fixed
-- clock: every fixture timestamp is now() minus an exact interval.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/leaderboard_periods.sql
--
-- (tests/integration/leaderboardSql.test.js runs it when SCENEIT_TEST_DATABASE_URL
-- points at a local database.) Needs a superuser or the table owner: it
-- empties public.rankings inside the transaction. Never point it at a shared
-- or hosted database.
--
-- Expected scores are worked out by hand from the formula in
-- user_movie_scores (20261112000000_blend_revisions): loved 6..10,
-- okay 4..5.9, meh 0..3.9, spread by position inside the category, a movie
-- alone in its category gets the middle (8.0 / 4.95 / 1.95). The score is
-- computed over the user's whole list before the window drops rankings.

\set ON_ERROR_STOP on
\o /dev/null
begin;

create function pg_temp.eq(label text, got anyelement, want anyelement) returns void
language plpgsql as $$
begin
  if got is distinct from want then
    raise exception 'FAIL %: got %, want %', label, got, want;
  end if;
  raise notice 'ok %', label;
end $$;

-- "title:score:rankers" rows in rank order, for one board.
create function pg_temp.board(p_period text, p_category text, p_genre text default null, p_limit int default 100)
returns text language sql as $$
  select coalesce(string_agg(format('%s:%s:%s', title, score, rankers), ' | ' order by rank), '')
  from public.get_leaderboard(p_period, p_category, p_limit, p_genre)
$$;

-- The old implementation (20261112000000_blend_revisions), for comparing
-- week and month. Kept in pg_temp so it vanishes with the session.
create function pg_temp.legacy_board(p_period text, p_category text)
returns text language sql as $$
  with scored as (
    select s.movie_id, s.user_id, s.score as user_score
    from public.user_movie_scores() s
    where s.created_at >= now() - case p_period
                                    when 'weekly' then interval '7 days'
                                    when 'monthly' then interval '30 days'
                                  end
  ),
  agg as (
    select movie_id, round(avg(user_score), 1) as score, count(*) as rankers
    from scored group by movie_id
  ),
  ranked as (
    select m.title, a.score, a.rankers,
      row_number() over (order by case when p_category = 'watched' then a.rankers end desc nulls last,
                                  a.score desc, a.rankers desc, m.title) as rank
    from agg a join public.movies m on m.tmdb_id = a.movie_id
  )
  select coalesce(string_agg(format('%s:%s:%s', title, score, rankers), ' | ' order by rank), '') from ranked
$$;

-- ------------------------------------------------------------ empty database
delete from public.rankings;
select pg_temp.eq('empty db: all/highest', pg_temp.board('all', 'highest'), '');
select pg_temp.eq('empty db: all/watched', pg_temp.board('all', 'watched'), '');
select pg_temp.eq('empty db: monthly/highest', pg_temp.board('monthly', 'highest'), '');
select pg_temp.eq('empty db: weekly/watched', pg_temp.board('weekly', 'watched'), '');

-- ------------------------------------------------------------ fixtures
insert into public.movies (tmdb_id, title, year, genres) values
  (990001, 'Fx Week',            2024, array['Drama']),
  (990002, 'Fx Month',           2023, array['Comedy']),
  (990003, 'Fx Old',             2010, array['Drama']),
  (990004, 'Fx Year',            1999, array['Horror', 'Drama']),
  (990005, 'Fx Edge A Week',     2020, array['Thriller']),
  (990006, 'Fx Edge B Out Week', 2020, array['Thriller']),
  (990007, 'Fx Edge C Month',    2020, array['Thriller']),
  (990008, 'Fx Edge D Out Month',2020, array['Thriller'])
on conflict (tmdb_id) do nothing;

create temp table u as
  select id, row_number() over (order by id) as n from public.profiles order by id limit 5;
select pg_temp.eq('five fixture users', (select count(*) from u), 5::bigint);

-- (user n, movie, category, position, age)
insert into public.rankings (user_id, movie_id, category, position, created_at, updated_at)
select u.id, f.movie_id, f.category, f.position, now() - f.age, now() - f.age
from (values
  -- U1: loved [Year, Week] -> 10.0, 6.0; okay [Month] -> 4.95
  (1, 990004, 'loved', 0, interval '400 days'),
  (1, 990001, 'loved', 1, interval '2 days'),
  (1, 990002, 'okay',  2, interval '10 days'),
  -- U2: loved [Week] -> 8.0; meh [Old] -> 1.95
  (2, 990001, 'loved', 0, interval '1 day'),
  (2, 990003, 'meh',   1, interval '60 days'),
  -- U3: loved [Old, Month, Week] -> 10.0, 8.0, 6.0
  (3, 990003, 'loved', 0, interval '45 days'),
  (3, 990002, 'loved', 1, interval '20 days'),
  (3, 990001, 'loved', 2, interval '3 days'),
  -- U4: the week and month boundaries, each alone in its category
  (4, 990005, 'loved', 0, interval '7 days'),               -- exactly 7 days: in the week
  (4, 990006, 'okay',  1, interval '7 days 1 second'),      -- just outside the week
  (4, 990007, 'meh',   2, interval '30 days'),              -- exactly 30 days: in the month
  -- U5: just outside the month, ties Edge A on score and rankers
  (5, 990008, 'loved', 0, interval '30 days 1 second')
) as f(n, movie_id, category, position, age)
join u on u.n = f.n;

-- ------------------------------------------------------------ All Time
-- Week 6.0/8.0/6.0 = 6.7 (3); Month 4.95/8.0 = 6.5 (2); Old 1.95/10.0 = 6.0 (2);
-- Year 10.0 (1); Edge A 8.0, Edge D 8.0 (tie -> title); Edge B 4.95 -> 5.0; Edge C 1.95 -> 2.0.
select pg_temp.eq('all/highest',
  pg_temp.board('all', 'highest'),
  'Fx Year:10.0:1 | Fx Edge A Week:8.0:1 | Fx Edge D Out Month:8.0:1 | Fx Week:6.7:3 | Fx Month:6.5:2 | Fx Old:6.0:2 | Fx Edge B Out Week:5.0:1 | Fx Edge C Month:2.0:1');
select pg_temp.eq('all/watched',
  pg_temp.board('all', 'watched'),
  'Fx Week:6.7:3 | Fx Month:6.5:2 | Fx Old:6.0:2 | Fx Year:10.0:1 | Fx Edge A Week:8.0:1 | Fx Edge D Out Month:8.0:1 | Fx Edge B Out Week:5.0:1 | Fx Edge C Month:2.0:1');
select pg_temp.eq('all time keeps the 400-day-old ranking',
  (select rank from public.get_leaderboard('all', 'highest', 100) where title = 'Fx Year'), 1::bigint);
select pg_temp.eq('all time: every ranked movie appears once',
  (select count(*) from public.get_leaderboard('all', 'highest', 100)), 8::bigint);
select pg_temp.eq('all time: rankers = distinct users',
  (select sum(rankers)::bigint from public.get_leaderboard('all', 'highest', 100)), (select count(*) from public.rankings));

-- ------------------------------------------------------------ This Month
-- Old and Year drop out (their rankings are 45/60/400 days old); Edge D is one
-- second too old. Month keeps U3's 8.0 even though U3's Old ranking is
-- outside the window: scores come from the whole list.
select pg_temp.eq('monthly/highest',
  pg_temp.board('monthly', 'highest'),
  'Fx Edge A Week:8.0:1 | Fx Week:6.7:3 | Fx Month:6.5:2 | Fx Edge B Out Week:5.0:1 | Fx Edge C Month:2.0:1');
select pg_temp.eq('monthly/watched',
  pg_temp.board('monthly', 'watched'),
  'Fx Week:6.7:3 | Fx Month:6.5:2 | Fx Edge A Week:8.0:1 | Fx Edge B Out Week:5.0:1 | Fx Edge C Month:2.0:1');

-- ------------------------------------------------------------ This Week
select pg_temp.eq('weekly/highest', pg_temp.board('weekly', 'highest'), 'Fx Edge A Week:8.0:1 | Fx Week:6.7:3');
select pg_temp.eq('weekly/watched', pg_temp.board('weekly', 'watched'), 'Fx Week:6.7:3 | Fx Edge A Week:8.0:1');

-- ------------------------------------------------------------ same as the old implementation
select pg_temp.eq('weekly/highest = legacy', pg_temp.board('weekly', 'highest'), pg_temp.legacy_board('weekly', 'highest'));
select pg_temp.eq('weekly/watched = legacy', pg_temp.board('weekly', 'watched'), pg_temp.legacy_board('weekly', 'watched'));
select pg_temp.eq('monthly/highest = legacy', pg_temp.board('monthly', 'highest'), pg_temp.legacy_board('monthly', 'highest'));
select pg_temp.eq('monthly/watched = legacy', pg_temp.board('monthly', 'watched'), pg_temp.legacy_board('monthly', 'watched'));
select pg_temp.eq('legacy all = empty (the bug)', pg_temp.legacy_board('all', 'highest'), '');

-- ------------------------------------------------------------ genres
-- Ranked within the genre (ranks restart at 1). 3, 1, 1 and 0 results.
select pg_temp.eq('all/highest Drama', pg_temp.board('all', 'highest', 'Drama'), 'Fx Year:10.0:1 | Fx Week:6.7:3 | Fx Old:6.0:2');
select pg_temp.eq('all/highest Drama ranks', (select string_agg(rank::text, ',' order by rank) from public.get_leaderboard('all', 'highest', 100, 'Drama')), '1,2,3');
select pg_temp.eq('monthly/watched Drama', pg_temp.board('monthly', 'watched', 'Drama'), 'Fx Week:6.7:3');
select pg_temp.eq('weekly/highest Drama', pg_temp.board('weekly', 'highest', 'Drama'), 'Fx Week:6.7:3');
select pg_temp.eq('monthly Horror = empty', pg_temp.board('monthly', 'highest', 'Horror'), '');
select pg_temp.eq('all Horror (old only)', pg_temp.board('all', 'watched', 'Horror'), 'Fx Year:10.0:1');
select pg_temp.eq('blank genre = all genres', pg_temp.board('all', 'highest', '  '), pg_temp.board('all', 'highest'));
select pg_temp.eq('null genre = all genres', pg_temp.board('all', 'highest', null), pg_temp.board('all', 'highest'));

-- ------------------------------------------------------------ limit (1, 2, 3 results)
select pg_temp.eq('limit 1', pg_temp.board('weekly', 'highest', null, 1), 'Fx Edge A Week:8.0:1');
select pg_temp.eq('limit 3', pg_temp.board('all', 'watched', null, 3), 'Fx Week:6.7:3 | Fx Month:6.5:2 | Fx Old:6.0:2');
select pg_temp.eq('limit 0 -> 1', (select count(*) from public.get_leaderboard('all', 'highest', 0)), 1::bigint);
select pg_temp.eq('limit 500 -> at most 100', (select count(*) <= 100 from public.get_leaderboard('all', 'highest', 500)), true);

-- ------------------------------------------------------------ bad input is an error, never an empty board
do $$
declare bad text[];
begin
  foreach bad slice 1 in array array[array['yearly', 'highest'], array['ALL', 'highest'], array['', 'highest'],
                                     array['all', 'upcoming'], array['weekly', '']] loop
    begin
      perform * from public.get_leaderboard(bad[1], bad[2], 10);
      raise exception 'FAIL: (%, %) did not raise', bad[1], bad[2];
    exception when invalid_parameter_value then
      raise notice 'ok rejects (%, %)', bad[1], bad[2];
    end;
  end loop;
  begin
    perform * from public.get_leaderboard(null, 'highest', 10);
    raise exception 'FAIL: null period did not raise';
  exception when invalid_parameter_value then
    raise notice 'ok rejects null period';
  end;
end $$;

-- ------------------------------------------------------------ who may call it
select pg_temp.eq('old 3-arg overload is gone',
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'get_leaderboard'), 1::bigint);
set local role anon;
select pg_temp.eq('anon: all/highest', pg_temp.board('all', 'highest'),
  'Fx Year:10.0:1 | Fx Edge A Week:8.0:1 | Fx Edge D Out Month:8.0:1 | Fx Week:6.7:3 | Fx Month:6.5:2 | Fx Old:6.0:2 | Fx Edge B Out Week:5.0:1 | Fx Edge C Month:2.0:1');
reset role;
set local role authenticated;
select pg_temp.eq('authenticated: weekly/watched', pg_temp.board('weekly', 'watched'), 'Fx Week:6.7:3 | Fx Edge A Week:8.0:1');
reset role;

\o
\echo 'leaderboard_periods: all checks passed'
rollback;
