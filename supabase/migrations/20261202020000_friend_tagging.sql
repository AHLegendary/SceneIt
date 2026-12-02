-- Friend tagging: @mentions in reviews and comments, and "Watched with" tags
-- on a ranked movie, with their notifications.
--
--   1. mentions       who an @username in a review or comment points at. The
--                     text itself stays plain text; this table holds the
--                     immutable user id behind each @handle.
--   2. sync_mentions  a trigger on reviews and review_comments that keeps the
--                     table in step with the text, in the same transaction as
--                     the save. The app never writes mentions itself, so it
--                     can't tag a stranger: only an @username of one of the
--                     author's current (accepted) friends becomes a mention,
--                     never the author, at most 10 per post.
--   3. watched_with   friends you watched a movie with, tied to (you, movie).
--                     Written only through set_watched_with(), which checks
--                     that the movie is ranked and that everyone is a friend.
--                     Reranking keeps it (one row per friend, so no
--                     duplicates); unranking the movie removes it.
--   4. notifications  two new types, 'mention' and 'watched_with', created by
--                     triggers only, at most once per person per post / per
--                     movie (partial unique indexes), never for yourself, and
--                     not at all when the same comment already notified that
--                     person as a 'comment' or 'reply'.
--   5. reads          get_mentions() for drawing the links, get_watched_with()
--                     to fill in the ranking flow, and the notification
--                     functions extended for the new types.
--   6. untag          the tagged person can take themselves off a post or a
--                     watched-with tag (remove_my_mention,
--                     remove_my_watched_with). The author untags by editing.
--
-- Visibility: a mention is only returned (and its notification only shown)
-- while the post is visible to the reader under the existing rules: the
-- author's profile is visible to them, and the review/comment is not hidden by
-- a moderator (except to its author and moderators). A mention or watched-with
-- notification whose target is gone, hidden or untagged is left out of the
-- bell entirely, so nothing about it leaks; its row stays so that tagging the
-- same person again on the same post never notifies twice.
--
-- Deploy order: run this file FIRST, then deploy the frontend. The old
-- frontend keeps working: it doesn't call the new functions, and shows an
-- unknown notification type as "<someone> did something".
--
-- Additive only: two new tables, one new nullable column on notifications,
-- new functions and triggers. notification_available, get_notifications and
-- open_notification are replaced with the same signatures (grants stay).


-- =========================================================== 0. the @handle pattern
-- An @ that isn't glued to a word before it (so e-mail addresses don't count),
-- then a username (3 to 20 of A-Z a-z 0-9 _, like profiles.username), not
-- followed by another username character. src/lib/mentions.js has the same
-- pattern (MENTION_PATTERN); tests/unit/mentionsSql.test.js fails if they drift.
create or replace function public.mention_pattern()
returns text
language sql
immutable
set search_path = ''
as $$
  select '(?<![A-Za-z0-9_])@([A-Za-z0-9_]{3,20})(?![A-Za-z0-9_])'::text;
$$;

-- The distinct handles in a text, lowercased, in order of first appearance.
create or replace function public.mention_handles(p_body text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(h.tok order by h.first_at), '{}')
  from (
    select lower(m.t[1]) as tok, min(m.ord) as first_at
    from regexp_matches(coalesce(p_body, ''), public.mention_pattern(), 'g') with ordinality as m(t, ord)
    group by 1
  ) h;
$$;

revoke execute on function public.mention_pattern() from public, anon, authenticated;
revoke execute on function public.mention_handles(text) from public, anon, authenticated;


-- =========================================================== 1. mentions

create table if not exists public.mentions (
  id            uuid primary key default gen_random_uuid(),
  author_id     uuid not null references public.profiles (id) on delete cascade,
  mentioned_id  uuid not null references public.profiles (id) on delete cascade,
  -- Always the review; comment_id too when the mention is in a comment.
  review_id     uuid not null references public.reviews (id) on delete cascade,
  comment_id    uuid references public.review_comments (id) on delete cascade,
  -- The @handle as it was written (the username at the time). Kept when the
  -- person later renames, so the old text still links to the same user.
  handle        text not null check (handle ~ '^[A-Za-z0-9_]{3,20}$'),
  created_at    timestamptz not null default now(),
  -- Set when the tagged person removed themselves. The row stays so the next
  -- edit of the post doesn't tag (and notify) them again.
  removed_at    timestamptz,
  check (author_id <> mentioned_id)
);

