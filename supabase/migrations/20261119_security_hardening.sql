-- Security hardening, 19 Nov 2026. Found by testing the database as an
-- attacker would (each hole reproduced in a rolled-back transaction first).

-- ─── 1. Blocks did not hide anything ──────────────────────────────────────────
-- The cries policies checked `blocks` from inside the viewer's query, but the
-- blocks policy only shows a row to the person who made the block. The person
-- who was blocked could never see the row that blocked them, so the check was
-- always false and they kept seeing every public cry of the person who blocked
-- them. The check now runs with definer rights and looks both ways. It only
-- answers for blocks the caller is part of, so it cannot be used to find out
-- who has blocked whom.
create or replace function public.blocked_between(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (select auth.uid()) in (a, b) and exists (
    select 1 from public.blocks
    where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a)
  );
$$;
revoke all on function public.blocked_between(uuid, uuid) from public, anon;
grant execute on function public.blocked_between(uuid, uuid) to authenticated;

drop policy if exists cries_everyone_select on public.cries;
create policy cries_everyone_select on public.cries for select using (
  (select auth.uid()) is not null
  and (select auth.uid()) <> user_id
  and visibility = 'everyone'
  and not public.blocked_between((select auth.uid()), user_id)
);

drop policy if exists cries_followers_select on public.cries;
create policy cries_followers_select on public.cries for select using (
  (select auth.uid()) is not null
  and (select auth.uid()) <> user_id
  and visibility = 'followers'
  and exists (select 1 from public.follows where follower_id = (select auth.uid()) and following_id = cries.user_id)
  and exists (select 1 from public.follows where follower_id = cries.user_id and following_id = (select auth.uid()))
  and not public.blocked_between((select auth.uid()), user_id)
);

drop policy if exists cries_close_friends_select on public.cries;
create policy cries_close_friends_select on public.cries for select using (
  (select auth.uid()) is not null
  and (select auth.uid()) <> user_id
  and visibility = 'close_friends'
  and exists (select 1 from public.close_friends where close_friends.user_id = cries.user_id and close_friends.friend_id = (select auth.uid()))
  and not public.blocked_between((select auth.uid()), user_id)
);

-- A block also stops following and friend requests (and with them the
-- "X followed you" and "X sent you a friend request" notifications).
drop policy if exists "Users can follow others" on public.follows;
create policy "Users can follow others" on public.follows for insert to authenticated with check (
  follower_id = (select auth.uid())
  and follower_id <> following_id
  and not public.blocked_between(follower_id, following_id)
);

drop policy if exists "Users can send requests" on public.friend_requests;
create policy "Users can send requests" on public.friend_requests for insert to authenticated with check (
  from_user_id = (select auth.uid())
  and from_user_id <> to_user_id
  and not public.blocked_between(from_user_id, to_user_id)
);

-- ─── 2. A friend request could be rewritten into a friendship ────────────────
-- The recipient could update every column, so one account could send a request
-- to itself, change the sender to anyone, and accept it. The accept trigger
-- then created a mutual follow with that person, which opens their
-- friends-only cries. Only the status can be changed now, a request can never
-- be to yourself, and the trigger ignores rows whose people were changed.
revoke update on public.friend_requests from authenticated, anon;
grant update (status) on public.friend_requests to authenticated;

alter table public.friend_requests
  add constraint friend_requests_not_self check (from_user_id <> to_user_id) not valid;

create or replace function public.create_mutual_follow_on_accept()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'accepted'
     and old.status is distinct from 'accepted'
     and new.from_user_id = old.from_user_id
     and new.to_user_id = old.to_user_id
     and new.from_user_id <> new.to_user_id
     and not exists (
       select 1 from public.blocks
       where (blocker_id = new.from_user_id and blocked_id = new.to_user_id)
          or (blocker_id = new.to_user_id and blocked_id = new.from_user_id)
     ) then
    insert into public.follows (follower_id, following_id)
    values (new.to_user_id, new.from_user_id)
    on conflict (follower_id, following_id) do nothing;

    insert into public.follows (follower_id, following_id)
    values (new.from_user_id, new.to_user_id)
    on conflict (follower_id, following_id) do nothing;
  end if;
  return new;
end;
$$;

-- ─── 3. Notification spam ────────────────────────────────────────────────────
-- Follow → unfollow → follow (or like → unlike, hug → unhug, request → cancel)
-- sent a new push every time, with no limit. The same person doing the same
-- thing to the same target now notifies once a day at most.
create or replace function public.recently_notified(p_user uuid, p_type text, p_actor uuid, p_cry uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.notifications
    where user_id = p_user and type = p_type and actor_id = p_actor
      and cry_id is not distinct from p_cry
      and created_at > now() - interval '24 hours'
  );
