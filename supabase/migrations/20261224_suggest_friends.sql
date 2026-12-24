-- People to show in Find Friends before anything is searched for.
--
-- Runs with the caller's own rights, so it can never say more than they could
-- look up themselves: hidden lists and blocks count here too. On top of that a
-- friend's list is only used when that friend keeps it open, and someone whose
-- profile is closed is only suggested when they made contact first.
create function public.suggest_friends()
returns table (
  id uuid, username text, display_name text, avatar_uri text,
  reason text, via text, via_count int
)
language sql
stable
security invoker
set search_path = ''
as $$
  with me as (select auth.uid() as id),
  mine as (
    select f.following_id as id from public.follows f where f.follower_id = (select id from me)
  ),
  reactions as (
    select l.user_id, l.created_at from public.likes l
      join public.cries c on c.id = l.cry_id where c.user_id = (select id from me)
    union all
    select h.user_id, h.created_at from public.cry_hugs h
      join public.cries c on c.id = h.cry_id where c.user_id = (select id from me)
    union all
    select m.user_id, m.created_at from public.comments m
      join public.cries c on c.id = m.cry_id where c.user_id = (select id from me)
  ),
  found as (
    select f.follower_id as id, 1 as rank, 'follows_you' as reason,
           null::uuid as via, 0 as via_count, f.created_at as at
      from public.follows f where f.following_id = (select id from me)
    union all
    select r.user_id, 2, 'reacted', null, 0, max(r.created_at) from reactions r group by r.user_id
    union all
    select f.following_id, 3, 'mutual', (array_agg(f.follower_id order by f.created_at))[1],
           count(*)::int, max(f.created_at)
      from public.follows f
      where f.follower_id in (select mine.id from mine) and private.lists_open(f.follower_id)
      group by f.following_id
  ),
  best as (select distinct on (found.id) found.* from found order by found.id, found.rank)
  select p.id, p.username, p.display_name, p.avatar_uri, b.reason, v.display_name, b.via_count
    from best b
    join public.profiles p on p.id = b.id
    left join public.profiles v on v.id = b.via
    where (select id from me) is not null
      and p.id <> (select id from me)
      and p.username is not null
      and p.id not in (select mine.id from mine)
      and (b.reason <> 'mutual' or p.profile_visibility <> 'only_me')
      and not public.blocked_between((select id from me), p.id)
      and not exists (
        select 1 from public.friend_requests q
        where q.status = 'pending'
          and ((q.from_user_id = (select id from me) and q.to_user_id = p.id)
            or (q.to_user_id = (select id from me) and q.from_user_id = p.id))
      )
    order by b.rank, b.via_count desc, b.at desc
    limit 10;
$$;
revoke execute on function public.suggest_friends() from public, anon;
grant execute on function public.suggest_friends() to authenticated;

-- To undo: drop function public.suggest_friends();
