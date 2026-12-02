-- Upcoming releases: bookmarks and the Popular Upcoming leaderboard.
--
-- Bookmarks reuse the watchlist. A bookmark on an upcoming movie is a
-- watchlist row (user_id, movie_id): the primary key already makes it one
-- per user and movie, RLS already lets only the owner add or remove it, and
-- once the movie comes out it simply stays on the watchlist as a normal
-- entry (nothing is deleted or moved). What tells "upcoming" apart is the
-- movie's release date, so:
--
--   1. movies.release_date (date, nullable). TMDb's primary release date.
--      Written only by the server with the service role (api/movies/[id].js
--      when it saves or refreshes a movie, api/movies/upcoming.js when TMDb
--      reports a changed date), never by browsers: movies has no insert or
--      update policy, and none is added here. NULL = unknown = not upcoming.
--   2. get_popular_upcoming(p_limit): the most-bookmarked movies that are
--      still unreleased. "Unreleased" = release_date after today's date in
--      UTC (the day of release counts as released). Ranked by how many
--      distinct users have the movie on their watchlist; ties go to the
--      earliest release date, then the lowest TMDb id, so the order is
--      stable. Movies nobody has saved are not listed. Returns counts only,
--      never who saved what (security definer, like get_leaderboard), and
--      counts everyone's bookmarks, private profiles included, the same way
--      the leaderboard counts everyone's rankings. At most 50 rows.
--   3. A movie that isn't out yet can't be ranked: a trigger on rankings
--      refuses the insert (save_ranking inserts on every save). Reviews need
--      a ranking, so they are covered too. Movies with an unknown date are
--      not affected.
--
-- Additive and safe to run twice. Needs 20261122000000_watchlist_grants.
-- Production: apply with the frontend that reads movies.release_date
-- (src/lib/watchlist.js selects it).

alter table public.movies add column if not exists release_date date;

create index if not exists movies_release_date_idx
  on public.movies (release_date)
  where release_date is not null;

-- For counting bookmarks per movie.
create index if not exists watchlist_movie_idx on public.watchlist (movie_id);


-- =========================================================== Popular Upcoming

create or replace function public.get_popular_upcoming(p_limit integer default 50)
returns table (
  movie_id      integer,
  title         text,
  year          integer,
  poster_path   text,
  genres        text[],
  release_date  date,
  bookmarks     bigint,
  rank          bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with saved as (
    select w.movie_id, count(distinct w.user_id) as bookmarks
    from public.watchlist w
    join public.movies m on m.tmdb_id = w.movie_id
    where m.release_date > (now() at time zone 'utc')::date
    group by w.movie_id
  )
  select
    m.tmdb_id, m.title, m.year, m.poster_path, m.genres, m.release_date, s.bookmarks,
    row_number() over (order by s.bookmarks desc, m.release_date asc, m.tmdb_id asc) as rank
  from saved s
  join public.movies m on m.tmdb_id = s.movie_id
  order by rank
  limit least(greatest(coalesce(p_limit, 50), 1), 50);
$$;

revoke execute on function public.get_popular_upcoming(integer) from public;
grant execute on function public.get_popular_upcoming(integer) to anon, authenticated;


-- =========================================================== no ranking before release

create or replace function public.rankings_require_released()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_release date;
begin
  select m.release_date into v_release from public.movies m where m.tmdb_id = new.movie_id;
  if v_release is not null and v_release > (now() at time zone 'utc')::date then
    raise exception 'This movie isn''t out yet. You can rank it after it''s released on %.', to_char(v_release, 'FMMonth FMDD, YYYY')
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke execute on function public.rankings_require_released() from public, anon, authenticated;

drop trigger if exists rankings_require_released on public.rankings;
create trigger rankings_require_released
  before insert on public.rankings
  for each row execute function public.rankings_require_released();