-- One mention per person per post. (A review's own mentions have comment_id
-- null, so the index folds null into a fixed value.)
create unique index if not exists mentions_target_person_idx on public.mentions (
  review_id, coalesce(comment_id, '00000000-0000-0000-0000-000000000000'::uuid), mentioned_id
);
create index if not exists mentions_comment_idx on public.mentions (comment_id) where comment_id is not null;
create index if not exists mentions_mentioned_idx on public.mentions (mentioned_id);

alter table public.mentions enable row level security;

-- The author and the person tagged may read the row. Everyone else reads
-- mentions through get_mentions(), which applies the post's visibility.
drop policy if exists "mentions: author or tagged person reads" on public.mentions;
create policy "mentions: author or tagged person reads"
  on public.mentions for select
  using (auth.uid() in (author_id, mentioned_id));

-- No insert/update/delete for the app: only the sync trigger and the
-- functions below write here.
revoke all on public.mentions from anon, authenticated;
grant select on public.mentions to authenticated;


-- =========================================================== 2. keep mentions in step with the text

-- After a review or comment is written or its text edited:
--   * mentions whose @handle is no longer in the text are deleted (that is
--     how the author untags someone: edit the @name out);
--   * each new @handle that is the username of one of the author's current
--     friends (not the author) becomes a mention, up to 10 per post.
-- An @name that isn't a friend just stays plain text. Runs as the owner: the
-- app has no write access to mentions.
create or replace function public.sync_mentions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_review  uuid;
  v_comment uuid;
  tokens    text[];
  tok       text;
  target    uuid;
  target_name text;
  have      integer;
begin
  if tg_table_name = 'reviews' then
    v_review := new.id;
    v_comment := null;
  else
    v_review := new.review_id;
    v_comment := new.id;
  end if;

  tokens := public.mention_handles(new.body);

  delete from public.mentions m
  where m.review_id = v_review
    and m.comment_id is not distinct from v_comment
    and not (lower(m.handle) = any (tokens));

  foreach tok in array tokens loop
    select count(*) into have
    from public.mentions m
    where m.review_id = v_review and m.comment_id is not distinct from v_comment;
    exit when have >= 10;

    -- Already tagged under this handle (also when they removed themselves).
    continue when exists (
      select 1 from public.mentions m
      where m.review_id = v_review
        and m.comment_id is not distinct from v_comment
        and lower(m.handle) = tok
    );

    target := null;
    select p.id, p.username into target, target_name
    from public.profiles p
    where lower(p.username) = tok;

    continue when target is null
      or target = new.user_id
      or not public.are_friends(new.user_id, target);

    insert into public.mentions (author_id, mentioned_id, review_id, comment_id, handle)
    values (new.user_id, target, v_review, v_comment, target_name)
    on conflict do nothing;
  end loop;

  return null;
end;
$$;

revoke execute on function public.sync_mentions() from public, anon, authenticated;

-- AFTER triggers on the same table run in name order. On review_comments this
-- one ("review_comments_sync_mentions") comes after "review_comments_notify",
-- so a comment's own 'comment' / 'reply' notification already exists when the
-- mention trigger checks for it (see notify_on_mention).
drop trigger if exists reviews_sync_mentions on public.reviews;
create trigger reviews_sync_mentions
  after insert or update of body on public.reviews
  for each row execute function public.sync_mentions();

drop trigger if exists review_comments_sync_mentions on public.review_comments;
create trigger review_comments_sync_mentions
  after insert or update of body on public.review_comments
  for each row execute function public.sync_mentions();


-- =========================================================== 3. watched with

create table if not exists public.watched_with (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  movie_id    integer not null references public.movies (tmdb_id),
  friend_id   uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  -- Set when the friend removed themselves; kept so a rerank doesn't re-add them.
  removed_at  timestamptz,
  primary key (user_id, movie_id, friend_id),
  check (user_id <> friend_id)
);

create index if not exists watched_with_friend_idx on public.watched_with (friend_id);

alter table public.watched_with enable row level security;

drop policy if exists "watched_with: either person reads" on public.watched_with;
create policy "watched_with: either person reads"
  on public.watched_with for select
  using (auth.uid() in (user_id, friend_id));

revoke all on public.watched_with from anon, authenticated;
grant select on public.watched_with to authenticated;

