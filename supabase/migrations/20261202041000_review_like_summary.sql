-- Read the aggregate for one visible review without exposing who liked it.
create function public.get_review_like_summary(p_review_id uuid)
returns table (liked boolean, like_count integer)
language sql
stable
security definer
set search_path = ''
as $$
  select
    exists (
      select 1 from public.review_likes l
      where l.review_id = r.id and l.user_id = auth.uid()
    ),
    (select count(*)::integer from public.review_likes l where l.review_id = r.id)
  from public.reviews r
  where r.id = p_review_id
    and r.hidden_at is null
    and public.can_view_user(r.user_id);
$$;

revoke execute on function public.get_review_like_summary(uuid) from public;
grant execute on function public.get_review_like_summary(uuid) to anon, authenticated;
