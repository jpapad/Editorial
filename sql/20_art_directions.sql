-- Art direction storyboards (Pagewright 2.0, phase 1D): a picture book's
-- scene-by-scene art direction (lib/artDirection.ts Storyboard, cleaned by
-- cleanStoryboard).
--  * the editable draft lives in the book's session (sql/17), autosaved
--    like the rest of the plan;
--  * `art_direction_versions`: approved storyboards, numbered 1, 2, 3… per
--    book and immutable — no one can update or delete them (no grant, no
--    policy), and they are only added through approve_art_direction(),
--    which numbers them under a lock on the session row.
-- The picture route reads the approved version itself (never trusting the
-- browser's copy) and re-computes its fingerprint before drawing with it.
--
-- Run once in Supabase > SQL Editor, after 19. Safe to re-run.
-- Until it runs, the storyboard still works as a free planning view and
-- pictures are drawn exactly as before.

create table if not exists public.art_direction_versions (
  session_id uuid not null references public.picture_book_sessions (id) on delete cascade,
  version integer not null check (version between 1 and 100000),
  user_id uuid not null references auth.users (id) on delete cascade,
  content jsonb not null check (jsonb_typeof(content) = 'object' and pg_column_size(content) < 262144),
  -- lib/artDirection.ts storyboardFingerprint (re-computed by the app whenever it reads a version)
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{16}$'),
  approved_at timestamptz not null default now(),
  primary key (session_id, version)
);

create index if not exists art_direction_versions_user_idx on public.art_direction_versions (user_id);

alter table public.art_direction_versions enable row level security;

drop policy if exists "Read own art directions" on public.art_direction_versions;
create policy "Read own art directions" on public.art_direction_versions
  for select to authenticated
  using (user_id = auth.uid());

-- Read only: versions are added by approve_art_direction() and never changed (no insert, update, delete or truncate).
revoke all on public.art_direction_versions from anon, authenticated;
grant select on public.art_direction_versions to authenticated;

-- Approve the given storyboard as the book's next version. Returns the new
-- version number. Only the owner of the book's session can.
create or replace function public.approve_art_direction(target uuid, content jsonb, content_fingerprint text)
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
  -- The lock on the session row makes concurrent approvals take turns: each gets its own number.
  select s.user_id into owner from public.picture_book_sessions s where s.id = target for update;
  if owner is null or owner <> me then
    raise exception 'picture book session not found' using errcode = '42501';
  end if;
  select coalesce(max(v.version), 0) + 1 into new_version from public.art_direction_versions v where v.session_id = target;
  insert into public.art_direction_versions (session_id, version, user_id, content, fingerprint)
    values (target, new_version, me, content, content_fingerprint);
  return new_version;
end;
$$;

revoke all on function public.approve_art_direction(uuid, jsonb, text) from public, anon;
grant execute on function public.approve_art_direction(uuid, jsonb, text) to authenticated;
