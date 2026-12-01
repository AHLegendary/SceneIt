-- Community redesign (Reviews + Movie Leaderboard). Additive: nothing existing
-- changes meaning, and the current frontend keeps working after this runs
-- (every new function argument has a default; new result columns are ignored).
--
--   1. Likes. review_likes and comment_likes: one row per (person, review) and
--      per (person, comment). set_review_like / set_comment_like add or remove
--      your like and return the real total, so the heart count on screen comes
--      from the database. Only people who may see the review or comment can
--      like it (same rules as reading it: private profiles, hidden posts).
--   2. get_review_feed: an optional search (p_query) over the movie title and
--      the reviewer's username. Never the review text, so a search can't
--      surface a spoiler. Each row also carries like_count and liked_by_me.
--   3. get_review_comments: each comment carries like_count and liked_by_me.
--   4. get_leaderboard: p_period 'all' (no time window; same score formula),
--      an optional genre (the board is ranked within that genre), and each
--      movie's genres.
--
-- Local first: this is applied to a local database for review. Run it on the
-- hosted project only together with deploying the frontend that uses it.


-- =========================================================== 1. likes

create table public.review_likes (
  review_id   uuid not null references public.reviews (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (review_id, user_id)
);
create index review_likes_user_idx on public.review_likes (user_id);

create table public.comment_likes (
  comment_id  uuid not null references public.review_comments (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (comment_id, user_id)
);
create index comment_likes_user_idx on public.comment_likes (user_id);

alter table public.review_likes enable row level security;
alter table public.comment_likes enable row level security;

-- Who liked what is not public: you can read your own likes. Totals come from
-- the functions below, which count without revealing names.
create policy "read own review likes" on public.review_likes
  for select to authenticated using (user_id = auth.uid());
create policy "read own comment likes" on public.comment_likes
  for select to authenticated using (user_id = auth.uid());

-- You can add and remove only your own likes, and only on posts you can see
-- (the reviews / review_comments policies decide that inside the subquery).
create policy "like visible reviews" on public.review_likes
  for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.reviews r where r.id = review_id and r.hidden_at is null));
create policy "unlike own review likes" on public.review_likes
  for delete to authenticated using (user_id = auth.uid());
create policy "like visible comments" on public.comment_likes
  for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.review_comments c where c.id = comment_id and c.hidden_at is null));
create policy "unlike own comment likes" on public.comment_likes
  for delete to authenticated using (user_id = auth.uid());

revoke all on public.review_likes, public.comment_likes from anon, authenticated;
grant select, insert, delete on public.review_likes, public.comment_likes to authenticated;


