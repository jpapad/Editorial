-- Gate B / Gate C pre-check: is production at 00–16 and without 17–23?
-- READ-ONLY. One SELECT, one JSON result. Names and booleans only.
-- Expected: every "present_*" true, every "absent_*" false, verdict "ready".
with p as (
  select
    to_regprocedure('public.get_shared_book(uuid)')           is not null as present_04_get_shared_book,
    to_regprocedure('public.kid_book(uuid,uuid)')              is not null as present_10_kid_book,
    to_regclass('public.app_errors')                           is not null as present_12_app_errors,
    to_regclass('public.ai_spend')                             is not null as present_13_ai_spend,
    to_regproc('public.ai_credit_summary')                     is not null as present_13_ai_credit_summary,
    to_regproc('public.record_ai_text_spend')                  is not null as present_14_record_ai_text_spend,
    to_regclass('public.page_library')                         is not null as present_15_page_library,
    to_regclass('public.book_series')                          is not null as present_16_book_series,
    exists (select 1 from storage.buckets where id = 'book-images')  as present_07_bucket_book_images,
    exists (select 1 from storage.buckets where id = 'book-audio')   as present_16_bucket_book_audio,
    to_regclass('public.picture_book_sessions')                is not null as absent_17_picture_book_sessions,
    to_regclass('public.ai_image_jobs')                        is not null as absent_17_ai_image_jobs,
    exists (select 1 from storage.buckets where id = 'book-private') as absent_17_bucket_book_private,
    to_regclass('public.user_styles')                          is not null as absent_18_user_styles,
    to_regclass('public.visual_bibles')                        is not null as absent_19_visual_bibles,
    to_regclass('public.art_direction_versions')               is not null as absent_20_art_direction_versions,
    to_regclass('public.image_quality_reviews')                is not null as absent_21_image_quality_reviews,
    to_regproc('public.redact_private_refs')                   is not null as absent_22_redact_private_refs,
    exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'books' and column_name = 'design') as absent_23_books_design
)
select jsonb_pretty(to_jsonb(p) || jsonb_build_object(
  'server_version', current_setting('server_version'),
  'verdict', case
    when not (present_04_get_shared_book and present_10_kid_book and present_12_app_errors and present_13_ai_spend
              and present_13_ai_credit_summary and present_14_record_ai_text_spend and present_15_page_library
              and present_16_book_series and present_07_bucket_book_images and present_16_bucket_book_audio)
      then 'STOP: something from 00-16 is missing'
    when absent_17_picture_book_sessions or absent_17_ai_image_jobs or absent_17_bucket_book_private or absent_18_user_styles
         or absent_19_visual_bibles or absent_20_art_direction_versions or absent_21_image_quality_reviews
         or absent_22_redact_private_refs or absent_23_books_design
      then 'PARTLY MIGRATED: some of 17-23 already exist; report before continuing'
    else 'ready' end
)) as gate_b_precheck
from p;
