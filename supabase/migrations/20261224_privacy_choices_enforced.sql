-- Privacy choices, enforced by the database and not only by the app.
--
--   "Show my followers and following", "Show who reacted" and "Who can see my
--   profile" were only respected by the app. Anyone logged in could read past
--   them by asking the API directly.
--
-- Older versions of the app keep working: they read the same tables and get
-- fewer rows back. bio and notification_preferences stay readable until those
-- versions are gone, because revoking a column fails their whole request; the
-- app now reads both through the functions at the end.

set local lock_timeout = '5s';

-- Not exposed by the API, unlike everything in public.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, anon;

-- ── Who may see whom ─────────────────────────────────────────────────────────

/* The caller may open this person's profile. */
create or replace function private.profile_open(p_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) = p_id or exists (
    select 1 from public.profiles p
    where p.id = p_id
      and (select auth.uid()) is not null
      and not public.blocked_between((select auth.uid()), p.id)
      and (
        p.profile_visibility = 'everyone'
        or (
          p.profile_visibility = 'followers'
          and exists (select 1 from public.follows f where f.follower_id = (select auth.uid()) and f.following_id = p.id)
          and exists (select 1 from public.follows f where f.follower_id = p.id and f.following_id = (select auth.uid()))
        )
      )
  );
$$;

/* The caller may open this person's lists of followers and following. */
create or replace function private.lists_open(p_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.profile_open(p_id) and exists (
    select 1 from public.profiles p where p.id = p_id and p.show_follow_lists is not false
  );
$$;

/*
 * The caller may know that a follows b: when it is about themselves, or when it
 * stands on a list that is open to them. Whoever owns the list decides, so a
 * private account is still a name on an open one. Blocked people are not.
 */
create or replace function private.follow_visible(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) in (a, b) or (
    (select auth.uid()) is not null
    and not public.blocked_between((select auth.uid()), a)
    and not public.blocked_between((select auth.uid()), b)
    and (private.lists_open(a) or private.lists_open(b))
  );
$$;

/* The caller may see who reacted to this cry, as opposed to how many. */
create or replace function private.reactors_visible(p_cry uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.cries c join public.profiles p on p.id = c.user_id
    where c.id = p_cry and (c.user_id = (select auth.uid()) or p.show_reactions is not false)
  );
$$;

/* How many, which stays visible either way. Only used by the view below, which
   lists nothing but cries the caller may see. */
create or replace function private.reaction_count(p_cry uuid, p_kind text)
returns bigint language sql stable security definer set search_path = '' as $$
  select case p_kind
    when 'like' then (select count(*) from public.likes where cry_id = p_cry)
    when 'hug'  then (select count(*) from public.cry_hugs where cry_id = p_cry)
  end;
$$;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, anon;

-- ── The rules ────────────────────────────────────────────────────────────────

drop policy "Anyone can view follows" on public.follows;
create policy follows_select_visible on public.follows for select
  -- Your own come first, without a lookup per row: nearly every request is those.
  using ((select auth.uid()) in (follower_id, following_id) or private.follow_visible(follower_id, following_id));

drop policy likes_select_visible_cry on public.likes;
create policy likes_select_visible_cry on public.likes for select using (
  user_id = (select auth.uid())
  or (exists (select 1 from public.cries c where c.id = likes.cry_id) and private.reactors_visible(cry_id))
);

drop policy cry_hugs_select_visible on public.cry_hugs;
create policy cry_hugs_select_visible on public.cry_hugs for select using (
  user_id = (select auth.uid())
  or (exists (select 1 from public.cries c where c.id = cry_hugs.cry_id) and private.reactors_visible(cry_id))
);

create or replace view public.cry_engagement with (security_invoker = true) as
  select c.id as cry_id,
    private.reaction_count(c.id, 'like') as like_count,
    private.reaction_count(c.id, 'hug')  as hug_count,
    (select count(*) from public.comments m where m.cry_id = c.id) as comment_count
  from public.cries c;

-- ── What the app asks for instead ────────────────────────────────────────────

/* Someone's bio, when their profile is open to the caller, and their counts. */
create or replace function public.get_profile_card(p_id uuid)
returns table (bio text, follower_count bigint, following_count bigint)
language sql stable security definer set search_path = '' as $$
  select case when private.profile_open(p.id) then p.bio end,
    (select count(*) from public.follows f where f.following_id = p.id),
    (select count(*) from public.follows f where f.follower_id = p.id)
  from public.profiles p
  where p.id = p_id
    and (select auth.uid()) is not null
    and not public.blocked_between((select auth.uid()), p.id);
$$;

/* The caller's own bio and notification choices, which are nobody else's. */
create or replace function public.get_my_private_profile()
returns table (bio text, notification_preferences jsonb)
language sql stable security definer set search_path = '' as $$
  select p.bio, p.notification_preferences from public.profiles p where p.id = (select auth.uid());
$$;

revoke all on function public.get_profile_card(uuid), public.get_my_private_profile() from public, anon;
grant execute on function public.get_profile_card(uuid), public.get_my_private_profile() to authenticated;
