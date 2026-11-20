-- Abuse hardening, 20 Nov 2026. Each case was reproduced first in a
-- transaction that was rolled back.

-- ─── 1. Signed-out requests get an empty answer, not an error ────────────────
-- The cries policies call blocked_between for every role. For a guest
-- auth.uid() is null, so the function can never say true.
grant execute on function public.blocked_between(uuid, uuid) to anon;

-- ─── 2. The comment limit counts real time ───────────────────────────────────
-- created_at came from the request, so backdated comments skipped the
-- 10-a-minute limit (100 comments, 100 pushes in a few seconds). The app never
-- sends created_at, so the database now sets it. Also at most 60 an hour.
create or replace function public.rate_limit_comments()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.created_at := now();
  if (
    select count(*) from public.comments
    where user_id = new.user_id and created_at > now() - interval '1 minute'
  ) >= 10
  or (
    select count(*) from public.comments
    where user_id = new.user_id and created_at > now() - interval '1 hour'
  ) >= 60 then
    raise exception 'Too many comments — please slow down';
  end if;
  return new;
end;
$$;
revoke execute on function public.rate_limit_comments() from public, anon, authenticated;

-- ─── 3. Notifications respect blocks and have a ceiling ──────────────────────
-- A blocked person could still reach the one who blocked them by liking or
-- replying to their comment under a third person's cry. And one account could
-- send a friend request to every user at once (86 pushes). Now nothing from a
-- blocked person arrives, and one person can cause at most 30 notifications of
-- the same kind an hour (the most seen in real use is 7). The action itself
-- still happens; only the notification is skipped. New-cry alerts (already
-- limited per follower) and reports (go to the moderator) are left out.
create or replace function public.filter_notification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.actor_id is not null and new.type <> 'report' and exists (
    select 1 from public.blocks
    where (blocker_id = new.user_id and blocked_id = new.actor_id)
       or (blocker_id = new.actor_id and blocked_id = new.user_id)
  ) then
    return null;
  end if;
  if new.actor_id is not null and new.type not in ('new_cry', 'report') and (
    select count(*) from public.notifications
    where actor_id = new.actor_id and type = new.type
      and created_at > now() - interval '1 hour'
  ) >= 30 then
    return null;
  end if;
  return new;
end;
$$;
revoke execute on function public.filter_notification() from public, anon, authenticated;
drop trigger if exists notifications_filter on public.notifications;
create trigger notifications_filter before insert on public.notifications
  for each row execute function public.filter_notification();

-- ─── 4. Cries hold real places and known emotions ────────────────────────────
-- Latitude 999, NaN and Infinity were accepted, and so was any text as the
-- emotion. The app never writes such values, but a public cry like that is
-- sent to every phone that opens the global map, which expects real numbers
-- (NaN arrives as the text "NaN"). Every existing row already complies.
alter table public.cries add constraint cries_valid_coordinates
  check (latitude between -90 and 90 and longitude between -180 and 180);
alter table public.cries add constraint cries_known_emotion
  check (emotion in ('joy', 'rage', 'anxiety', 'heartbreak', 'bittersweet', 'exhausted',
                     'relief', 'overwhelmed', 'mixed', 'idk', 'pain', 'cutting_onions', 'Quick log'));

-- ─── 5. Profile pictures come from our own storage ───────────────────────────
-- Any web address was accepted, so a profile could show an image from anywhere
-- (and see who loads it). Every existing avatar already complies.
alter table public.profiles add constraint profiles_avatar_own_storage
  check (avatar_uri is null or avatar_uri !~* '^https?://'
    or avatar_uri like 'https://mqbnogqmykuurjuigzxa.supabase.co/storage/v1/object/public/avatars/%');

-- ─── 6. Nobody can pose as the app ───────────────────────────────────────────
-- "teardrop" as a username and "Teardrop Team" as a name were free, and the
-- name is the title of every push the person causes. Checked only when the
-- value changes, so existing accounts are untouched. A new account (name from
-- sign-up) gets the neutral default instead, so sign-up itself never fails.
-- Usernames: anything starting with "teardrop", or a staff word on its own
-- (admin, admin_1). Names: only whole words, so "Badminton" and "Teardrops"
-- stay fine.
create or replace function public.check_reserved_names()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.display_name ~* '\m(teardrop|moderator|admin|official)\M' then
      new.display_name := 'You';
    end if;
    if new.username ~ '^(teardrop.*|(admin|administrator|support|moderator|official|staff|system|security|help|team|mod)[_0-9]*)$' then
      new.username := null;
    end if;
    return new;
  end if;
  if new.username is distinct from old.username
     and new.username ~ '^(teardrop.*|(admin|administrator|support|moderator|official|staff|system|security|help|team|mod)[_0-9]*)$' then
    raise exception 'That username is reserved';
  end if;
  if new.display_name is distinct from old.display_name
     and new.display_name ~* '\m(teardrop|moderator|admin|official)\M' then
    raise exception 'That name is reserved';
  end if;
  return new;
end;
$$;
revoke execute on function public.check_reserved_names() from public, anon, authenticated;
drop trigger if exists profiles_reserved_names on public.profiles;
create trigger profiles_reserved_names before insert or update on public.profiles
  for each row execute function public.check_reserved_names();
