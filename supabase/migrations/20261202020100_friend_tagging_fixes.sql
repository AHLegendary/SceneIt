-- Friend tagging, round 2 (fixes from independent QA). Additive; safe to run
-- again. Run after 20261202020000_friend_tagging.sql.
--
--   1. Removing yourself from a mention is sticky: sync_mentions keeps the
--      removed row (a tombstone) even when the author edits the @name out, so
--      editing it back in neither re-tags nor re-notifies.
--   2. The tagged person can only read their mention row directly while the
--      post is visible to them (moderator-hidden posts are not). The author
--      still reads their own.
--   3. Unfriending: a mention between people who are no longer friends stops
--      linking (get_mentions) and its notification leaves the bell, the same
--      as watched-with tags. Becoming friends again brings both back.
--   4. remove_tag / restore_tag(notification id): the "Remove tag" button in
--      the bell and its Undo, for mentions and watched-with tags alike. Only
--      the notification's recipient can use them. Restoring a mention only
--      works while its @name is still in the text.


-- =========================================================== 1. sticky removal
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

  -- A mention the tagged person removed stays as a tombstone even when its
  -- @name is edited out, so editing it back in can't tag them again.
  delete from public.mentions m
  where m.review_id = v_review
    and m.comment_id is not distinct from v_comment
    and m.removed_at is null
    and not (lower(m.handle) = any (tokens));

  foreach tok in array tokens loop
    select count(*) into have
    from public.mentions m
    where m.review_id = v_review and m.comment_id is not distinct from v_comment and m.removed_at is null;
    exit when have >= 10;

    -- Already tagged under this handle, or removed themselves (tombstone).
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



-- =========================================================== 2. who reads mention rows
drop policy if exists "mentions: author or tagged person reads" on public.mentions;
drop policy if exists "mentions: author reads" on public.mentions;
drop policy if exists "mentions: tagged person reads while the post is visible" on public.mentions;

create policy "mentions: author reads"
  on public.mentions for select
  using (auth.uid() = author_id);

-- The subqueries run as the caller, so the reviews / review_comments select
-- policies (private profiles, moderator-hidden posts) apply.
create policy "mentions: tagged person reads while the post is visible"
  on public.mentions for select
  using (
    auth.uid() = mentioned_id
    and removed_at is null
    and exists (select 1 from public.reviews r where r.id = review_id and r.hidden_at is null)
    and (
      comment_id is null
      or exists (select 1 from public.review_comments c where c.id = comment_id and c.hidden_at is null)
    )
  );


-- =========================================================== 3. unfriended = not linked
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
    -- Unfriended: the text stays, but it no longer links (same as watched-with).
    and public.are_friends(m.author_id, m.mentioned_id)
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
        and public.are_friends(m.author_id, m.mentioned_id)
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




-- =========================================================== 4. remove / restore a tag from the bell

-- Takes you off the post or watched-with tag a notification is about.
-- Returns true if something changed.
create or replace function public.remove_tag(p_notification_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  n public.notifications;
  changed integer := 0;
begin
  if uid is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  select * into n from public.notifications x where x.id = p_notification_id and x.recipient_id = uid;
  if not found then
    return false;
  end if;
  if n.type = 'mention' then
    update public.mentions m
    set removed_at = now()
    where m.mentioned_id = uid
      and m.review_id = n.review_id
      and m.comment_id is not distinct from n.comment_id
      and m.removed_at is null;
    get diagnostics changed = row_count;
  elsif n.type = 'watched_with' then
    update public.watched_with w
    set removed_at = now()
    where w.friend_id = uid
      and w.user_id = n.actor_id
      and w.movie_id = n.movie_id
      and w.removed_at is null;
    get diagnostics changed = row_count;
  end if;
  return changed > 0;
end;
$$;

-- Undo of remove_tag. A mention comes back only while its @name is still in
-- the text; a watched-with tag only while the movie is still ranked.
create or replace function public.restore_tag(p_notification_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  n public.notifications;
  changed integer := 0;
begin
  if uid is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  select * into n from public.notifications x where x.id = p_notification_id and x.recipient_id = uid;
  if not found then
    return false;
  end if;
  if n.type = 'mention' then
    update public.mentions m
    set removed_at = null
    where m.mentioned_id = uid
      and m.review_id = n.review_id
      and m.comment_id is not distinct from n.comment_id
      and m.removed_at is not null
      and lower(m.handle) = any (public.mention_handles(
        case
          when m.comment_id is null then (select r.body from public.reviews r where r.id = m.review_id)
          else (select c.body from public.review_comments c where c.id = m.comment_id)
        end
      ));
    get diagnostics changed = row_count;
  elsif n.type = 'watched_with' then
    update public.watched_with w
    set removed_at = null
    where w.friend_id = uid
      and w.user_id = n.actor_id
      and w.movie_id = n.movie_id
      and w.removed_at is not null
      and exists (select 1 from public.rankings k where k.user_id = w.user_id and k.movie_id = w.movie_id);
    get diagnostics changed = row_count;
  end if;
  return changed > 0;
end;
$$;

revoke execute on function public.remove_tag(uuid) from public, anon;
revoke execute on function public.restore_tag(uuid) from public, anon;
grant execute on function public.remove_tag(uuid) to authenticated;
grant execute on function public.restore_tag(uuid) to authenticated;
