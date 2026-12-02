-- Upcoming bookmarks and get_popular_upcoming against a real database
-- (20261202031000_upcoming_bookmarks). One transaction, rolled back; now()
-- is fixed for the transaction, so every date below is relative to it.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/upcoming_bookmarks.sql
--
-- Needs a superuser (it switches roles and empties public.watchlist inside the
-- transaction). Local databases only.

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

create function pg_temp.board(p_limit int default 50) returns text
language sql as $$
  select coalesce(string_agg(format('%s:%s', title, bookmarks), ' | ' order by rank), '')
  from public.get_popular_upcoming(p_limit)
$$;

create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'utc')::date $$;

-- Act as a signed-in user for the next statements (like PostgREST does).
create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;

delete from public.watchlist;
select pg_temp.eq('no bookmarks: empty board', pg_temp.board(), '');

insert into public.movies (tmdb_id, title, year, genres, release_date) values
  (980001, 'Up F1 Ten Days',    2026, '{}', pg_temp.today() + 10),
  (980002, 'Up F2 Five Days',   2026, '{}', pg_temp.today() + 5),
  (980003, 'Up F3 Five Days',   2026, '{}', pg_temp.today() + 5),
  (980004, 'Up F4 Thirty Days', 2027, '{}', pg_temp.today() + 30),
  (980005, 'Up Past',           2026, '{}', pg_temp.today() - 3),
  (980006, 'Up Today',          2026, '{}', pg_temp.today()),
  (980007, 'Up No Date',        2026, '{}', null),
  (980008, 'Up Tomorrow',       2026, '{}', pg_temp.today() + 1);

create temp table u as select id, row_number() over (order by id) as n from public.profiles order by id limit 5;
grant select on u to authenticated, anon;

-- (user n, movie)
insert into public.watchlist (user_id, movie_id)
select u.id, b.movie_id from (values
  (1, 980001), (2, 980001), (3, 980001),
  (1, 980002), (2, 980002),
  (3, 980003), (4, 980003),
  (4, 980004), (5, 980004),
  (1, 980005), (2, 980005), (3, 980005), (4, 980005), (5, 980005),
  (1, 980006), (2, 980006), (3, 980006), (4, 980006),
  (1, 980007), (2, 980007), (3, 980007), (4, 980007)
) as b(n, movie_id) join u on u.n = b.n;

-- ------------------------------------------------------------ ranking and ties
-- F1 3; F2/F3 2 with the same date -> lower id first; F4 2 but later date.
-- Past, released today and unknown date are left out however many saves.
-- Tomorrow has no saves, so it isn't listed.
select pg_temp.eq('board order', pg_temp.board(),
  'Up F1 Ten Days:3 | Up F2 Five Days:2 | Up F3 Five Days:2 | Up F4 Thirty Days:2');
select pg_temp.eq('ranks 1..4', (select string_agg(rank::text, ',' order by rank) from public.get_popular_upcoming(50)), '1,2,3,4');
select pg_temp.eq('release date returned', (select release_date from public.get_popular_upcoming(50) where rank = 1), pg_temp.today() + 10);
select pg_temp.eq('limit 1', pg_temp.board(1), 'Up F1 Ten Days:3');
select pg_temp.eq('limit 0 -> 1 row', (select count(*) from public.get_popular_upcoming(0)), 1::bigint);
select pg_temp.eq('no user ids in the result',
  (select count(*) from information_schema.routines r
     join information_schema.parameters p on p.specific_name = r.specific_name
   where r.routine_name = 'get_popular_upcoming' and p.parameter_mode = 'OUT' and p.parameter_name ilike '%user%'), 0::bigint);

-- ------------------------------------------------------------ one bookmark per user and movie
do $$
begin
  insert into public.watchlist (user_id, movie_id) select id, 980001 from u where n = 1;
  raise exception 'FAIL: duplicate bookmark accepted';
exception when unique_violation then
  raise notice 'ok duplicate bookmark refused (unique user/movie)';
