-- Movie Blend management fixes (independent QA, after 20261202010000).
--
--   1. A blend name needs at least one visible character. Whitespace alone
--      still means "use the members' names"; invisible characters alone
--      (zero-width space, joiners, BOM, soft hyphen...) are refused.
--      Length stays in characters (code points), as char_length counts them;
--      the client counts the same way (src/features/blends/blends.js).
--   2. Losing the race for a blend's last seat says 'blend_full'. The winner's
--      join expires the other pending invites (expire_invites_when_blend_full),
--      so the loser used to get 'invite_invalid'. Everything else is unchanged.
--
-- Additive and safe to run twice.


-- =========================================================== 1. visible names

-- The name with invisible format characters and whitespace removed. Empty
-- means nothing would show. Keep in step with visibleText() in blends.js.
create or replace function public.blend_name_visible(p_name text)
returns text
language sql
immutable
security invoker
set search_path = ''
as $$
  select regexp_replace(
    coalesce(p_name, ''),
    '[\s­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ]',
    '',
    'g'
  );
$$;

revoke execute on function public.blend_name_visible(text) from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'blends_name_visible_check' and conrelid = 'public.blends'::regclass) then
    alter table public.blends
      add constraint blends_name_visible_check
      check (name is null or public.blend_name_visible(name) <> '');
  end if;
end;
$$;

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

  if clean is not null and (char_length(clean) > public.blend_name_max() or public.blend_name_visible(clean) = '') then
    raise exception 'name_invalid' using errcode = '22023';
  end if;

  update public.blends b set name = clean where b.id = p_blend_id;
  return clean;
end;
$$;


-- =========================================================== 2. last seat

create or replace function public.respond_to_blend_invite(p_invite_id uuid, p_accept boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  target_blend_id uuid;
  invite public.blend_invites%rowtype;
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  if p_accept is null then
    raise exception 'invite_invalid' using errcode = '22023';
  end if;

  select i.blend_id into target_blend_id
  from public.blend_invites i
  where i.id = p_invite_id and i.invitee_id = uid;

  if target_blend_id is null then
    raise exception 'invite_invalid' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(target_blend_id::text, 0));

  -- Read again under the lock: the blend may have been deleted while waiting.
  select * into invite
  from public.blend_invites i
  where i.id = p_invite_id and i.invitee_id = uid;

  if not found then
    raise exception 'invite_invalid' using errcode = 'P0001';
  end if;
  -- Someone took the last seat first: their join expired this invite.
  if invite.status = 'expired'
     and (select count(*) from public.blend_members m where m.blend_id = target_blend_id)
         >= public.blend_max_members() then
    raise exception 'blend_full' using errcode = 'P0001';
  end if;
  if invite.status <> 'pending' then
    raise exception 'invite_invalid' using errcode = 'P0001';
  end if;
  if invite.expires_at <= now() then
    raise exception 'invite_expired' using errcode = 'P0001';
  end if;

  if not p_accept then
    update public.blend_invites i set status = 'declined' where i.id = p_invite_id;
    return target_blend_id;
  end if;

  if not public.are_friends(invite.inviter_id, uid) then
    raise exception 'invite_invalid' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.blend_members m
    where m.blend_id = target_blend_id and m.user_id = uid
  ) then
    raise exception 'already_member' using errcode = 'P0001';
  end if;
  if (select count(*) from public.blend_members m where m.blend_id = target_blend_id)
     >= public.blend_max_members() then
    raise exception 'blend_full' using errcode = 'P0001';
  end if;

  update public.blend_invites i set status = 'accepted' where i.id = p_invite_id;
  insert into public.blend_members (blend_id, user_id) values (target_blend_id, uid);

  return target_blend_id;
end;
$$;

revoke execute on function public.respond_to_blend_invite(uuid, boolean) from public, anon;
grant execute on function public.rename_blend(uuid, text) to authenticated;
grant execute on function public.respond_to_blend_invite(uuid, boolean) to authenticated;
