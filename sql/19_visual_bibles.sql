-- Visual Style Bibles (Pagewright 2.0, phase 1C): a reusable visual
-- identity for a book or a series — its art direction, characters, places,
-- objects with stable ids and approved reference pictures, and continuity
-- rules (lib/visualBible.ts BibleContent, cleaned by cleanBibleContent).
--  * `visual_bibles`: the editable draft, owned by one user, optionally
--    linked to a series;
--  * `visual_bible_versions`: approved versions, numbered 1, 2, 3… and
--    immutable — no one can update them (no update grant, no policy), and
--    they are only added through approve_visual_bible(), which numbers them
--    under a row lock so two approvals can't take the same number.
-- A book freezes a copy of the version it uses in its own session
-- (sql/17), so editing or approving a newer version never changes a book.
--
-- Run once in Supabase > SQL Editor, after 18. Safe to re-run.
-- Until it runs, picture books work as before without a Visual Bible and
-- the editor says Bibles aren't set up yet.

create table if not exists public.visual_bibles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  series_id uuid references public.book_series (id) on delete set null,
  name text not null check (char_length(name) between 1 and 80),
  draft jsonb not null default '{}'::jsonb check (jsonb_typeof(draft) = 'object' and pg_column_size(draft) < 262144),
  latest_version integer not null default 0 check (latest_version between 0 and 100000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists visual_bibles_user_idx on public.visual_bibles (user_id, updated_at desc);
create index if not exists visual_bibles_series_idx on public.visual_bibles (series_id) where series_id is not null;

alter table public.visual_bibles enable row level security;

drop policy if exists "Own visual bibles" on public.visual_bibles;
create policy "Own visual bibles" on public.visual_bibles
  for all to authenticated
  using (user_id = auth.uid())
  -- A Bible can only be linked to one of your own series.
  with check (
    user_id = auth.uid()
    and (series_id is null or exists (select 1 from public.book_series s where s.id = series_id and s.user_id = auth.uid()))
  );

-- Only what the app uses (Supabase's default grants also include truncate, trigger and references, and the anon role).
revoke all on public.visual_bibles from anon, authenticated;
grant select, insert, update, delete on public.visual_bibles to authenticated;

create table if not exists public.visual_bible_versions (
  bible_id uuid not null references public.visual_bibles (id) on delete cascade,
  version integer not null check (version between 1 and 100000),
  user_id uuid not null references auth.users (id) on delete cascade,
  content jsonb not null check (jsonb_typeof(content) = 'object' and pg_column_size(content) < 262144),
  -- lib/visualBible.ts bibleFingerprint (re-computed by the app whenever it reads a version)
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{16}$'),
  approved_at timestamptz not null default now(),
  primary key (bible_id, version)
);

create index if not exists visual_bible_versions_user_idx on public.visual_bible_versions (user_id);

alter table public.visual_bible_versions enable row level security;

drop policy if exists "Read own visual bible versions" on public.visual_bible_versions;
create policy "Read own visual bible versions" on public.visual_bible_versions
  for select to authenticated
  using (user_id = auth.uid());

-- Read only: versions are added by approve_visual_bible() and never changed (no update, delete or truncate).
revoke all on public.visual_bible_versions from anon, authenticated;
grant select on public.visual_bible_versions to authenticated;

-- Approve the given content as the Bible's next version (and make it the
-- draft too). Returns the new version number. Only the Bible's owner can.
create or replace function public.approve_visual_bible(target uuid, content jsonb, content_fingerprint text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  owner uuid;
  new_version integer;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if content is null or jsonb_typeof(content) <> 'object' or pg_column_size(content) >= 262144 then
    raise exception 'content must be a JSON object under 256 KB' using errcode = '22023';
  end if;
  if content_fingerprint is null or content_fingerprint !~ '^[0-9a-f]{16}$' then
    raise exception 'malformed fingerprint' using errcode = '22023';
  end if;
  -- The lock makes concurrent approvals take turns: each gets its own number.
  select b.user_id, b.latest_version + 1 into owner, new_version
    from public.visual_bibles b where b.id = target for update;
  if owner is null or owner <> me then
    raise exception 'visual bible not found' using errcode = '42501';
  end if;
  insert into public.visual_bible_versions (bible_id, version, user_id, content, fingerprint)
    values (target, new_version, me, content, content_fingerprint);
  update public.visual_bibles
    set latest_version = new_version, draft = content, updated_at = now()
    where id = target;
  return new_version;
end;
$$;

revoke all on function public.approve_visual_bible(uuid, jsonb, text) from public, anon;
grant execute on function public.approve_visual_bible(uuid, jsonb, text) to authenticated;
