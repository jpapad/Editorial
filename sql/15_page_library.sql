-- The ready-made page library: coloring pages supervisors make in bulk on
-- /studio/admin (while the Google credit lasts) and everyone can add to a
-- book from the editor's "Add page" menu. The pictures live in the
-- book-images bucket (sql/07_image_storage.sql), in the supervisor's folder;
-- a row here is the catalogue entry.
--
-- Requires sql/01_admin_role.sql (is_admin). Safe to re-run.

create table if not exists public.page_library (
  id uuid primary key default gen_random_uuid(),
  category text not null check (char_length(category) between 1 and 80),
  subject text not null check (char_length(subject) between 1 and 200),
  src text not null check (src ~ '^https?://' and char_length(src) <= 1000),
  width int not null check (width > 0),
  height int not null check (height > 0),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists page_library_category_idx on public.page_library (category, created_at desc);
alter table public.page_library enable row level security;

-- Everyone (signed out too: the editor works without an account) may browse.
drop policy if exists "Anyone browses the page library" on public.page_library;
create policy "Anyone browses the page library" on public.page_library
  for select to anon, authenticated using (true);

-- Only supervisors add or remove pages.
drop policy if exists "Supervisors add library pages" on public.page_library;
create policy "Supervisors add library pages" on public.page_library
  for insert to authenticated with check (public.is_admin());
drop policy if exists "Supervisors remove library pages" on public.page_library;
create policy "Supervisors remove library pages" on public.page_library
  for delete to authenticated using (public.is_admin());

revoke all on public.page_library from anon, authenticated;
grant select on public.page_library to anon, authenticated;
grant insert, delete on public.page_library to authenticated;

-- Pages per category, for the editor's filter and the admin card.
create or replace function public.page_library_categories()
returns table (category text, pages bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select category, count(*) from public.page_library group by category order by category;
$$;
grant execute on function public.page_library_categories() to anon, authenticated;
