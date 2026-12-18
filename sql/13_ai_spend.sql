-- Google Cloud credits (Nano Banana pictures): what each picture cost, how
-- big the credit is and when it ends, and a supervisor view of spent / left
-- on /studio/admin. When the credit is used up or past its end date the AI
-- routes stop using Google and fall back to OpenAI / Fal.
--
-- Costs are ESTIMATES from the tokens Google reports per picture and its list
-- prices (src/lib/googleCost.ts); the exact figure is in Google Cloud >
-- Billing > Reports, about a day later.
--
-- Requires sql/01_admin_role.sql (is_admin) and sql/05_usage_and_templates.sql
-- (usage_events). Safe to re-run.

create table if not exists public.ai_spend (
  id bigint generated always as identity primary key,
  event_id bigint references public.usage_events (id) on delete set null,
  user_id uuid references auth.users (id) on delete set null,
  provider text not null default 'google',
  model text not null,
  input_tokens int not null default 0 check (input_tokens >= 0),
  output_tokens int not null default 0 check (output_tokens >= 0),
  cost_usd numeric(10, 5) not null check (cost_usd >= 0 and cost_usd <= 1),
  created_at timestamptz not null default now()
);
create index if not exists ai_spend_provider_created_idx on public.ai_spend (provider, created_at);
create index if not exists ai_spend_event_idx on public.ai_spend (event_id);
alter table public.ai_spend enable row level security;
revoke all on public.ai_spend from anon, authenticated;

-- One row per credit: its size (USD, as Google prices) and last day.
create table if not exists public.ai_credit_budget (
  provider text primary key,
  budget_usd numeric(10, 2) not null check (budget_usd >= 0),
  expires_on date,
  updated_at timestamptz not null default now()
);
alter table public.ai_credit_budget enable row level security;
revoke all on public.ai_credit_budget from anon, authenticated;

-- The Google Cloud free trial: $300 for 90 days (from 2026-12-16).
insert into public.ai_credit_budget (provider, budget_usd, expires_on)
values ('google', 300, '2027-03-16')
on conflict (provider) do nothing;

-- Records one picture's cost. Called by the AI routes as the signed-in user,
-- and only against that user's own recent credit reservation (one row per
-- reserved picture), so nobody can inflate the counter beyond the pictures
-- they actually paid credits for.
create or replace function public.record_ai_spend(credit_event bigint, spend_model text, in_tokens int, out_tokens int, spend_usd numeric)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  ev public.usage_events%rowtype;
  recorded int;
begin
  if me is null or credit_event is null or coalesce(trim(spend_model), '') = '' or spend_usd is null or spend_usd < 0 or spend_usd > 1 then
    return false;
  end if;
  select * into ev from public.usage_events
  where id = credit_event and user_id = me and kind in ('ai_image', 'ai_photo') and created_at > now() - interval '15 minutes'
  for update;
  if not found then
    return false;
  end if;
  select count(*) into recorded from public.ai_spend where event_id = ev.id;
  if recorded >= ev.units then
    return false;
  end if;
  insert into public.ai_spend (event_id, user_id, provider, model, input_tokens, output_tokens, cost_usd)
  values (ev.id, me, 'google', left(spend_model, 80), greatest(coalesce(in_tokens, 0), 0), greatest(coalesce(out_tokens, 0), 0), spend_usd);
  return true;
end;
$$;
revoke all on function public.record_ai_spend(bigint, text, int, int, numeric) from public, anon;
grant execute on function public.record_ai_spend(bigint, text, int, int, numeric) to authenticated;

-- Spent / left, per model and per day. Internal: only the two functions below call it.
create or replace function public.ai_credit_summary(credit_provider text default 'google')
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with b as (
    select budget_usd, expires_on from public.ai_credit_budget where provider = credit_provider
  ), s as (
    select * from public.ai_spend where provider = credit_provider
  ), totals as (
    select
      coalesce(sum(cost_usd), 0) as spent,
      count(*) as images,
      coalesce(sum(cost_usd) filter (where created_at >= date_trunc('day', now())), 0) as today,
      coalesce(sum(cost_usd) filter (where created_at >= date_trunc('month', now())), 0) as month
    from s
  ), days as (
    select d::date as day from generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') d
  )
  select jsonb_build_object(
    'provider', credit_provider,
    'budget_usd', (select budget_usd from b),
    'expires_on', (select expires_on from b),
    'spent_usd', round(t.spent, 4),
    'remaining_usd', case when (select budget_usd from b) is null then null else round(greatest((select budget_usd from b) - t.spent, 0), 4) end,
    'images', t.images,
    'today_usd', round(t.today, 4),
    'month_usd', round(t.month, 4),
    'by_model', coalesce((
      select jsonb_agg(jsonb_build_object('model', model, 'images', n, 'cost_usd', round(c, 4)) order by c desc)
      from (select model, count(*) as n, sum(cost_usd) as c from s group by model) m
    ), '[]'::jsonb),
    'daily', (
      select jsonb_agg(jsonb_build_object(
        'day', to_char(days.day, 'YYYY-MM-DD'),
        'cost_usd', coalesce((select round(sum(cost_usd), 4) from s where s.created_at::date = days.day), 0),
        'images', (select count(*) from s where s.created_at::date = days.day)
      ) order by days.day)
      from days
    )
  )
  from totals t;
$$;
revoke all on function public.ai_credit_summary(text) from public, anon, authenticated;

-- May the AI routes still use this credit? Yes when there's no budget row
-- (nothing to track), else only before its end date and while more than $1
-- is left (a margin for pictures already in flight).
create or replace function public.ai_credit_ok(credit_provider text default 'google')
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select (b.expires_on is null or current_date <= b.expires_on)
       and b.budget_usd - coalesce((select sum(cost_usd) from public.ai_spend s where s.provider = credit_provider), 0) > 1
    from public.ai_credit_budget b where b.provider = credit_provider
  ), true);
$$;
revoke all on function public.ai_credit_ok(text) from public, anon;
grant execute on function public.ai_credit_ok(text) to authenticated;

create or replace function public.admin_ai_credits(credit_provider text default 'google')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return public.ai_credit_summary(credit_provider);
end;
$$;
revoke all on function public.admin_ai_credits(text) from public, anon;
grant execute on function public.admin_ai_credits(text) to authenticated;

-- Supervisors set the credit's size and end date (e.g. after checking
-- Google Cloud > Billing > Credits).
create or replace function public.admin_set_ai_credit_budget(credit_provider text, new_budget numeric, new_expires date)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if new_budget is null or new_budget < 0 or new_budget > 100000 then
    raise exception 'budget must be between 0 and 100000' using errcode = '22023';
  end if;
  insert into public.ai_credit_budget (provider, budget_usd, expires_on) values (credit_provider, new_budget, new_expires)
  on conflict (provider) do update set budget_usd = excluded.budget_usd, expires_on = excluded.expires_on, updated_at = now();
end;
$$;
revoke all on function public.admin_set_ai_credit_budget(text, numeric, date) from public, anon;
grant execute on function public.admin_set_ai_credit_budget(text, numeric, date) to authenticated;
