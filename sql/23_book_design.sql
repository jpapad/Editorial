-- Pagewright 2.0, phase 2 — a book's editorial design: its text styles by
-- role (title, subtitle, heading, body, caption, page number), page colours,
-- framing and text margin (src/lib/typography.ts BookDesign). Pages already
-- hold their resolved values, so a book renders the same with or without
-- this; it is what "apply the book's design" and new layouts start from.
--
-- One nullable column on books: additive, existing rows untouched (null =
-- no design applied, the book looks exactly as before). The books policies
-- are row-level, so they cover it as they cover every other column. The
-- app keeps working before this runs (saves retry without it), but the
-- design won't persist until it does. Safe to re-run.

alter table public.books add column if not exists design jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'books_design_check') then
    alter table public.books add constraint books_design_check
      check (design is null or (jsonb_typeof(design) = 'object' and pg_column_size(design) <= 65536));
  end if;
end
$$;
