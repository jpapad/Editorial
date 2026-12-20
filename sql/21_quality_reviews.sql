-- Picture quality reviews (Pagewright 2.0, phase 1E; lib/qualityReview.ts):
--  * `image_quality_reviews`: one record per stored picture (its storage
--    id AND the sha256 of its bytes) per review-engine version — so an
--    approval can never attach to a different picture. It keeps the Visual
--    Bible and storyboard versions the picture was judged against, the
--    findings (automatic, heuristic, manual, not evaluated) and the
--    picture's provenance. A corrected or redrawn picture gets its own
--    record, linked back through previous_review_id.
--  * `image_review_decisions`: the append-only log of what a person decided
--    (approve, reject, request a correction, review again, override one
--    finding with a reason, annotate a manual item). Nobody can change or
--    delete a decision.
--  * the review's `state` is changed ONLY by a decision, through the
--    trigger below, which also refuses to approve a picture with a hard
--    technical failure (no artistic approval bypasses it) and requires a
--    reason to approve with findings still open or to override one.
-- Generation success (ai_image_jobs) and editorial approval (here) are
-- separate tables, on purpose.
--
-- Run once in Supabase > SQL Editor, after 20. Safe to re-run.
-- Until it runs, the studio's Review panel still shows its findings but
-- can't keep them (it says so); nothing else changes.

create table if not exists public.image_quality_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  session_id uuid references public.picture_book_sessions (id) on delete cascade,
  -- "page:3", "final:3", "sheet:pip", "coloring:7"…
  subject text not null check (subject ~ '^[a-z]{2,12}:[A-Za-z0-9_-]{1,40}$'),
  -- <bucket>/<owner>/<sha256>.<ext>: the id IS the hash of the picture's bytes.
  asset_id text not null check (asset_id ~ '^(book-images|book-private)/[0-9a-f-]{36}/[0-9a-f]{64}\.(png|jpg|webp)$'),
  image_sha256 text not null check (image_sha256 ~ '^[0-9a-f]{64}$'),
  category text not null check (category in ('picture-book', 'coloring', 'cover', 'sheet')),
  engine_version text not null check (char_length(engine_version) between 1 and 40),
  bible jsonb check (bible is null or jsonb_typeof(bible) = 'object'),
  storyboard jsonb check (storyboard is null or jsonb_typeof(storyboard) = 'object'),
  state text not null default 'unreviewed' check (state in ('unreviewed', 'needs_review', 'approved', 'rejected', 'correction_requested')),
  findings jsonb not null default '[]'::jsonb check (jsonb_typeof(findings) = 'array' and pg_column_size(findings) < 262144),
  provenance jsonb not null default '{}'::jsonb check (jsonb_typeof(provenance) = 'object' and pg_column_size(provenance) < 16384),
  previous_review_id uuid references public.image_quality_reviews (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- The hash in the id and the recorded hash are the same picture.
  constraint image_quality_reviews_sha_matches check (split_part(split_part(asset_id, '/', 3), '.', 1) = image_sha256),
  unique (user_id, asset_id, engine_version)
);

create index if not exists image_quality_reviews_session_idx on public.image_quality_reviews (user_id, session_id, updated_at desc);

alter table public.image_quality_reviews enable row level security;

drop policy if exists "Own quality reviews" on public.image_quality_reviews;
create policy "Own quality reviews" on public.image_quality_reviews
  for all to authenticated
  using (user_id = auth.uid())
  -- Only pictures in the user's own folder can be reviewed.
  with check (user_id = auth.uid() and split_part(asset_id, '/', 2) = auth.uid()::text);

-- The state and the identity of the picture are never written directly: decisions move the state;
-- an inspection refreshes only the findings and provenance.
revoke all on public.image_quality_reviews from anon, authenticated;
grant select, delete on public.image_quality_reviews to authenticated;
grant insert (user_id, session_id, subject, asset_id, image_sha256, category, engine_version, bible, storyboard, findings, provenance, previous_review_id) on public.image_quality_reviews to authenticated;
grant update (findings, provenance, updated_at) on public.image_quality_reviews to authenticated;

create table if not exists public.image_review_decisions (
  id bigint generated always as identity primary key,
  review_id uuid not null references public.image_quality_reviews (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  decision text not null check (decision in ('approve', 'reject', 'request_correction', 'review_again', 'override', 'annotate')),
  finding_code text check (finding_code is null or char_length(finding_code) between 1 and 80),
  reason text check (reason is null or char_length(reason) <= 1000),
  annotation jsonb check (annotation is null or (jsonb_typeof(annotation) = 'object' and pg_column_size(annotation) < 8192)),
  -- The review's state after this decision (filled in by the trigger).
  resulting_state text,
  created_at timestamptz not null default now()
);

create index if not exists image_review_decisions_review_idx on public.image_review_decisions (review_id, id);

alter table public.image_review_decisions enable row level security;

drop policy if exists "Read own review decisions" on public.image_review_decisions;
create policy "Read own review decisions" on public.image_review_decisions
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "Add decisions to own reviews" on public.image_review_decisions;
create policy "Add decisions to own reviews" on public.image_review_decisions
  for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.image_quality_reviews r where r.id = review_id and r.user_id = auth.uid()));