end $$;
select pg_temp.eq('count unchanged after duplicate', pg_temp.board(1), 'Up F1 Ten Days:3');

-- ------------------------------------------------------------ RLS: only your own bookmarks
set local role authenticated;
select pg_temp.act_as((select id from u where n = 5));
-- add your own
insert into public.watchlist (user_id, movie_id) values ((select id from u where n = 5), 980002);
select pg_temp.eq('own bookmark counted', (select bookmarks from public.get_popular_upcoming(50) where title = 'Up F2 Five Days'), 3::bigint);
-- someone else's: refused
do $$
begin
  insert into public.watchlist (user_id, movie_id) values ((select id from u where n = 1), 980004);
  raise exception 'FAIL: inserted a bookmark for another user';
exception when insufficient_privilege then
  raise notice 'ok cannot bookmark for someone else';
end $$;
-- delete someone else's: nothing happens
delete from public.watchlist where user_id = (select id from u where n = 1) and movie_id = 980001;
-- browsers can't change release dates (no update policy on movies: RLS
-- filters the row out, or the grant is missing; either way nothing changes)
do $$
declare n int := 0;
begin
  update public.movies set release_date = current_date + 100 where tmdb_id = 980005;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: authenticated user changed a release date'; end if;
  raise notice 'ok release_date is not writable by users';
exception when insufficient_privilege then
  raise notice 'ok release_date is not writable by users';
end $$;
do $$
declare n int := 0;
begin
  insert into public.movies (tmdb_id, title, release_date) values (989999, 'Fake', current_date + 5);
  raise exception 'FAIL: authenticated user inserted a movie';
exception when insufficient_privilege then
  raise notice 'ok users cannot add movies with a date';
end $$;
-- ranking an unreleased movie is refused, a released one is fine
do $$
begin
  perform public.save_ranking(980001, 'loved', 0, false);
  raise exception 'FAIL: ranked an unreleased movie';
exception when check_violation then
  raise notice 'ok cannot rank an unreleased movie';
end $$;
select public.save_ranking(980005, 'loved', 0, false);
select public.save_ranking(980007, 'loved', 0, false);
select pg_temp.eq('released and undated movies can be ranked',
  (select count(*) from public.rankings where user_id = (select id from u where n = 5) and movie_id in (980005, 980007)), 2::bigint);
-- a movie ranked before its date moved into the future can still be reranked
-- (20261202033000), but not ranked fresh after removing it
reset role;
update public.movies set release_date = pg_temp.today() + 60 where tmdb_id = 980005;
set local role authenticated;
select pg_temp.act_as((select id from u where n = 5));
select public.save_ranking(980005, 'okay', 0, false);
select pg_temp.eq('rerank of a postponed movie allowed',
  (select category from public.rankings where user_id = (select id from u where n = 5) and movie_id = 980005), 'okay');
select public.remove_ranking(980005);
-- (the next request is a new transaction: nothing was taken out in it)
select set_config('sceneit.removed_rankings', '', true);
do $$
begin
  perform public.save_ranking(980005, 'loved', 0, false);
  raise exception 'FAIL: fresh ranking of a postponed movie accepted';
exception when check_violation then
  raise notice 'ok fresh ranking after removal still refused';
end $$;
do $$
begin
  insert into public.rankings (user_id, movie_id, position, category) values ((select id from u where n = 5), 980005, 5, 'meh');
  raise exception 'FAIL: direct insert of an unreleased movie accepted';
exception when check_violation then
  raise notice 'ok direct insert refused';
end $$;
reset role;
update public.movies set release_date = pg_temp.today() - 3 where tmdb_id = 980005;
set local role authenticated;
select pg_temp.act_as((select id from u where n = 5));
-- removing your own bookmark is idempotent
delete from public.watchlist where user_id = (select id from u where n = 5) and movie_id = 980002;
delete from public.watchlist where user_id = (select id from u where n = 5) and movie_id = 980002;
reset role;
select pg_temp.eq('someone else''s bookmark survived', pg_temp.board(1), 'Up F1 Ten Days:3');
select pg_temp.eq('own unbookmark counted', (select bookmarks from public.get_popular_upcoming(50) where title = 'Up F2 Five Days'), 2::bigint);

