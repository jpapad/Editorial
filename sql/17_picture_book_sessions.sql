-- Picture books, part 3 — production reliability (Pagewright 2.0, phase 1A):
--  * `picture_book_sessions`: an unfinished picture book — the setup, the
--    approved plan, the character sheets, drafts and finals (as storage
--    references with their measured metadata) and each job's state — so
--    closing the studio never loses paid work and it can be resumed.
--  * `ai_image_jobs`: the picture-job ledger. Every picture the studio asks
--    for carries a key; a key that already finished hands back its stored
--    result instead of drawing (and charging) again.
--  * a PRIVATE Storage bucket `book-private` for pictures drawn from a
--    child's photo (their character sheet): opened through signed links
--    only, never public.
--
-- Run once in Supabase > SQL Editor. Safe to re-run.
-- Until it runs the studio works as before, without resuming or the
-- no-double-charge ledger, and refuses photos (there is nowhere private
-- to keep what is drawn from them).

create table if not exists public.picture_book_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null default '' check (char_length(title) <= 120),
  status text not null default 'active' check (status in ('active', 'done', 'cancelled')),
  -- { v, step, setup, plan, sheets, drafts, finals, jobs, attempts, bookId } — never a photo, never inline pictures.
  state jsonb not null default '{}'::jsonb check (jsonb_typeof(state) = 'object' and pg_column_size(state) < 524288),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists picture_book_sessions_user_idx on public.picture_book_sessions (user_id, status, updated_at desc);

alter table public.picture_book_sessions enable row level security;

drop policy if exists "Own picture book sessions" on public.picture_book_sessions;
create policy "Own picture book sessions" on public.picture_book_sessions
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update, delete on public.picture_book_sessions to authenticated;

create table if not exists public.ai_image_jobs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- "<session>:<sheet|page|final>:<target>:<attempt>"
  job_key text not null check (char_length(job_key) between 1 and 160),
  status text not null check (status in ('running', 'done', 'failed')),
  -- done: { asset: { id, url, private }, meta: { provider, model, width, height, … } }
  result jsonb check (result is null or pg_column_size(result) < 16384),
  -- A fingerprint of the request (prompt, settings, reference ids): a key is never replayed for a different request.
  request_hash text check (request_hash is null or char_length(request_hash) <= 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, job_key)
);

create index if not exists ai_image_jobs_updated_idx on public.ai_image_jobs (user_id, updated_at desc);

alter table public.ai_image_jobs enable row level security;

drop policy if exists "Own image jobs" on public.ai_image_jobs;
create policy "Own image jobs" on public.ai_image_jobs
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- A table made by an earlier copy of this file gets the new column too.
alter table public.ai_image_jobs add column if not exists request_hash text check (request_hash is null or char_length(request_hash) <= 64);

grant select, insert, update, delete on public.ai_image_jobs to authenticated;

do $$
begin
  -- Supabase only: plain Postgres (the test database) has no storage schema.
  if to_regclass('storage.buckets') is null then
    raise notice 'storage schema not found — skipping the private picture bucket';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('book-private', 'book-private', false, 10485760, array['image/png', 'image/jpeg', 'image/webp'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

  -- Only the owner, only inside a folder named after their user id.
  execute 'drop policy if exists "Users add their own private pictures" on storage.objects';
  execute $p$create policy "Users add their own private pictures" on storage.objects
    for insert to authenticated
    with check (bucket_id = 'book-private' and (storage.foldername(name))[1] = auth.uid()::text)$p$;

  execute 'drop policy if exists "Users read their own private pictures" on storage.objects';
  execute $p$create policy "Users read their own private pictures" on storage.objects
    for select to authenticated
    using (bucket_id = 'book-private' and (storage.foldername(name))[1] = auth.uid()::text)$p$;

  execute 'drop policy if exists "Users delete their own private pictures" on storage.objects';
  execute $p$create policy "Users delete their own private pictures" on storage.objects
    for delete to authenticated
    using (bucket_id = 'book-private' and (storage.foldername(name))[1] = auth.uid()::text)$p$;
end $$;
