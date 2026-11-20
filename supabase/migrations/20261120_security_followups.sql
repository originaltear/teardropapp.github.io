-- Follow-ups to 20261119_security_hardening, 20 Nov 2026.

-- ─── 1. Comment likes notify once a day per person and comment ──────────────
-- Like → unlike → like on a comment sent a new push every time.
create or replace function public.notify_on_comment_like()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_author uuid;
  v_cry    uuid;
begin
  select user_id, cry_id into v_author, v_cry
  from public.comments
  where id = new.comment_id;

  if v_author is not null and v_author <> new.user_id
     and not exists (
       select 1 from public.notifications
       where user_id = v_author and type = 'comment_like' and actor_id = new.user_id
         and reference_id = new.comment_id
         and created_at > now() - interval '24 hours'
     ) then
    insert into public.notifications (user_id, type, actor_id, cry_id, reference_id)
    values (v_author, 'comment_like', new.user_id, v_cry, new.comment_id);
  end if;

  return new;
end;
$$;
revoke execute on function public.notify_on_comment_like() from public, anon, authenticated;

-- ─── 2. The hourly cry limit counts real insert time ─────────────────────────
-- created_at is chosen by the app (a cry can be logged for earlier), so a
-- backdated cry slipped past the limit. inserted_at is always set by the
-- database. Existing rows keep null and never count.
alter table public.cries add column if not exists inserted_at timestamptz;
create index if not exists cries_user_inserted_at_idx on public.cries (user_id, inserted_at);

create or replace function public.rate_limit_cries()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.inserted_at := now();
  if (
    select count(*) from public.cries
    where user_id = new.user_id and inserted_at > now() - interval '1 hour'
  ) >= 30 then
    raise exception 'Too many cries in an hour, please slow down';
  end if;
  return new;
end;
$$;
revoke execute on function public.rate_limit_cries() from public, anon, authenticated;

-- ─── 3. Profile text keeps the limits the app already has ───────────────────
-- Usernames follow lib/username.ts; display name and bio follow the input
-- limits in the app. Every existing row already complies (checked 20 Nov).
-- A new account gets its display name from sign-up metadata, so it is cut to
-- the limit there; the rule can never block a sign-up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, left(coalesce(new.raw_user_meta_data->>'display_name', 'You'), 40))
  on conflict (id) do nothing;
  return new;
end;
$$;

alter table public.profiles add constraint profiles_username_format
  check (username is null or username ~ '^[a-z0-9_]{3,20}$');
alter table public.profiles add constraint profiles_display_name_length
  check (char_length(display_name) <= 40);
alter table public.profiles add constraint profiles_bio_length
  check (bio is null or char_length(bio) <= 150);