-- Unranking a movie drops its watched-with tags. save_ranking deletes and
-- re-inserts the ranking row on a rerank, so this is checked at COMMIT
-- (deferred): only if the ranking is really gone by then.
create or replace function public.drop_watched_with_on_unrank()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.rankings r where r.user_id = old.user_id and r.movie_id = old.movie_id
  ) then
    delete from public.watched_with w where w.user_id = old.user_id and w.movie_id = old.movie_id;
  end if;
  return null;
end;
$$;

revoke execute on function public.drop_watched_with_on_unrank() from public, anon, authenticated;

drop trigger if exists rankings_drop_watched_with on public.rankings;
create constraint trigger rankings_drop_watched_with
  after delete on public.rankings
  deferrable initially deferred
  for each row execute function public.drop_watched_with_on_unrank();


-- Who you watched a movie with, as you see it in the ranking flow.
create or replace function public.get_watched_with(p_movie_id integer)
returns table (user_id uuid, username text)
language sql
stable
security definer
set search_path = ''
as $$
  select w.friend_id, p.username
  from public.watched_with w
  join public.profiles p on p.id = w.friend_id
  where auth.uid() is not null
    and w.user_id = auth.uid()
    and w.movie_id = p_movie_id
    and w.removed_at is null
  order by w.created_at, p.username;
$$;