-- Append-only: no update, no delete.
revoke all on public.image_review_decisions from anon, authenticated;
grant select on public.image_review_decisions to authenticated;
grant insert (review_id, user_id, decision, finding_code, reason, annotation) on public.image_review_decisions to authenticated;

-- A new review starts unreviewed or needs_review (from its findings); nothing else. A later
-- update (a refreshed inspection, or a decision through the trigger below) keeps its state.
create or replace function public.image_quality_review_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.state := case
      when exists (select 1 from jsonb_array_elements(new.findings) f where f->>'result' in ('failed', 'warning', 'needs_human') or (f->>'method' = 'manual' and f->>'result' = 'not_evaluated'))
      then 'needs_review' else 'unreviewed' end;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists image_quality_review_guard on public.image_quality_reviews;
create trigger image_quality_review_guard before insert or update on public.image_quality_reviews
  for each row execute function public.image_quality_review_guard();

-- Each decision: checked against the review's findings, then applied (state, overrides, manual answers).
create or replace function public.image_review_decide()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.image_quality_reviews%rowtype;
  hard boolean;
  open boolean;
  target jsonb;
  answer text;
  why text := btrim(coalesce(new.reason, ''));
  next_state text;
  next_findings jsonb;
begin
  select * into r from public.image_quality_reviews q where q.id = new.review_id and q.user_id = auth.uid() for update;
  if not found then
    raise exception 'review not found' using errcode = '42501';
  end if;
  hard := exists (select 1 from jsonb_array_elements(r.findings) f where f->>'hard' = 'true' and f->>'result' = 'failed');
  -- Open = failures, warnings, "needs a person", and manual checks nobody has answered (missing evidence is never a pass).
  open := exists (select 1 from jsonb_array_elements(r.findings) f where f->'overridden' is null
    and (f->>'result' in ('failed', 'warning', 'needs_human') or (f->>'method' = 'manual' and f->>'result' = 'not_evaluated' and f->'human' is null)));
  next_state := r.state;
  next_findings := r.findings;
  if new.finding_code is not null then
    select f into target from jsonb_array_elements(r.findings) f where f->>'code' = new.finding_code limit 1;
  end if;

  if new.decision = 'approve' then
    if hard then
      raise exception 'a technical failure can''t be approved: the picture must be fixed or redrawn' using errcode = '23514';
    end if;
    if open and char_length(why) < 3 then
      raise exception 'some findings are still open: a reason is needed to approve' using errcode = '23514';
    end if;
    next_state := 'approved';
  elsif new.decision = 'override' then
    if target is null then
      raise exception 'no such finding' using errcode = '23514';
    end if;
    if target->>'hard' = 'true' then
      raise exception 'a technical failure can''t be overridden' using errcode = '23514';
    end if;
    if char_length(why) < 3 then
      raise exception 'an override needs a reason' using errcode = '23514';
    end if;
    select jsonb_agg(case when f->>'code' = new.finding_code then f || jsonb_build_object('overridden', jsonb_build_object('reason', why, 'at', now())) else f end order by ord)
      into next_findings from jsonb_array_elements(r.findings) with ordinality as e(f, ord);
  elsif new.decision = 'reject' then
    next_state := 'rejected';
  elsif new.decision = 'request_correction' then
    if char_length(why) < 3 and new.finding_code is null then
      raise exception 'say what to correct' using errcode = '23514';
    end if;
    next_state := 'correction_requested';
  elsif new.decision = 'review_again' then
    next_state := 'needs_review';
  elsif new.decision = 'annotate' then
    answer := new.annotation->>'answer';
    if answer is not null then
      if target is null or target->>'method' <> 'manual' then
        raise exception 'only a manual item takes an answer' using errcode = '23514';
      end if;
      if answer not in ('present', 'missing', 'obscured', 'wrong', 'not_applicable') then
        raise exception 'unknown answer' using errcode = '23514';
      end if;
      -- "obscured" is not "missing": it stays undecided.
      select jsonb_agg(case when f->>'code' = new.finding_code then f
          || jsonb_build_object('human', jsonb_strip_nulls(jsonb_build_object('answer', answer, 'note', left(new.annotation->>'note', 500), 'at', now())))
          || jsonb_build_object('result', case answer when 'present' then 'passed' when 'not_applicable' then 'passed' when 'missing' then 'failed' when 'wrong' then 'failed' else 'not_evaluated' end)
        else f end order by ord)
        into next_findings from jsonb_array_elements(r.findings) with ordinality as e(f, ord);
    end if;
  end if;

  update public.image_quality_reviews set state = next_state, findings = coalesce(next_findings, '[]'::jsonb), updated_at = now() where id = r.id;
  new.resulting_state := next_state;
  new.user_id := auth.uid();
  return new;
end;
$$;

drop trigger if exists image_review_decide on public.image_review_decisions;
create trigger image_review_decide before insert on public.image_review_decisions
  for each row execute function public.image_review_decide();

revoke all on function public.image_review_decide() from public, anon, authenticated;
revoke all on function public.image_quality_review_guard() from public, anon, authenticated;
