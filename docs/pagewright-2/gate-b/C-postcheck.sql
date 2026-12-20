-- Gate C: progress check. READ-ONLY. Run it before 17 and after every file.
-- One SELECT, one JSON result: for each migration, whether all of its
-- objects exist, and "next_to_run" (the first migration not fully present).
-- After 23, every value is true and "next_to_run" is "done".
with c as (
  select
    -- 17
    (to_regclass('public.picture_book_sessions') is not null
     and to_regclass('public.ai_image_jobs') is not null
     and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ai_image_jobs' and column_name = 'request_hash')
     and exists (select 1 from storage.buckets where id = 'book-private' and public = false)
     and (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname ilike '%private pictures%') = 3) as m17,
    -- 18
    (to_regclass('public.user_styles') is not null and to_regclass('public.style_favorites') is not null) as m18,
    -- 19
    (to_regclass('public.visual_bibles') is not null and to_regclass('public.visual_bible_versions') is not null
     and to_regprocedure('public.approve_visual_bible(uuid,jsonb,text)') is not null) as m19,
    -- 20
    (to_regclass('public.art_direction_versions') is not null
     and to_regprocedure('public.approve_art_direction(uuid,jsonb,text)') is not null) as m20,
    -- 21
    (to_regclass('public.image_quality_reviews') is not null and to_regclass('public.image_review_decisions') is not null
     and (select count(*) from pg_trigger where tgname in ('image_quality_review_guard', 'image_review_decide') and not tgisinternal) = 2) as m21,
    -- 22: present, and both share functions now call it
    (to_regprocedure('public.redact_private_refs(jsonb)') is not null
     and pg_get_functiondef(to_regprocedure('public.get_shared_book(uuid)')) like '%redact_private_refs%'
     and pg_get_functiondef(to_regprocedure('public.kid_book(uuid,uuid)')) like '%redact_private_refs%') as m22,
    -- 23
    (exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'books' and column_name = 'design')
     and exists (select 1 from pg_constraint where conname = 'books_design_check')) as m23
)
select jsonb_pretty(to_jsonb(c) || jsonb_build_object(
  'next_to_run', case when not m17 then '17' when not m18 then '18' when not m19 then '19' when not m20 then '20'
                      when not m21 then '21' when not m22 then '22' when not m23 then '23' else 'done' end,
  'book_private_public', (select public from storage.buckets where id = 'book-private'),
  'rls_on_new_tables', (select coalesce(jsonb_object_agg(relname, relrowsecurity), '{}'::jsonb) from pg_class
                         where relnamespace = 'public'::regnamespace and relkind = 'r'
                           and relname in ('picture_book_sessions', 'ai_image_jobs', 'user_styles', 'style_favorites',
                                           'visual_bibles', 'visual_bible_versions', 'art_direction_versions',
                                           'image_quality_reviews', 'image_review_decisions'))
)) as gate_c_progress
from c;
