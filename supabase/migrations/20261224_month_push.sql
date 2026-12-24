-- "Your December in Tears is here", on the 1st of every month. Ships OFF.
--
-- It is off twice over: the switch below says 'off', and the job is inactive.
-- 'test' reaches only our own account; nobody else gets anything before it says
-- 'on'. How to turn it on is at the bottom.

-- ─── Who can open it ─────────────────────────────────────────────────────────
-- The switch in the app's notification settings is "month_in_tears" in
-- notification_preferences. Versions before 1.2.0 have no such page to open, so
-- the push goes only to people who have the key, and 1.2.0 puts it there. A
-- choice already made is never changed.
create function public.month_push_ready()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.profiles
     set notification_preferences =
           coalesce(notification_preferences, '{}'::jsonb) || '{"month_in_tears": true}'::jsonb
   where id = (select auth.uid())
     and not coalesce(notification_preferences, '{}'::jsonb) ? 'month_in_tears';
$$;
revoke execute on function public.month_push_ready() from public, anon;
grant execute on function public.month_push_ready() to authenticated;

-- ─── The switch and the log ──────────────────────────────────────────────────
-- In the private schema: the app cannot see either.
create table private.month_push_switch (
  id boolean primary key default true check (id),
  mode text not null default 'off' check (mode in ('off', 'test', 'on'))
);
insert into private.month_push_switch default values;

create table private.month_push_log (
  id bigint generated always as identity primary key,
  mode text not null,
  month date not null,
  ran_at timestamptz not null default now(),
  -- In the order they were sent. Expo answers in the same order and without
  -- saying who, so this is the only way to know whose phone is gone.
  recipients uuid[] not null,
  request_ids bigint[] not null,
  tickets jsonb
);
create unique index month_push_once on private.month_push_log (month) where mode = 'on';
revoke all on private.month_push_switch, private.month_push_log from public, anon, authenticated;

-- ─── Who gets it ─────────────────────────────────────────────────────────────
create function private.month_push_recipients(p_mode text, p_month date)
returns table (user_id uuid, token text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.push_token
  from public.profiles p
  where p_mode in ('test', 'on')
    and (p_mode = 'on' or p.username = 'jens')
    and p.push_token like 'ExponentPushToken%'
    and p.notification_preferences -> 'month_in_tears' = 'true'::jsonb
    -- Only for a month with something in it: nobody is told to look at nothing.
    -- Hours near the edges are left out, since which month they belong to
    -- depends on where the phone is.
    and exists (
      select 1 from public.cries c
      where c.user_id = p.id
        and c.created_at >= (p_month::timestamp at time zone 'UTC') + interval '12 hours'
        and c.created_at <  ((p_month + interval '1 month') at time zone 'UTC') - interval '14 hours'
    )
  order by p.id;
$$;
revoke execute on function private.month_push_recipients(text, date) from public, anon, authenticated;

-- ─── Sending ─────────────────────────────────────────────────────────────────
create function private.send_month_push()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mode text := (select mode from private.month_push_switch);
  v_today date := (now() at time zone 'UTC')::date;
  v_month date := (date_trunc('month', v_today) - interval '1 month')::date;
  v_users uuid[];
  v_tokens text[];
  v_requests bigint[] := '{}';
  v_chunk jsonb;
  i int := 0;
begin
  if v_mode is null or v_mode = 'off' then return 0; end if;

  if v_mode = 'on' then
    if extract(day from v_today) <> 1 then return 0; end if;
    -- From 2028 Year in Tears opens on January 1 and has that day to itself.
    if extract(month from v_today) = 1 and extract(year from v_today) >= 2028 then return 0; end if;
    if exists (select 1 from private.month_push_log where mode = 'on' and month = v_month) then return 0; end if;
  end if;

  select coalesce(array_agg(r.user_id order by r.user_id), '{}'), coalesce(array_agg(r.token order by r.user_id), '{}')
    into v_users, v_tokens
  from private.month_push_recipients(v_mode, v_month) r;

  -- The words can be read on a locked screen, so they say nothing about what
  -- was felt, or how much.
  while i < cardinality(v_tokens) loop
    select jsonb_agg(jsonb_build_object(
             'to', t.token,
             'title', 'Your ' || trim(to_char(v_month, 'Month')) || ' in Tears is here',
             'body', 'A quiet look back at your month.',
             'data', jsonb_build_object('type', 'month'),
             'sound', 'default', 'priority', 'high', 'channelId', 'default') order by t.ord)
      into v_chunk
    from unnest(v_tokens[i + 1 : i + 100]) with ordinality as t(token, ord);
    v_requests := v_requests || net.http_post(
      url := 'https://exp.host/--/api/v2/push/send',
      body := v_chunk,
      headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb,
      timeout_milliseconds := 20000);
    i := i + 100;
  end loop;

  insert into private.month_push_log (mode, month, recipients, request_ids)
  values (v_mode, v_month, v_users, v_requests);
  return cardinality(v_users);
end;
$$;
revoke execute on function private.send_month_push() from public, anon, authenticated;

-- Expo's answers are forgotten after some hours. One array per hundred people,
-- in the order of `recipients`.
create function private.keep_month_push_tickets()
returns void
language sql
security definer
set search_path = ''
as $$
  update private.month_push_log l
     set tickets = (
       select jsonb_agg(coalesce(
                case when r.status_code = 200 then r.content::jsonb -> 'data' end,
                to_jsonb(coalesce(r.error_msg, r.status_code::text, 'no answer'))) order by q.ord)
       from unnest(l.request_ids) with ordinality as q(id, ord)
       left join net._http_response r on r.id = q.id)
   where l.tickets is null and cardinality(l.request_ids) > 0;
$$;
revoke execute on function private.keep_month_push_tickets() from public, anon, authenticated;

-- ─── The clock ───────────────────────────────────────────────────────────────
-- 16:00 UTC: five in the afternoon in Denmark, eight in the morning in
-- California. By then the month is over for everyone.
select cron.schedule('month-push', '0 16 1 * *', $$select private.send_month_push()$$);
select cron.schedule('month-push-tickets', '20 16 1 * *', $$select private.keep_month_push_tickets()$$);
select cron.alter_job(jobid, active := false) from cron.job where jobname in ('month-push', 'month-push-tickets');

-- To turn it on, and only once 1.2.0 is live in both stores:
--   update private.month_push_switch set mode = 'on';
--   select cron.alter_job(jobid, active := true) from cron.job where jobname like 'month-push%';
-- To stop it at once:
--   update private.month_push_switch set mode = 'off';
-- To undo all of it:
--   select cron.unschedule(jobname) from cron.job where jobname like 'month-push%';
--   drop function private.send_month_push(), private.keep_month_push_tickets(),
--     private.month_push_recipients(text, date), public.month_push_ready();
--   drop table private.month_push_log, private.month_push_switch;