-- Replaces who you watched a ranked movie with by p_user_ids (an empty array
-- clears it). Raises:
--   'not_signed_in'   (28000)
--   'too_many_tags'   more than 10 people (22023)
--   'cannot_tag_self' (22023)
--   'not_ranked'      the movie isn't in your list (P0002)
--   'not_friends'     someone newly added isn't an accepted friend (42501)
-- People already tagged stay valid even if you've since unfriended, so an
-- unchanged list never fails. Someone who removed themselves isn't added back.
-- Returns the list as it now is. Running it twice changes nothing and
-- notifies nobody twice.
create or replace function public.set_watched_with(p_movie_id integer, p_user_ids uuid[])
returns table (user_id uuid, username text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  wanted uuid[];
begin
  if uid is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;

  select coalesce(array_agg(distinct x), '{}') into wanted
  from unnest(coalesce(p_user_ids, '{}')) as x
  where x is not null;

  if cardinality(wanted) > 10 then
    raise exception 'too_many_tags' using errcode = '22023';
  end if;
  if uid = any (wanted) then
    raise exception 'cannot_tag_self' using errcode = '22023';
  end if;
  if not exists (select 1 from public.rankings r where r.user_id = uid and r.movie_id = p_movie_id) then
    raise exception 'not_ranked' using errcode = 'P0002';
  end if;

  -- One writer per (user, movie) at a time.
  perform pg_advisory_xact_lock(hashtextextended('watched_with:' || uid::text || ':' || p_movie_id::text, 0));

  if exists (
    select 1 from unnest(wanted) as x
    where not exists (
      select 1 from public.watched_with w
      where w.user_id = uid and w.movie_id = p_movie_id and w.friend_id = x
    )
    and not public.are_friends(uid, x)
  ) then
    raise exception 'not_friends' using errcode = '42501';
  end if;

  delete from public.watched_with w
  where w.user_id = uid
    and w.movie_id = p_movie_id
    and w.removed_at is null
    and not (w.friend_id = any (wanted));

  insert into public.watched_with (user_id, movie_id, friend_id)
  select uid, p_movie_id, x from unnest(wanted) as x
  on conflict do nothing;

  return query
  select w.friend_id, p.username
  from public.watched_with w
  join public.profiles p on p.id = w.friend_id
  where w.user_id = uid and w.movie_id = p_movie_id and w.removed_at is null
  order by w.created_at, p.username;
end;
$$;


-- =========================================================== 4. untag yourself

-- The tagged person removes themselves from a review (p_comment_id null) or a
-- comment. Returns true if something changed.
create or replace function public.remove_my_mention(p_review_id uuid, p_comment_id uuid default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  n integer;
begin
  if uid is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  update public.mentions m
  set removed_at = now()
  where m.mentioned_id = uid
    and m.review_id = p_review_id
    and m.comment_id is not distinct from p_comment_id
    and m.removed_at is null;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

-- The tagged friend removes themselves from p_user_id's watched-with tag.
create or replace function public.remove_my_watched_with(p_user_id uuid, p_movie_id integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  n integer;
begin
  if uid is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  update public.watched_with w
  set removed_at = now()
  where w.friend_id = uid
    and w.user_id = p_user_id
    and w.movie_id = p_movie_id
    and w.removed_at is null;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;


-- =========================================================== 5. reading mentions

-- The mentions in some reviews (their own text) and comments, for drawing the
-- @links. Only for posts the caller may read right now (same rules as the
-- reviews / review_comments select policies and get_review_comments), and
-- never for a removed tag. username is the person's CURRENT username (the
-- link target); handle is what the text says. At most 100 ids of each kind.
create or replace function public.get_mentions(p_review_ids uuid[] default '{}', p_comment_ids uuid[] default '{}')
returns table (
  review_id   uuid,
  comment_id  uuid,
  user_id     uuid,
  username    text,
  handle      text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if cardinality(coalesce(p_review_ids, '{}')) > 100 or cardinality(coalesce(p_comment_ids, '{}')) > 100 then
    raise exception 'too_many_ids' using errcode = '22023';
  end if;

  return query
  select m.review_id, m.comment_id, m.mentioned_id, p.username, m.handle
  from public.mentions m
  join public.reviews r on r.id = m.review_id
  join public.profiles p on p.id = m.mentioned_id
  left join public.review_comments c on c.id = m.comment_id
  where m.removed_at is null
    and (
      (m.comment_id is null and m.review_id = any (coalesce(p_review_ids, '{}')))
      or (m.comment_id is not null and m.comment_id = any (coalesce(p_comment_ids, '{}')))
    )
    and public.can_view_user(r.user_id)
    and (r.hidden_at is null or r.user_id = auth.uid() or public.is_moderator())
    and (
      m.comment_id is null
      or (c.id is not null and (c.hidden_at is null or c.user_id = auth.uid() or public.is_moderator()))
    )
  order by m.created_at, m.id;
end;
$$;


revoke execute on function public.get_watched_with(integer) from public, anon;
revoke execute on function public.set_watched_with(integer, uuid[]) from public, anon;
revoke execute on function public.remove_my_mention(uuid, uuid) from public, anon;
revoke execute on function public.remove_my_watched_with(uuid, integer) from public, anon;
revoke execute on function public.get_mentions(uuid[], uuid[]) from public;
grant execute on function public.get_watched_with(integer) to authenticated;
grant execute on function public.set_watched_with(integer, uuid[]) to authenticated;
grant execute on function public.remove_my_mention(uuid, uuid) to authenticated;
grant execute on function public.remove_my_watched_with(uuid, integer) to authenticated;
-- Reviews and their comments are readable logged out (public profiles), so
-- their links are too.
grant execute on function public.get_mentions(uuid[], uuid[]) to anon, authenticated;


-- =========================================================== 6. notifications: schema

-- The movie a 'watched_with' notification is about. No foreign key, like the
-- other targets (see 20261117000000_notifications.sql).
alter table public.notifications add column if not exists movie_id integer;

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications
  add constraint notifications_type_check
  check (type in ('comment', 'reply', 'friend_request', 'blend_invite', 'content_hidden', 'mention', 'watched_with'));

alter table public.notifications drop constraint if exists notifications_targets_check;
alter table public.notifications
  add constraint notifications_targets_check
  check (
    (type in ('comment', 'reply') and actor_id is not null and review_id is not null and comment_id is not null)
    or (type = 'friend_request' and actor_id is not null)
    or (type = 'blend_invite' and actor_id is not null and blend_invite_id is not null)
    or (type = 'content_hidden' and actor_id is null and review_id is not null)
    or (type = 'mention' and actor_id is not null and review_id is not null)
    or (type = 'watched_with' and actor_id is not null and movie_id is not null)
  );

-- At most one of each per person and target, whatever happens (retries,
-- edits that drop and re-add a tag, two saves at once).
create unique index if not exists notifications_one_mention_idx
  on public.notifications (recipient_id, review_id, coalesce(comment_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where type = 'mention';
create unique index if not exists notifications_one_watched_with_idx
  on public.notifications (recipient_id, actor_id, movie_id)
  where type = 'watched_with';


-- =========================================================== 7. notifications: triggers

-- A new mention. Skipped when the same comment already notified that person
-- (they're the review's author or the comment being replied to), so a reply
-- that also @mentions its recipient notifies once.
create or replace function public.notify_on_mention()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.mentioned_id = new.author_id then
    return null;
  end if;
  if new.comment_id is not null and exists (
    select 1 from public.notifications n
    where n.recipient_id = new.mentioned_id
      and n.comment_id = new.comment_id
      and n.type in ('comment', 'reply')
  ) then
    return null;
  end if;
  insert into public.notifications (recipient_id, actor_id, type, review_id, comment_id)
  values (new.mentioned_id, new.author_id, 'mention', new.review_id, new.comment_id)
  on conflict do nothing;
  return null;
end;
$$;

drop trigger if exists mentions_notify on public.mentions;
create trigger mentions_notify
  after insert on public.mentions
  for each row execute function public.notify_on_mention();

create or replace function public.notify_on_watched_with()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications (recipient_id, actor_id, type, movie_id)
  values (new.friend_id, new.user_id, 'watched_with', new.movie_id)
  on conflict do nothing;
  return null;
end;
$$;

drop trigger if exists watched_with_notify on public.watched_with;
create trigger watched_with_notify
  after insert on public.watched_with
  for each row execute function public.notify_on_watched_with();

revoke execute on function public.notify_on_mention() from public, anon, authenticated;
revoke execute on function public.notify_on_watched_with() from public, anon, authenticated;


-- =========================================================== 8. is the target still there?
-- Same as 20261120000000_moderation_v2_reports.sql, plus:
--   mention       the tag still exists (not edited out, not removed by them),
--                 the review is visible to them and not hidden, and so is the
--                 comment when it was a comment.
--   watched_with  the tag still exists, the movie is still ranked, and you
--                 are still friends.
create or replace function public.notification_available(n public.notifications)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case n.type
    when 'comment' then exists (
      select 1
      from public.review_comments c
      join public.reviews r on r.id = c.review_id
      where c.id = n.comment_id
        and c.review_id = n.review_id
        and public.can_view_user(r.user_id)
        and c.hidden_at is null and r.hidden_at is null
    )
    when 'reply' then exists (
      select 1
      from public.review_comments c
      join public.reviews r on r.id = c.review_id
      where c.id = n.comment_id
        and c.review_id = n.review_id
        and public.can_view_user(r.user_id)
        and c.hidden_at is null and r.hidden_at is null
    )
    when 'friend_request' then exists (
      select 1
      from public.friendships f
      where f.requester_id = n.actor_id
        and f.addressee_id = n.recipient_id
        and f.status = 'pending'
    )
    when 'blend_invite' then exists (
      select 1
      from public.blend_invites i
      where i.id = n.blend_invite_id
        and i.status = 'pending'
        and i.expires_at > now()
    )
    when 'content_hidden' then case
      when n.comment_id is not null then exists (
        select 1
        from public.review_comments c
        where c.id = n.comment_id and c.review_id = n.review_id
      )
      else exists (select 1 from public.reviews r where r.id = n.review_id)
    end
    when 'mention' then exists (
      select 1
      from public.mentions m
      join public.reviews r on r.id = m.review_id
      left join public.review_comments c on c.id = m.comment_id
      where m.mentioned_id = n.recipient_id
        and m.review_id = n.review_id
        and m.comment_id is not distinct from n.comment_id
        and m.removed_at is null
        and public.can_view_user(r.user_id)
        and r.hidden_at is null
        and (m.comment_id is null or (c.id is not null and c.hidden_at is null))
    )
    when 'watched_with' then exists (
      select 1
      from public.watched_with w
      join public.rankings k on k.user_id = w.user_id and k.movie_id = w.movie_id
      where w.user_id = n.actor_id
        and w.friend_id = n.recipient_id
        and w.movie_id = n.movie_id
        and w.removed_at is null
        and public.are_friends(w.user_id, w.friend_id)
    )
    else false
  end;
$$;


-- =========================================================== 9. get_notifications / open_notification
-- Same functions and columns as before, plus:
--   * 'mention' and 'watched_with' rows whose target isn't available are left
--     out (nothing about an untagged, deleted or hidden post is shown);
--   * a mention's preview is the comment, or the review unless it is marked
--     as a spoiler; watched_with has no preview;
--   * watched_with: movie_title from the notification's movie; review_id is
--     the tagger's review of that movie when there is one you can see, and
--     review_author_username is the tagger (the app links to that review, or
--     to the tagger's profile when there is none).
create or replace function public.get_notifications(p_limit integer default 30)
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
  available              boolean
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
    av.ok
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

create or replace function public.open_notification(p_id uuid)
returns table (
  available              boolean,
  type                   text,
  review_id              uuid,
  comment_id             uuid,
  review_author_username text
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
    end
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
