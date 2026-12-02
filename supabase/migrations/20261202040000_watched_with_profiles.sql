-- Watched with, round 3: the profile row and the notification link.
-- Run after 20261202020100_friend_tagging_fixes.sql. Safe to run twice.
--
--   1. get_watched_with_for_user(p_user_id): the movies someone watched with
--      their friends, for the "Watched with friends" row on a profile. It
--      counts both directions, so one tag shows up on both people's profiles:
--      the movies they tagged friends on, and the movies a friend tagged them
--      on. One row per (movie, friend).
--
--      A row is only returned while the tag is live, the same rule the bell
--      uses (notification_available): not removed by the tagged friend, the
--      two are still friends, and the tagger still has the movie ranked. And
--      only when the reader can see BOTH people's profiles (can_view_user), so
--      a private person's movies never show up on a public friend's profile.
--
--   2. get_notifications / open_notification gain a movie_id column (the
--      TMDb id) for 'watched_with' notifications, so a tag on a movie with no
--      review can link to the tagger's profile with that movie picked out
--      (#/u/<name>/watched-with/<movie id>). Other types return null there.
--      Adding a column changes the return type, so both functions are dropped
--      and created again, and their grants are given again. Bodies are
--      otherwise the same as in 20261202020000_friend_tagging.sql.


-- =========================================================== 1. the profile row

create or replace function public.get_watched_with_for_user(p_user_id uuid)
returns table (
  movie_id         integer,
  title            text,
  year             integer,
  poster_path      text,
  genres           text[],
  overview         text,
  release_date     date,
  friend_id        uuid,
  friend_username  text,
  tagged_at        timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    t.movie_id,
    m.title,
    m.year,
    m.poster_path,
    m.genres,
    m.overview,
    m.release_date,
    t.friend_id,
    p.username,
    t.tagged_at
  from (
    -- The other person in each live tag that p_user_id is part of. When both
    -- tagged each other on the same movie, that's one row (the newest tag).
    select
      w.movie_id,
      case when w.user_id = p_user_id then w.friend_id else w.user_id end as friend_id,
      max(w.created_at) as tagged_at
    from public.watched_with w
    join public.rankings k on k.user_id = w.user_id and k.movie_id = w.movie_id
    where p_user_id in (w.user_id, w.friend_id)
      and w.removed_at is null
      and public.are_friends(w.user_id, w.friend_id)
      and public.can_view_user(w.user_id)
      and public.can_view_user(w.friend_id)
    group by 1, 2
  ) t
  join public.movies m on m.tmdb_id = t.movie_id
  join public.profiles p on p.id = t.friend_id
  order by t.tagged_at desc, m.title, p.username;
$$;

-- Profiles can be read logged out (public ones), so anon may call it too;
-- can_view_user decides what anyone gets.
revoke execute on function public.get_watched_with_for_user(uuid) from public;
grant execute on function public.get_watched_with_for_user(uuid) to anon, authenticated;


-- =========================================================== 2. movie_id on notifications

drop function if exists public.get_notifications(integer);
create function public.get_notifications(p_limit integer default 30)
returns table (
  id                     uuid,
  type                   text,
  created_at             timestamptz,
  seen_at                timestamptz,
  read_at                timestamptz,
  actor_username         text,
  review_id              uuid,
  comment_id             uuid,
  review_author_username text,
  movie_title            text,
  preview                text,
  available              boolean,
  movie_id               integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;

  return query
  select
    n.id,
    n.type,
    n.created_at,
    n.seen_at,
    n.read_at,
    actor.username,
    case when n.type = 'watched_with' then case when av.ok then wr.id end else n.review_id end,
    n.comment_id,
    case
      when n.type = 'watched_with' then case when av.ok then actor.username end
      when public.can_view_user(r.user_id)
           and (r.hidden_at is null or r.user_id = auth.uid() or public.is_moderator())
        then author.username
    end,
    case
      when n.type = 'watched_with' then case when av.ok then wm.title end
      when public.can_view_user(r.user_id)
           and (r.hidden_at is null or r.user_id = auth.uid() or public.is_moderator())
        then m.title
    end,
    case
      when not av.ok then null
      when n.type = 'content_hidden' then case when n.comment_id is not null then c.hidden_reason else r.hidden_reason end
      when n.type = 'mention' then case
        when n.comment_id is not null then left(c.body, 120)
        when r.is_spoiler then null
        else left(r.body, 120)
      end
      when n.type = 'watched_with' then null
      else left(c.body, 120)
    end,
    av.ok,
    case when n.type = 'watched_with' and av.ok then n.movie_id end
  from public.notifications n
  left join public.profiles actor on actor.id = n.actor_id
  left join public.reviews r on r.id = n.review_id
  left join public.profiles author on author.id = r.user_id
  left join public.movies m on m.tmdb_id = r.movie_id
  left join public.review_comments c on c.id = n.comment_id
  left join public.movies wm on n.type = 'watched_with' and wm.tmdb_id = n.movie_id
  left join lateral (
    select x.id
    from public.reviews x
    where n.type = 'watched_with'
      and x.user_id = n.actor_id
      and x.movie_id = n.movie_id
      and x.hidden_at is null
      and public.can_view_user(x.user_id)
    limit 1
  ) wr on true
  cross join lateral (select public.notification_available(n) as ok) av
  where n.recipient_id = auth.uid()
    and (n.type not in ('mention', 'watched_with') or av.ok)
  order by n.created_at desc, n.id desc
  limit greatest(1, least(coalesce(p_limit, 30), 100));
end;
$$;

drop function if exists public.open_notification(uuid);
create function public.open_notification(p_id uuid)
returns table (
  available              boolean,
  type                   text,
  review_id              uuid,
  comment_id             uuid,
  review_author_username text,
  movie_id               integer
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;

  update public.notifications n
  set read_at = coalesce(n.read_at, now()),
      seen_at = coalesce(n.seen_at, now())
  where n.id = p_id and n.recipient_id = uid;

  return query
  select
    av.ok,
    n.type,
    case when n.type = 'watched_with' then case when av.ok then wr.id end else n.review_id end,
    n.comment_id,
    case
      when n.type = 'watched_with' then case when av.ok then actor.username end
      when public.can_view_user(r.user_id)
           and (r.hidden_at is null or r.user_id = uid or public.is_moderator())
        then author.username
    end,
    case when n.type = 'watched_with' and av.ok then n.movie_id end
  from public.notifications n
  left join public.profiles actor on actor.id = n.actor_id
  left join public.reviews r on r.id = n.review_id
  left join public.profiles author on author.id = r.user_id
  left join lateral (
    select x.id
    from public.reviews x
    where n.type = 'watched_with'
      and x.user_id = n.actor_id
      and x.movie_id = n.movie_id
      and x.hidden_at is null
      and public.can_view_user(x.user_id)
    limit 1
  ) wr on true
  cross join lateral (select public.notification_available(n) as ok) av
  where n.id = p_id and n.recipient_id = uid;
end;
$$;

revoke execute on function public.get_notifications(integer) from public, anon;
revoke execute on function public.open_notification(uuid) from public, anon;
grant execute on function public.get_notifications(integer) to authenticated;
grant execute on function public.open_notification(uuid) to authenticated;
