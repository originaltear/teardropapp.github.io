-- The push about the month again, still OFF, with two things put right.

-- ─── Someone who wants no notifications ──────────────────────────────────────
-- With the five other choices switched off, this one starts switched off too. A
-- choice never touched counts as on, and names from old versions do not count.
create or replace function public.month_push_ready()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.profiles p
     set notification_preferences = coalesce(p.notification_preferences, '{}'::jsonb)
           || jsonb_build_object('month_in_tears',
                exists (
                  select 1 from unnest(array[
                    'new_likes', 'new_comments', 'new_followers', 'friend_requests', 'friend_cries']) k
                  where p.notification_preferences -> k is distinct from 'false'::jsonb))
   where p.id = (select auth.uid())
     and not coalesce(p.notification_preferences, '{}'::jsonb) ? 'month_in_tears';
$$;

-- ─── Never at night ──────────────────────────────────────────────────────────
-- One time for everyone was one in the morning in Japan. It now goes out twice,
-- and which half of the world someone is in is read from where they last cried
-- that month: 15 degrees of longitude is about an hour.
--   03:00 UTC  India to New Zealand       about 8 in the morning to 4 in the afternoon
--   17:00 UTC  the Americas to the Gulf   about 7 in the morning to 9 in the evening
-- By then the month is over for everyone it goes to.
drop function private.send_month_push();
drop function private.month_push_recipients(text, date);
drop index private.month_push_once;
alter table private.month_push_log add column east boolean not null default false;
create unique index month_push_once on private.month_push_log (month, east) where mode = 'on';

create function private.month_push_recipients(p_mode text, p_month date, p_east boolean)
returns table (user_id uuid, token text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.push_token
  from public.profiles p
  -- Only for a month with something in it: nobody is told to look at nothing.
  -- Hours near the edges are left out, since which month they belong to
  -- depends on where the phone is.
  cross join lateral (
    select c.longitude from public.cries c
    where c.user_id = p.id
      and c.created_at >= (p_month::timestamp at time zone 'UTC') + interval '12 hours'
      and c.created_at <  ((p_month + interval '1 month') at time zone 'UTC') - interval '14 hours'
    order by c.created_at desc limit 1
  ) last
  where p_mode in ('test', 'on')
    and (p_mode = 'on' or p.username = 'jens')
    and p.push_token like 'ExponentPushToken%'
    and p.notification_preferences -> 'month_in_tears' = 'true'::jsonb
    and (round(coalesce(last.longitude, 0) / 15) >= 5) = p_east
    -- Nobody gets it twice, also if they travelled in between.
    and not (p_mode = 'on' and exists (
      select 1 from private.month_push_log l
      where l.mode = 'on' and l.month = p_month and p.id = any(l.recipients)))
  order by p.id;
$$;
revoke execute on function private.month_push_recipients(text, date, boolean) from public, anon, authenticated;

create function private.send_month_push(p_east boolean)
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
    if exists (
      select 1 from private.month_push_log where mode = 'on' and month = v_month and east = p_east
    ) then return 0; end if;
  end if;

  select coalesce(array_agg(r.user_id order by r.user_id), '{}'), coalesce(array_agg(r.token order by r.user_id), '{}')
    into v_users, v_tokens
  from private.month_push_recipients(v_mode, v_month, p_east) r;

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

  insert into private.month_push_log (mode, month, east, recipients, request_ids)
  values (v_mode, v_month, p_east, v_users, v_requests);
  return cardinality(v_users);
end;
$$;
revoke execute on function private.send_month_push(boolean) from public, anon, authenticated;

select cron.unschedule('month-push');
select cron.unschedule('month-push-tickets');
select cron.schedule('month-push-east', '0 3 1 * *', $$select private.send_month_push(true)$$);
select cron.schedule('month-push-west', '0 17 1 * *', $$select private.send_month_push(false)$$);
select cron.schedule('month-push-tickets', '20 3,17 1 * *', $$select private.keep_month_push_tickets()$$);
select cron.alter_job(jobid, active := false) from cron.job where jobname like 'month-push%';

-- To turn it on, and only once 1.2.0 is live in both stores:
--   update private.month_push_switch set mode = 'on';
--   select cron.alter_job(jobid, active := true) from cron.job where jobname like 'month-push%';
-- To stop it at once:
--   update private.month_push_switch set mode = 'off';
-- To undo all of it:
--   select cron.unschedule(jobname) from cron.job where jobname like 'month-push%';
--   drop function private.send_month_push(boolean), private.keep_month_push_tickets(),
--     private.month_push_recipients(text, date, boolean), public.month_push_ready();
--   drop table private.month_push_log, private.month_push_switch;