-- set_review_like(review, liked): liked = true adds your like (a second like
-- is a no-op), false removes it. Returns your state and the new total.
-- Errors: 'not_authenticated' (28000), 'not_found' (P0002) when the review
-- doesn't exist or you may not see it.
create function public.set_review_like(p_review_id uuid, p_liked boolean)
returns table (liked boolean, like_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (
    select 1 from public.reviews r
    where r.id = p_review_id
      and public.can_view_user(r.user_id)
      and r.hidden_at is null
  ) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  if p_liked then
    insert into public.review_likes (review_id, user_id) values (p_review_id, me)
    on conflict do nothing;
  else
    delete from public.review_likes where review_id = p_review_id and user_id = me;
  end if;

  return query
  select
    exists (select 1 from public.review_likes l where l.review_id = p_review_id and l.user_id = me),
    (select count(*)::integer from public.review_likes l where l.review_id = p_review_id);
end;
$$;

-- Same for a comment or reply. Hidden comments (and comments on hidden
-- reviews) can't be liked.
create function public.set_comment_like(p_comment_id uuid, p_liked boolean)
returns table (liked boolean, like_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (
    select 1
    from public.review_comments c
    join public.reviews r on r.id = c.review_id
    where c.id = p_comment_id
      and c.hidden_at is null
      and r.hidden_at is null
      and public.can_view_user(r.user_id)
  ) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  if p_liked then
    insert into public.comment_likes (comment_id, user_id) values (p_comment_id, me)
    on conflict do nothing;
  else
    delete from public.comment_likes where comment_id = p_comment_id and user_id = me;
  end if;

  return query
  select
    exists (select 1 from public.comment_likes l where l.comment_id = p_comment_id and l.user_id = me),
    (select count(*)::integer from public.comment_likes l where l.comment_id = p_comment_id);
end;
$$;

revoke execute on function public.set_review_like(uuid, boolean) from public, anon;
revoke execute on function public.set_comment_like(uuid, boolean) from public, anon;
grant execute on function public.set_review_like(uuid, boolean) to authenticated;
grant execute on function public.set_comment_like(uuid, boolean) to authenticated;


-- =========================================================== 2. review feed
-- New argument p_query and two new columns, so the function is replaced.
-- The visibility rules are unchanged from 20261119000000_moderation_hidden.

drop function public.get_review_feed(text, text, integer, integer);

create function public.get_review_feed(
  p_scope   text default 'everyone',
  p_sort    text default 'recent',
  p_limit   integer default 20,
  p_offset  integer default 0,
  p_query   text default null
)
returns table (
  id             uuid,
  user_id        uuid,
  username       text,
  movie_id       integer,
  title          text,
  year           integer,
  poster_path    text,
  genres         text[],
  overview       text,
  body           text,
  is_spoiler     boolean,
  created_at     timestamptz,
  updated_at     timestamptz,
  comment_count  integer,
  score          numeric,
  like_count     integer,
  liked_by_me    boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  -- The search as a LIKE pattern: % and _ typed by the user are literal.
  pattern text := case
    when nullif(btrim(coalesce(p_query, '')), '') is null then null
    else '%' || replace(replace(replace(left(btrim(p_query), 100), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  end;
begin
  if p_scope not in ('everyone', 'friends') then
    raise exception 'Scope must be everyone or friends' using errcode = '22023';
  end if;
  if p_sort not in ('recent', 'discussed') then
    raise exception 'Sort must be recent or discussed' using errcode = '22023';
  end if;
  p_limit := least(greatest(coalesce(p_limit, 20), 1), 200);
  p_offset := greatest(coalesce(p_offset, 0), 0);

  return query
  with comments as (
    select c.review_id, count(*)::integer as n
    from public.review_comments c
    where c.hidden_at is null
    group by c.review_id
  ),
  -- The page itself: visible reviews, in order, with `pos` to keep the order
  -- through the joins below.
  page as (
    select
      r.id, r.user_id, r.movie_id, r.body, r.is_spoiler, r.created_at, r.updated_at,
      coalesce(cm.n, 0) as comment_count,
      row_number() over (
        order by
          case when p_sort = 'discussed' then coalesce(cm.n, 0) end desc nulls last,
          r.created_at desc,
          r.id desc
      ) as pos
    from public.reviews r
    left join comments cm on cm.review_id = r.id
    where public.can_view_user(r.user_id)
      and r.hidden_at is null
      and (
        p_scope = 'everyone'
        or (auth.uid() is not null
            and r.user_id <> auth.uid()
            and public.are_friends(auth.uid(), r.user_id))
      )
      -- Search: movie title or username, never the review text.
      and (
        pattern is null
        or exists (select 1 from public.movies sm where sm.tmdb_id = r.movie_id and sm.title ilike pattern)
        or exists (select 1 from public.profiles sp where sp.id = r.user_id and sp.username ilike pattern)
      )
    order by pos
    limit p_limit offset p_offset
  ),
  authors as (
    select distinct pg.user_id from page pg
  ),
  -- An empty page must pass an empty list: null would mean "everyone".
  scores as (
    select s.user_id, s.movie_id, s.score
    from public.user_movie_scores(coalesce((select array_agg(a.user_id) from authors a), '{}'::uuid[])) s
  ),
  ranked as (
    select rk.user_id, count(*) as n
    from public.rankings rk
    where rk.user_id in (select a.user_id from authors a)
    group by rk.user_id
  ),
  likes as (
    select l.review_id, count(*)::integer as n, bool_or(l.user_id = auth.uid()) as mine
    from public.review_likes l
    where l.review_id in (select pg.id from page pg)
    group by l.review_id
  )
  select
    pg.id, pg.user_id, p.username, pg.movie_id,
    m.title, m.year, m.poster_path, m.genres, m.overview,
    pg.body, pg.is_spoiler, pg.created_at, pg.updated_at,
    pg.comment_count,
    case when rkd.n >= 10 then round(sc.score, 1) end,
    coalesce(lk.n, 0),
    coalesce(lk.mine, false)
  from page pg
  join public.profiles p on p.id = pg.user_id
  join public.movies m on m.tmdb_id = pg.movie_id
  left join scores sc on sc.user_id = pg.user_id and sc.movie_id = pg.movie_id
  left join ranked rkd on rkd.user_id = pg.user_id
  left join likes lk on lk.review_id = pg.id
  order by pg.pos;
end;
$$;

revoke execute on function public.get_review_feed(text, text, integer, integer, text) from public;
grant execute on function public.get_review_feed(text, text, integer, integer, text) to anon, authenticated;


-- =========================================================== 3. comments
-- Two more columns. Same rows and masking as 20261119000000_moderation_hidden.

drop function public.get_review_comments(uuid);

create function public.get_review_comments(p_review_id uuid)
returns table (
  id            uuid,
  review_id     uuid,
  user_id       uuid,
  parent_id     uuid,
  body          text,
  created_at    timestamptz,
  updated_at    timestamptz,
  username      text,
  is_hidden     boolean,
  hidden_reason text,
  like_count    integer,
  liked_by_me   boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    c.id,
    c.review_id,
    case when not m.masked then c.user_id end,
    c.parent_id,
    case when not m.masked then c.body end,
    c.created_at,
    c.updated_at,
    case when not m.masked then p.username end,
    c.hidden_at is not null,
    case when not m.masked then c.hidden_reason end,
    coalesce(lk.n, 0),
    coalesce(lk.mine, false)
  from public.review_comments c
  join public.reviews r on r.id = c.review_id
  join public.profiles p on p.id = c.user_id
  cross join lateral (
    select (c.hidden_at is not null
            and c.user_id is distinct from auth.uid()
            and not public.is_moderator()) as masked
  ) m
  left join lateral (
    select count(*)::integer as n, bool_or(l.user_id = auth.uid()) as mine
    from public.comment_likes l
    where l.comment_id = c.id
  ) lk on true
  where c.review_id = p_review_id
    and public.can_view_user(r.user_id)
    and (r.hidden_at is null or r.user_id = auth.uid() or public.is_moderator())
  order by c.created_at, c.id;
$$;

revoke execute on function public.get_review_comments(uuid) from public;
grant execute on function public.get_review_comments(uuid) to anon, authenticated;


-- =========================================================== 4. leaderboard
-- 'all' = every ranking, no time window. p_genre (a TMDb genre name, e.g.
-- 'Drama') limits the board to that genre and ranks within it. The score and
-- the order are the same as 20261112000000_blend_revisions.

drop function public.get_leaderboard(text, text, integer);

create function public.get_leaderboard(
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
language sql
stable
security definer
set search_path = ''
as $$
  with scored as (
    select s.movie_id, s.user_id, s.score as user_score
    from public.user_movie_scores() s
    -- The window is worked out over everyone's whole list; only then are old
    -- rankings dropped, so a movie's score doesn't depend on the period.
    where p_period = 'all'
       or s.created_at >= now() - case p_period
                                    when 'weekly' then interval '7 days'
                                    when 'monthly' then interval '30 days'
                                  end
  ),
  agg as (
    select movie_id, round(avg(user_score), 1) as score, count(*) as rankers
    from scored
    group by movie_id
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
  where nullif(btrim(coalesce(p_genre, '')), '') is null or btrim(p_genre) = any (m.genres)
  order by rank
  limit least(greatest(coalesce(p_limit, 10), 1), 100);
$$;

revoke execute on function public.get_leaderboard(text, text, integer, text) from public;
grant execute on function public.get_leaderboard(text, text, integer, text) to anon, authenticated;
