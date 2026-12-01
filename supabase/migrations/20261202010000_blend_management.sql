-- Movie Blend: owner-only group management.
--
--   1. blends.name: an optional name the owner picks. Null means "use the
--      members' names", which is what every blend showed before.
--   2. blend_invites.status gets 'cancelled' (the owner took the invite back).
--   3. get_my_blends also returns the name and member ids (for avatars).
--      get_blend_sent_invites also returns expires_at.
--   4. rename_blend, remove_blend_member, cancel_blend_invite: owner only,
--      checked here (security definer, auth.uid()), like invite_to_blend.
--      Clients still can't write these tables directly (20261104000000).
--
-- Unchanged on purpose: the 5-person cap (trigger + advisory lock), invite
-- expiry, and leaving (a member leaves; the owner leaving disbands the blend,
-- 20261112000000_blend_revisions.sql). Removing a member takes the same
-- advisory lock as joining and leaving, so it can't race them.
--
-- Additive and safe to run twice.


-- =========================================================== 1. name

alter table public.blends add column if not exists name text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'blends_name_check' and conrelid = 'public.blends'::regclass) then
    alter table public.blends
      add constraint blends_name_check
      check (name is null or (name = btrim(name) and char_length(name) between 1 and 40));
  end if;
end;
$$;

-- Longest name the UI offers; keep in step with BLEND_NAME_MAX in src/features/blends/blends.js.
create or replace function public.blend_name_max()
returns integer
language sql
immutable
security invoker
set search_path = ''
as $$
  select 40;
$$;


-- =========================================================== 2. cancelled invites

alter table public.blend_invites drop constraint if exists blend_invites_status_check;
alter table public.blend_invites
  add constraint blend_invites_status_check
  check (status in ('pending', 'accepted', 'declined', 'expired', 'cancelled'));


-- =========================================================== 3. reads

drop function if exists public.get_my_blends();

create function public.get_my_blends()
returns table (
  blend_id          uuid,
  name              text,
  owner_id          uuid,
  owner_username    text,
  member_ids        uuid[],
  member_usernames  text[],
  member_count      bigint,
  created_at        timestamptz,
  joined_at         timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    b.id,
    b.name,
    b.owner_id,
    o.username,
    (select array_agg(m2.user_id order by m2.joined_at, p.username)
     from public.blend_members m2
     join public.profiles p on p.id = m2.user_id
     where m2.blend_id = b.id),
    (select array_agg(p.username order by m2.joined_at, p.username)
     from public.blend_members m2
     join public.profiles p on p.id = m2.user_id
     where m2.blend_id = b.id),
    (select count(*) from public.blend_members m3 where m3.blend_id = b.id),
    b.created_at,
    me.joined_at
  from public.blend_members me
  join public.blends b on b.id = me.blend_id
  join public.profiles o on o.id = b.owner_id
  where me.user_id = auth.uid()
  order by me.joined_at desc;
$$;

drop function if exists public.get_blend_sent_invites(uuid);

create function public.get_blend_sent_invites(p_blend_id uuid)
returns table (
  invite_id         uuid,
  invitee_id        uuid,
  invitee_username  text,
  status            text,
  created_at        timestamptz,
  expires_at        timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select latest.id, latest.invitee_id, p.username, latest.status, latest.created_at, latest.expires_at
  from (
    select distinct on (i.invitee_id)
      i.id,
      i.invitee_id,
      case when i.status = 'pending' and i.expires_at <= now() then 'expired' else i.status end as status,
      i.created_at,
      i.expires_at
    from public.blend_invites i
    where i.blend_id = p_blend_id
      and i.inviter_id = auth.uid()
    order by i.invitee_id, i.created_at desc
  ) latest
  join public.profiles p on p.id = latest.invitee_id
  where latest.status <> 'accepted'
    and public.is_blend_member(p_blend_id)
    -- Someone who joined, was removed and then invited again shows the new invite;
    -- a current member never shows as invited.
    and not exists (
      select 1 from public.blend_members m
      where m.blend_id = p_blend_id and m.user_id = latest.invitee_id
    )
  order by latest.created_at desc;
$$;


-- =========================================================== 4. owner actions

-- Locks the blend and checks the caller owns it. Non-members get the same
-- answer as a missing blend. Internal helper for the functions below.
create or replace function public.lock_owned_blend(p_blend_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  blend_owner uuid;
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_blend_id::text, 0));

  select b.owner_id into blend_owner from public.blends b where b.id = p_blend_id;
  if blend_owner is null or not public.is_blend_member(p_blend_id) then
    raise exception 'blend_not_found' using errcode = 'P0002';
  end if;
  if blend_owner <> uid then
    raise exception 'not_blend_owner' using errcode = '42501';
  end if;
end;
$$;

-- Renames the blend. Blank (or null) goes back to the members' names.
-- Returns the stored name (null for the default).
create or replace function public.rename_blend(p_blend_id uuid, p_name text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean text := nullif(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), '');
begin
  perform public.lock_owned_blend(p_blend_id);

  if clean is not null and char_length(clean) > public.blend_name_max() then
    raise exception 'name_invalid' using errcode = '22023';
  end if;

  update public.blends b set name = clean where b.id = p_blend_id;
  return clean;
end;
$$;

-- The owner removes another member. Their pending invites for this blend go
-- with them (only the owner can invite today, so normally there are none).
-- The owner can't remove themselves: that's leave_blend, which disbands.
create or replace function public.remove_blend_member(p_blend_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.lock_owned_blend(p_blend_id);

  if p_user_id is null or p_user_id = auth.uid() then
    raise exception 'cannot_remove_owner' using errcode = '22023';
  end if;

  delete from public.blend_members m where m.blend_id = p_blend_id and m.user_id = p_user_id;
  if not found then
    raise exception 'not_member' using errcode = 'P0002';
  end if;

  update public.blend_invites i
  set status = 'cancelled'
  where i.blend_id = p_blend_id and i.inviter_id = p_user_id and i.status = 'pending';
end;
$$;

-- The owner takes back an invite that hasn't been answered. Its notification
-- is marked read by the existing status trigger (20261117000000_notifications.sql).
create or replace function public.cancel_blend_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_blend_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;

  select i.blend_id into target_blend_id from public.blend_invites i where i.id = p_invite_id;
  if target_blend_id is null then
    raise exception 'invite_invalid' using errcode = 'P0001';
  end if;

  perform public.lock_owned_blend(target_blend_id);

  update public.blend_invites i
  set status = 'cancelled'
  where i.id = p_invite_id and i.status = 'pending';
  if not found then
    raise exception 'invite_invalid' using errcode = 'P0001';
  end if;
end;
$$;


-- =========================================================== grants

revoke execute on function public.blend_name_max() from public, anon, authenticated;
revoke execute on function public.lock_owned_blend(uuid) from public, anon, authenticated;

revoke execute on function public.get_my_blends() from public, anon;
revoke execute on function public.get_blend_sent_invites(uuid) from public, anon;
revoke execute on function public.rename_blend(uuid, text) from public, anon;
revoke execute on function public.remove_blend_member(uuid, uuid) from public, anon;
revoke execute on function public.cancel_blend_invite(uuid) from public, anon;

grant execute on function public.get_my_blends() to authenticated;
grant execute on function public.get_blend_sent_invites(uuid) to authenticated;
grant execute on function public.rename_blend(uuid, text) to authenticated;
grant execute on function public.remove_blend_member(uuid, uuid) to authenticated;
grant execute on function public.cancel_blend_invite(uuid) to authenticated;
