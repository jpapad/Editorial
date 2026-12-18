-- Picture books, part 2:
--  * a public Storage bucket `book-audio` for narration: one MP3 per page
--    and a small JSON list of the book's pages, read by the public
--    /listen page a book's QR code opens;
--  * `book_series`: a saved look (illustration style, colors, size, fonts)
--    and cast (names, looks, model-sheet pictures) to start the next book
--    of a series with the same characters.
--
-- Run once in Supabase > SQL Editor. Safe to re-run.
-- Until it runs, the narration toggle and "Save as a series" say they
-- aren't set up; everything else works.

do $$
begin
  -- Supabase only: plain Postgres (the test database) has no storage schema.
  if to_regclass('storage.buckets') is null then
    raise notice 'storage schema not found — skipping the audio bucket';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('book-audio', 'book-audio', true, 5242880, array['audio/mpeg', 'application/json'])
  on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

  -- Only inside a folder named after your own user id. (Select + update let
  -- a book's page list be replaced when it is narrated again.)
  execute 'drop policy if exists "Users upload their own book audio" on storage.objects';
  execute $p$create policy "Users upload their own book audio" on storage.objects
    for insert to authenticated
    with check (bucket_id = 'book-audio' and (storage.foldername(name))[1] = auth.uid()::text)$p$;

  execute 'drop policy if exists "Users read their own book audio" on storage.objects';
  execute $p$create policy "Users read their own book audio" on storage.objects
    for select to authenticated
    using (bucket_id = 'book-audio' and (storage.foldername(name))[1] = auth.uid()::text)$p$;

  execute 'drop policy if exists "Users replace their own book audio" on storage.objects';
  execute $p$create policy "Users replace their own book audio" on storage.objects
    for update to authenticated
    using (bucket_id = 'book-audio' and (storage.foldername(name))[1] = auth.uid()::text)$p$;

  execute 'drop policy if exists "Users delete their own book audio" on storage.objects';
  execute $p$create policy "Users delete their own book audio" on storage.objects
    for delete to authenticated
    using (bucket_id = 'book-audio' and (storage.foldername(name))[1] = auth.uid()::text)$p$;
end $$;

create table if not exists public.book_series (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  -- { style, palette, trim, storyFont, titleFont, emphasisColor, lang, age, cast: [{ id, name, look, sheet }] }
  look jsonb not null default '{}'::jsonb check (jsonb_typeof(look) = 'object' and pg_column_size(look) < 65536),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists book_series_user_idx on public.book_series (user_id, updated_at desc);

alter table public.book_series enable row level security;

drop policy if exists "Own series" on public.book_series;
create policy "Own series" on public.book_series
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update, delete on public.book_series to authenticated;
