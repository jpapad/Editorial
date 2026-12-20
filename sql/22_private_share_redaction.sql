-- Pagewright 2.0, phase 1E.6 — no private picture reference leaves the
-- owner through a share link or a classroom.
--
-- A book stores a private picture (a personalised page drawn from a child's
-- photo, sql/17) as a stable token, "pw-private:book-private/<owner id>/<sha256>.png",
-- that only the owner's editor turns into a signed link. Nobody else can
-- open the picture — but get_shared_book (sql/04, anyone with the link) and
-- kid_book (sql/10, a child's classroom token) returned the token as it is,
-- so the share's data named the owner's user id and the picture's storage
-- path. (A book saved by very old code could even hold a signed link to it.)
--
-- Both functions now return every such reference as one fixed, redacted
-- token of the same shape (all zeros): the viewer still shows its "private
-- picture" placeholder, and nothing about the owner or the picture leaves.
-- The book itself is unchanged. Run after 04 and 10. Safe to re-run.

create or replace function public.redact_private_refs(doc jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(
    regexp_replace(
      doc::text,
      'pw-private:book-private/[0-9a-f-]{36}/[0-9a-f]{64}\.(png|jpg|webp)',
      'pw-private:book-private/00000000-0000-0000-0000-000000000000/0000000000000000000000000000000000000000000000000000000000000000.png',
      'g'
    ),
    'https?://[^"\s\\]*/storage/v1/object/(sign|authenticated|public)/book-private/[^"\s\\]*',
    'pw-private:book-private/00000000-0000-0000-0000-000000000000/0000000000000000000000000000000000000000000000000000000000000000.png',
    'g'
  )::jsonb
$$;
revoke all on function public.redact_private_refs(jsonb) from public, anon, authenticated;

create or replace function public.get_shared_book(share_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'title', b.title,
    'trim_size', b.trim_size,
    'bleed', coalesce(to_jsonb(b) -> 'bleed', 'false'::jsonb),
    -- Clean pages for the children: no owner's coloring, no thumbnails, no blank backs, no private references.
    'pages', public.redact_private_refs(coalesce((
      select jsonb_agg(p - 'fillDataUrl' - 'completedAt' - 'thumbnailDataUrl' order by ord)
      from jsonb_array_elements(b.pages) with ordinality as e(p, ord)
      where not coalesce((p ->> 'isBlankBack')::boolean, false)
    ), '[]'::jsonb))
  )
  from public.book_shares s
  join public.books b on b.id = s.book_id
  where s.token = share_token and s.revoked_at is null;
$$;
revoke all on function public.get_shared_book(uuid) from public;
grant execute on function public.get_shared_book(uuid) to anon, authenticated;

create or replace function public.kid_book(kid_token uuid, book uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'title', b.title,
    'trim_size', b.trim_size,
    'bleed', coalesce(to_jsonb(b) -> 'bleed', 'false'::jsonb),
    'pages', public.redact_private_refs(coalesce((
      select jsonb_agg(p - 'fillDataUrl' - 'completedAt' - 'thumbnailDataUrl' order by ord)
      from jsonb_array_elements(b.pages) with ordinality as e(p, ord)
      where not coalesce((p ->> 'isBlankBack')::boolean, false)
    ), '[]'::jsonb)),
    'work', coalesce((
      select jsonb_object_agg(w.page_id, jsonb_build_object('fill', w.fill, 'thumb', w.thumb, 'completed_at', w.completed_at, 'sticker', w.sticker, 'comment', w.comment))
      from public.kid_work w where w.member_id = m.id and w.book_id = b.id
    ), '{}'::jsonb)
  )
  from public.kid_members m
  join public.kid_group_books gb on gb.group_id = m.group_id and gb.book_id = book
  join public.books b on b.id = gb.book_id
  where m.token = kid_token;
$$;
revoke all on function public.kid_book(uuid, uuid) from public;
grant execute on function public.kid_book(uuid, uuid) to anon, authenticated;
