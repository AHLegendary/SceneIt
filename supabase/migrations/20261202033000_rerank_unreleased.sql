-- Reranking a movie whose release date moved into the future.
--
-- rankings_require_released (20261202031000_upcoming_bookmarks) refuses any
-- insert into rankings for an unreleased movie. save_ranking reranks by
-- deleting the user's row and inserting it again, so if TMDb later moves a
-- movie's date into the future (a postponement, a re-release), people who had
-- already ranked it could no longer move it in their list.
--
-- The rule now applies to brand-new rankings only. A delete of a ranking
-- notes "user:movie" in a transaction-local setting; the insert check lets the
-- same user's same movie back in within that transaction (that's a rerank).
-- A new ranking never has such a delete before it in its transaction (the
-- API runs each request in its own transaction and save_ranking only
-- re-inserts the movie it just took out), so the guard still holds for it.
-- Safe to run twice.

create or replace function public.rankings_note_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config(
    'sceneit.removed_rankings',
    coalesce(current_setting('sceneit.removed_rankings', true), '') || old.user_id::text || ':' || old.movie_id::text || ',',
    true
  );
  return old;
end;
$$;

revoke execute on function public.rankings_note_removed() from public, anon, authenticated;

drop trigger if exists rankings_note_removed on public.rankings;
create trigger rankings_note_removed
  after delete on public.rankings
  for each row execute function public.rankings_note_removed();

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
    -- A rerank: the same ranking was taken out earlier in this transaction.
    if position(new.user_id::text || ':' || new.movie_id::text || ',' in coalesce(current_setting('sceneit.removed_rankings', true), '')) > 0 then
      return new;
    end if;
    raise exception 'This movie isn''t out yet. You can rank it after it''s released on %.', to_char(v_release, 'FMMonth FMDD, YYYY')
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke execute on function public.rankings_require_released() from public, anon, authenticated;
