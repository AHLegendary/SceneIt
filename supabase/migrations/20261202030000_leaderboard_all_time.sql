-- Leaderboard: a real All Time board, and no more silent empty boards.
--
-- What went wrong. The Community redesign (#116) shows All Time by default and
-- asks get_leaderboard for p_period = 'all'. Support for 'all' arrived in
-- 20261201000000_community_likes_search. A database still running the older
-- get_leaderboard(text, text, integer) (20261112000000_blend_revisions) takes
-- the same call (PostgREST matches it by argument names, and the page leaves
-- p_genre out for All Genres) and works out the window as
--     now() - case p_period when 'weekly' ... when 'monthly' ... end
-- which is now() - NULL = NULL for 'all'. "created_at >= NULL" is never true,
-- so every ranking is dropped and the call succeeds with zero rows: the page
-- says "No one's ranked anything yet" although This Week and This Month are
-- full. Any other unknown period ('yearly', a typo, null) did the same.
--
-- This migration:
--   1. Drops the old three-argument overload if it is still there, so no
--      call can reach it.
--   2. Replaces get_leaderboard(text, text, integer, text) with the same
--      board, but checks its arguments first: p_period must be 'all',
--      'monthly' or 'weekly' and p_category 'highest' or 'watched';
--      anything else is an error (22023), never an empty board.
--   3. All Time has no lower time bound at all (the cutoff is NULL and the
--      predicate says so explicitly). Week and month are unchanged: a ranking
--      counts when rankings.created_at >= now() - 7 days / 30 days.
--
-- Unchanged on purpose: the score formula (user_movie_scores, worked out over
-- each user's whole list before the window is applied), one row per
-- (user, movie) so a user counts once per movie, the ordering and tie-breaks
-- (watched: rankers, then score; highest: score, rankers; then title), the
-- genre filter (the board is ranked within the genre; no genre = every
-- movie), the result columns, the limit (1..100), and who may call it (anon
-- and authenticated; it only returns aggregates, never anyone's list).
--
-- Additive and safe to run twice. Production needs 20261201000000 and then
-- this file, together with the frontend that uses them.

drop function if exists public.get_leaderboard(text, text, integer);

create or replace function public.get_leaderboard(
  p_period text default 'weekly',
  p_category text default 'highest',
  p_limit integer default 10,
  p_genre text default null
)
returns table (
  movie_id     integer,
  title        text,
  year         integer,
  poster_path  text,
  score        numeric,
  rankers      bigint,
  rank         bigint,
  genres       text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_cutoff timestamptz;
  v_genre  text := nullif(btrim(coalesce(p_genre, '')), '');
begin
  if p_period is null or p_period not in ('all', 'monthly', 'weekly') then
    raise exception 'get_leaderboard: unknown period %', coalesce(quote_literal(p_period), 'NULL')
      using errcode = '22023', hint = 'Use all, monthly or weekly.';
  end if;
  if p_category is null or p_category not in ('highest', 'watched') then
    raise exception 'get_leaderboard: unknown category %', coalesce(quote_literal(p_category), 'NULL')
      using errcode = '22023', hint = 'Use highest or watched.';
  end if;

  -- NULL = no lower bound (All Time). Only 'all' can get here with NULL.
  v_cutoff := case p_period
                when 'weekly' then now() - interval '7 days'
                when 'monthly' then now() - interval '30 days'
              end;

  return query
  with scored as (
    select s.movie_id, s.user_id, s.score as user_score
    from public.user_movie_scores() s
    -- The score is worked out over everyone's whole list; only then are
    -- rankings outside the window dropped, so a movie's score doesn't depend
    -- on the period.
    where v_cutoff is null or s.created_at >= v_cutoff
  ),
  agg as (
    select sc.movie_id, round(avg(sc.user_score), 1) as score, count(*) as rankers
    from scored sc
    group by sc.movie_id
  )
  select
    m.tmdb_id, m.title, m.year, m.poster_path, a.score, a.rankers,
    row_number() over (
      order by
        case when p_category = 'watched' then a.rankers end desc nulls last,
        a.score desc,
        a.rankers desc,
        m.title
    ) as rank,
    m.genres
  from agg a
  join public.movies m on m.tmdb_id = a.movie_id
  where v_genre is null or v_genre = any (m.genres)
  order by rank
  limit least(greatest(coalesce(p_limit, 10), 1), 100);
end;
$$;

revoke execute on function public.get_leaderboard(text, text, integer, text) from public;
grant execute on function public.get_leaderboard(text, text, integer, text) to anon, authenticated;
