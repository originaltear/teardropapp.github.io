-- The "You are not the only one" card says how many people cried as often as
-- the caller, or more. For whoever cried the most, that share was only
-- themselves. A country or global figure is now returned only when at least two
-- other people cried as often or more; the app hides the card when both are null.

create or replace function public.get_wrapped_rank(p_year integer)
 returns json
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  y_start date;
  y_end date;
  my_total int;
  my_code text;
  my_country text;
  g_users int; g_below int;
  c_users int; c_below int;
  min_global constant int := 25;
  min_country constant int := 10;
  min_peers constant int := 2;
  out_global int := null;
  out_country int := null;
begin
  if uid is null then return null; end if;

  y_start := make_date(p_year, 1, 1);
  y_end   := make_date(p_year + 1, 1, 1);

  select count(*) into my_total
    from cries
   where user_id = uid and created_at >= y_start and created_at < y_end;

  if my_total = 0 then return null; end if;

  -- The country the caller cried in most that year, by code.
  select country_code into my_code
    from cries
   where user_id = uid and country_code is not null
     and created_at >= y_start and created_at < y_end
   group by country_code
   order by count(*) desc
   limit 1;

  -- The caller's own word for it, so the card reads in their language.
  if my_code is not null then
    select country into my_country
      from cries
     where user_id = uid and country_code = my_code and country is not null
       and created_at >= y_start and created_at < y_end
     order by created_at desc
     limit 1;
  end if;

  create temp table if not exists _wrapped_rank_tmp on commit drop as
  with year_cries as (
    select user_id, country_code
      from cries
     where created_at >= y_start and created_at < y_end
  ),
  totals as (
    select user_id, count(*)::int as n from year_cries group by user_id
  ),
  dom_country as (
    select user_id, country_code from (
      select user_id, country_code,
             row_number() over (partition by user_id order by count(*) desc) as rn
        from year_cries
       where country_code is not null
       group by user_id, country_code
    ) t where rn = 1
  )
  select t.user_id, t.n, d.country_code
    from totals t left join dom_country d on d.user_id = t.user_id;

  select count(*)::int, count(*) filter (where n < my_total)::int
    into g_users, g_below
    from _wrapped_rank_tmp;

  if g_users >= min_global and g_users - g_below - 1 >= min_peers then
    -- "top N%" — smaller is better.
    out_global := greatest(1, 100 - floor((g_below::numeric / g_users) * 100)::int);
  end if;

  if my_code is not null then
    select count(*)::int, count(*) filter (where n < my_total)::int
      into c_users, c_below
      from _wrapped_rank_tmp
     where country_code = my_code;

    if c_users >= min_country and c_users - c_below - 1 >= min_peers then
      out_country := greatest(1, 100 - floor((c_below::numeric / c_users) * 100)::int);
    end if;
  end if;

  drop table if exists _wrapped_rank_tmp;

  return json_build_object(
    'total', my_total,
    'country', my_country,
    'global_top_pct', out_global,
    'country_top_pct', out_country
  );
end;
$function$;
