-- The visual style library (Pagewright 2.0, phase 1B):
--  * `user_styles`: a user's own illustration styles (a name, the art
--    direction, palette, light, texture, composition…). Every save bumps
--    `version`; a book keeps a snapshot of the version it was made with, so
--    editing a style never changes a book already in production.
--  * `style_favorites`: the styles a user starred in the gallery (library
--    presets by id, or their own).
--
-- Run once in Supabase > SQL Editor, after 17. Safe to re-run.
-- Until it runs the gallery works with the library presets; "My styles"
-- and favorites are kept on this device only, and the gallery says so.

create table if not exists public.user_styles (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (id ~ '^custom-[a-z0-9]{4,40}$'),
  name text not null check (char_length(name) between 1 and 80),
  version integer not null default 1 check (version between 1 and 100000),
  -- lib/styleLibrary.ts CustomStyle (cleaned by cleanCustomStyle before use)
  style jsonb not null check (jsonb_typeof(style) = 'object' and pg_column_size(style) < 16384),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists user_styles_updated_idx on public.user_styles (user_id, updated_at desc);

alter table public.user_styles enable row level security;

drop policy if exists "Own styles" on public.user_styles;
create policy "Own styles" on public.user_styles
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update, delete on public.user_styles to authenticated;

create table if not exists public.style_favorites (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  style_id text not null check (style_id ~ '^[a-z0-9-]{1,64}$'),
  created_at timestamptz not null default now(),
  primary key (user_id, style_id)
);

alter table public.style_favorites enable row level security;

drop policy if exists "Own favorite styles" on public.style_favorites;
create policy "Own favorite styles" on public.style_favorites
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, delete on public.style_favorites to authenticated;