$$;
revoke all on function public.recently_notified(uuid, text, uuid, uuid) from public, anon, authenticated;

create or replace function public.notify_on_follow()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.recently_notified(new.following_id, 'follow', new.follower_id, null) then
    insert into public.notifications (user_id, type, actor_id, reference_id)
    values (new.following_id, 'follow', new.follower_id, new.id);
  end if;
  return new;
end;
$$;

create or replace function public.notify_on_like()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_owner uuid;
begin
  select user_id into v_owner from public.cries where id = new.cry_id;
  if v_owner is not null and v_owner <> new.user_id
     and not public.recently_notified(v_owner, 'like', new.user_id, new.cry_id) then
    insert into public.notifications (user_id, type, actor_id, cry_id, reference_id)
    values (v_owner, 'like', new.user_id, new.cry_id, new.id);
  end if;
  return new;
end;
$$;

create or replace function public.notify_on_hug()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_owner uuid;
begin
  select user_id into v_owner from public.cries where id = new.cry_id;
  if v_owner is not null and v_owner <> new.user_id
     and not public.recently_notified(v_owner, 'hug', new.user_id, new.cry_id) then
    insert into public.notifications (user_id, type, actor_id, cry_id, reference_id)
    values (v_owner, 'hug', new.user_id, new.cry_id, new.id);
  end if;
  return new;
end;
$$;

create or replace function public.notify_on_friend_request()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'pending'
     and not public.recently_notified(new.to_user_id, 'friend_request', new.from_user_id, null) then
    insert into public.notifications (user_id, type, actor_id, reference_id)
    values (new.to_user_id, 'friend_request', new.from_user_id, new.id);
  end if;
  return new;
end;
$$;

-- ─── 4. Cries: limits the app already keeps, now kept by the database too ────
-- Notes over 2000 characters, dates in the future, media hosted anywhere on the
-- internet (shown to everyone who sees a public cry), and unlimited inserts that
-- could flood the global map. NOT VALID: existing rows (incl. demo profiles with
-- stock photos) are left alone; new and edited rows must comply.
alter table public.cries add constraint cries_note_length
  check (note is null or char_length(note) <= 2000) not valid;
alter table public.cries add constraint cries_not_future
  check (created_at <= now() + interval '1 day') not valid;
alter table public.cries add constraint cries_media_own_storage
  -- Web addresses must point at our own storage. A local path (kept by the app
  -- when an upload failed) is allowed: it never loads on anyone else's phone.
  check (
    (photo_uri is null or photo_uri !~* '^https?://'
      or photo_uri like 'https://mqbnogqmykuurjuigzxa.supabase.co/storage/v1/object/public/cry-media/%')
    and (audio_uri is null or audio_uri !~* '^https?://'
      or audio_uri like 'https://mqbnogqmykuurjuigzxa.supabase.co/storage/v1/object/public/cry-media/%')
  ) not valid;

create or replace function public.rate_limit_cries()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (
    select count(*) from public.cries
    where user_id = new.user_id and created_at > now() - interval '1 hour'
  ) >= 30 then
    raise exception 'Too many cries in an hour, please slow down';
  end if;
  return new;
end;
$$;
drop trigger if exists cries_rate_limit on public.cries;
create trigger cries_rate_limit before insert on public.cries
  for each row execute function public.rate_limit_cries();

-- Trigger functions with definer rights must not be callable from the API.
revoke execute on function public.rate_limit_cries() from public, anon, authenticated;
revoke execute on function public.create_mutual_follow_on_accept() from public, anon, authenticated;
revoke execute on function public.notify_on_follow() from public, anon, authenticated;
revoke execute on function public.notify_on_like() from public, anon, authenticated;
revoke execute on function public.notify_on_hug() from public, anon, authenticated;
revoke execute on function public.notify_on_friend_request() from public, anon, authenticated;

-- ─── 5. Storage: any file of any size could be uploaded to a public bucket ───
update storage.buckets
  set file_size_limit = 20971520, allowed_mime_types = array['image/*', 'audio/*']
  where id = 'cry-media';

-- Avatars could be uploaded into someone else's folder.
drop policy if exists avatars_upload on storage.objects;
create policy avatars_upload on storage.objects for insert with check (
  bucket_id = 'avatars' and (auth.uid())::text = (storage.foldername(name))[1]
);