-- ------------------------------------------------------------ logged out
set local role anon;
select pg_temp.eq('anon can read the board', pg_temp.board(), 'Up F1 Ten Days:3 | Up F2 Five Days:2 | Up F3 Five Days:2 | Up F4 Thirty Days:2');
-- (Reading a public profile's watchlist directly is allowed for everyone, as
-- before: #/u/<name>/watchlist. The board itself only returns totals.)
reset role;

-- ------------------------------------------------------------ bookmark lists stay private (20261202032000)
-- U1 has F1 (unreleased) and Past (released) saved.
set local role anon;
select pg_temp.eq('anon: cannot see someone''s upcoming bookmark',
  (select count(*) from public.watchlist where movie_id = 980001), 0::bigint);
select pg_temp.eq('anon: released watchlist entries stay visible',
  (select count(*) > 0 from public.watchlist where movie_id = 980005), true);
reset role;
set local role authenticated;
select pg_temp.act_as((select id from u where n = 5)); -- U5 never saved F1
select pg_temp.eq('other user: cannot see others'' upcoming bookmarks',
  (select count(*) from public.watchlist where movie_id = 980001), 0::bigint);
select pg_temp.act_as((select id from u where n = 1));
select pg_temp.eq('owner: sees own upcoming bookmark',
  (select count(*) from public.watchlist where movie_id = 980001), 1::bigint);
select pg_temp.eq('owner: sees own released entry',
  (select count(*) from public.watchlist where movie_id = 980005 and user_id = (select id from u where n = 1)), 1::bigint);
select pg_temp.eq('aggregate still counts every bookmark', (select bookmarks from public.get_popular_upcoming(50) where title = 'Up F1 Ten Days'), 3::bigint);
reset role;

-- ------------------------------------------------------------ release date changes
-- F4 is moved earlier than F2/F3 -> it wins the tie now.
update public.movies set release_date = pg_temp.today() + 2 where tmdb_id = 980004;
select pg_temp.eq('moved date re-orders ties', pg_temp.board(),
  'Up F1 Ten Days:3 | Up F4 Thirty Days:2 | Up F2 Five Days:2 | Up F3 Five Days:2');
-- F1 comes out: off the board, still on everyone's watchlist.
update public.movies set release_date = pg_temp.today() - 1 where tmdb_id = 980001;
select pg_temp.eq('released movie leaves the board', pg_temp.board(),
  'Up F4 Thirty Days:2 | Up F2 Five Days:2 | Up F3 Five Days:2');
select pg_temp.eq('released movie stays on watchlists', (select count(*) from public.watchlist where movie_id = 980001), 3::bigint);
set local role anon;
select pg_temp.eq('once released, the entry is visible like any watchlist entry',
  (select count(*) > 0 from public.watchlist where movie_id = 980001), true);
reset role;

-- ------------------------------------------------------------ top 50
insert into public.movies (tmdb_id, title, year, genres, release_date)
select 981000 + g, format('Up Bulk %s', lpad(g::text, 2, '0')), 2027, '{}', pg_temp.today() + 40 + g
from generate_series(1, 60) g;
insert into public.watchlist (user_id, movie_id) select (select id from u where n = 1), 981000 + g from generate_series(1, 60) g;
select pg_temp.eq('at most 50 rows', (select count(*) from public.get_popular_upcoming(500)), 50::bigint);
select pg_temp.eq('ranks 1..50 without gaps', (select array_agg(rank order by rank) = array(select generate_series(1, 50)::bigint) from public.get_popular_upcoming(50)), true);
select pg_temp.eq('single-save ties: earliest release first',
  (select title from public.get_popular_upcoming(50) where rank = 4), 'Up Bulk 01');

\o
\echo 'upcoming_bookmarks: all checks passed'
rollback;
