-- Upcoming bookmarks stay private.
--
-- Bookmarks are watchlist rows (20261202031000_upcoming_bookmarks), and the
-- watchlist's read policy lets anyone who may see a profile read its whole
-- watchlist (#/u/<name>/watchlist). That exposed each person's list of
-- upcoming bookmarks. Popular Upcoming must only ever show totals.
--
-- New read rule for public.watchlist:
--   * the owner sees all of their rows, as before;
--   * everyone else (other users and logged-out visitors) sees a row only if
--     they may see the owner (can_view_user, as before) AND the movie is not
--     an upcoming release, i.e. its release_date is unknown or on/before
--     today's date in UTC (the same line get_popular_upcoming uses).
-- Once a movie comes out, its row becomes visible like any other watchlist
-- entry. Insert and delete policies are unchanged. get_popular_upcoming is
-- security definer and still counts every bookmark.
--
-- Replaces the policy "watchlist: visible if owner is visible" from
-- 20261031000000_init_schema. Safe to run twice.

drop policy if exists "watchlist: visible if owner is visible" on public.watchlist;
drop policy if exists "watchlist: visible if owner is visible; upcoming owner only" on public.watchlist;

create policy "watchlist: visible if owner is visible; upcoming owner only"
  on public.watchlist for select
  using (
    user_id = auth.uid()
    or (
      public.can_view_user(user_id)
      and not exists (
        select 1
        from public.movies m
        where m.tmdb_id = watchlist.movie_id
          and m.release_date > (now() at time zone 'utc')::date
      )
    )
  );
