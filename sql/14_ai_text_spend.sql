-- Gemini text requests on the Google credit counter (sql/13_ai_spend.sql):
-- planning books and stories, editor commands, translations, ideas. Text
-- requests don't reserve AI credits, so they are recorded on their own,
-- bounded per request and per user per hour. The summary now tells
-- pictures and text apart.
--
-- Requires sql/13_ai_spend.sql. Safe to re-run. If you re-run 13, run 14 again
-- after it (14 redefines ai_credit_summary).

alter table public.ai_spend add column if not exists kind text not null default 'image';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_spend_kind_check') then
    alter table public.ai_spend add constraint ai_spend_kind_check check (kind in ('image', 'text'));
  end if;
end $$;

-- One text request's cost, by the signed-in user. At most $0.50 a request
-- and 120 requests an hour per user, so the counter can't be inflated much.
create or replace function public.record_ai_text_spend(spend_model text, in_tokens int, out_tokens int, spend_usd numeric)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null or coalesce(trim(spend_model), '') = '' or spend_usd is null or spend_usd < 0 or spend_usd > 0.5 then
    return false;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_text_spend:' || me::text, 0));
  if (select count(*) from public.ai_spend where user_id = me and kind = 'text' and created_at > now() - interval '1 hour') >= 120 then
    return false;
  end if;
  insert into public.ai_spend (user_id, provider, kind, model, input_tokens, output_tokens, cost_usd)
  values (me, 'google', 'text', left(spend_model, 80), greatest(coalesce(in_tokens, 0), 0), greatest(coalesce(out_tokens, 0), 0), spend_usd);
  return true;
end;
$$;
revoke all on function public.record_ai_text_spend(text, int, int, numeric) from public, anon;
grant execute on function public.record_ai_text_spend(text, int, int, numeric) to authenticated;

-- Same as in 13, plus pictures vs. text: images / image_usd count pictures
-- only; text_requests / text_usd the text side.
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
      count(*) filter (where kind = 'image') as images,
      coalesce(sum(cost_usd) filter (where kind = 'image'), 0) as image_usd,
      count(*) filter (where kind = 'text') as text_requests,
      coalesce(sum(cost_usd) filter (where kind = 'text'), 0) as text_usd,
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
    'image_usd', round(t.image_usd, 4),
    'text_requests', t.text_requests,
    'text_usd', round(t.text_usd, 4),
    'today_usd', round(t.today, 4),
    'month_usd', round(t.month, 4),
    'by_model', coalesce((
      select jsonb_agg(jsonb_build_object('model', model, 'kind', kind, 'images', n, 'cost_usd', round(c, 4)) order by c desc)
      from (select model, kind, count(*) as n, sum(cost_usd) as c from s group by model, kind) m
    ), '[]'::jsonb),
    'daily', (
      select jsonb_agg(jsonb_build_object(
        'day', to_char(days.day, 'YYYY-MM-DD'),
        'cost_usd', coalesce((select round(sum(cost_usd), 4) from s where s.created_at::date = days.day), 0),
        'images', (select count(*) from s where s.created_at::date = days.day and s.kind = 'image')
      ) order by days.day)
      from days
    )
  )
  from totals t;
$$;
revoke all on function public.ai_credit_summary(text) from public, anon, authenticated;
