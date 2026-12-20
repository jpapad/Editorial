-- Gate C: final check, ONLY after 23 (it calls redact_private_refs, which
-- exists only after 22). READ-ONLY. One SELECT, one JSON result.
-- Expected: every value true.
select jsonb_pretty(jsonb_build_object(
  'book_private_exists_and_private', exists (select 1 from storage.buckets where id = 'book-private' and public = false),
  'book_private_policies_3', (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
                                and policyname ilike '%private pictures%') = 3,
  'redact_gives_all_zero_token',
     public.redact_private_refs('{"src":"pw-private:book-private/22222222-2222-4222-8222-222222222222/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png"}'::jsonb)->>'src'
       = 'pw-private:book-private/00000000-0000-0000-0000-000000000000/0000000000000000000000000000000000000000000000000000000000000000.png',
  'redact_leaves_public_urls', public.redact_private_refs('{"src":"https://x.supabase.co/storage/v1/object/public/book-images/a.png"}'::jsonb)->>'src'
       = 'https://x.supabase.co/storage/v1/object/public/book-images/a.png',
  'rls_on_all_new_tables', (select bool_and(relrowsecurity) and count(*) = 9 from pg_class
                             where relnamespace = 'public'::regnamespace and relkind = 'r'
                               and relname in ('picture_book_sessions', 'ai_image_jobs', 'user_styles', 'style_favorites',
                                               'visual_bibles', 'visual_bible_versions', 'art_direction_versions',
                                               'image_quality_reviews', 'image_review_decisions')),
  'anon_cannot_call_redact', not has_function_privilege('anon', 'public.redact_private_refs(jsonb)', 'execute'),
  'anon_can_call_share_functions', has_function_privilege('anon', 'public.get_shared_book(uuid)', 'execute')
                                   and has_function_privilege('anon', 'public.kid_book(uuid,uuid)', 'execute'),
  'books_design_nullable_and_untouched', (select count(*) from public.books where design is not null) = 0
)) as gate_c_final;
