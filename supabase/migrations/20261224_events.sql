-- Usage counts, so it can be seen where new people stop, whether notifications
-- are opened and whether anyone shares. Never feelings, notes or places: the
-- checks below leave no room for them.

-- ─── The choice ──────────────────────────────────────────────────────────────
-- A row means "do not count me". A table of its own, since a column on profiles
-- could be read by everyone who can read the profile.
create table public.analytics_opt_out (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.analytics_opt_out enable row level security;
revoke all on public.analytics_opt_out from anon, authenticated;
grant select, delete on public.analytics_opt_out to authenticated;
grant insert (user_id) on public.analytics_opt_out to authenticated;
create policy analytics_opt_out_own on public.analytics_opt_out
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ─── The counts ──────────────────────────────────────────────────────────────
create table public.events (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (name in (
    'app_open', 'permission', 'log_opened', 'log_saved', 'push_opened',
    'push_ask_shown', 'push_ask_answer', 'invite_sent', 'share_tapped',
    'signup_step', 'paywall_opened', 'purchase'
  )),
  -- Short words only, like {"from": "quick"}. No sentences, numbers with
  -- decimals (a position) or anything nested can get in.
  props jsonb not null default '{}'::jsonb check (
    length(props::text) <= 200
    and props::text ~ '^\{("[a-z_]{1,20}": "[a-z0-9_]{1,24}"(, )?)*\}$'
  ),
  platform text check (platform in ('ios', 'android')),
  app_version text check (app_version ~ '^[0-9.]{1,12}$'),
  created_at timestamptz not null default now()
);
create index events_user_time on public.events (user_id, created_at);
alter table public.events enable row level security;
-- Nobody can read these through the app, not even their own. Who and when are
-- filled in by the database and cannot be sent along.
revoke all on public.events from anon, authenticated;
grant insert (name, props, platform, app_version) on public.events to authenticated;
create policy events_insert_own on public.events
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and not exists (
      select 1 from public.analytics_opt_out o where o.user_id = (select auth.uid())
    )
  );

-- Nobody makes 300 of these in a day by using the app. The rest are dropped
-- without an error.
create function public.limit_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (
    select count(*) from public.events
    where user_id = new.user_id and created_at > now() - interval '1 day'
  ) >= 300 then
    return null;
  end if;
  return new;
end;
$$;
revoke execute on function public.limit_events() from public, anon, authenticated;
create trigger events_limit before insert on public.events
  for each row execute function public.limit_events();

-- Turning it off also removes what was counted before.
create function public.forget_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.events where user_id = new.user_id;
  return new;
end;
$$;
revoke execute on function public.forget_events() from public, anon, authenticated;
create trigger analytics_opt_out_forget after insert on public.analytics_opt_out
  for each row execute function public.forget_events();

-- Kept for 13 months, so a month can be compared with the same one last year.
select cron.schedule(
  'events-retention', '17 3 * * *',
  $$delete from public.events where created_at < now() - interval '13 months'$$
);

-- To undo:
--   select cron.unschedule('events-retention');
--   drop table public.events, public.analytics_opt_out;
--   drop function public.limit_events(), public.forget_events();
