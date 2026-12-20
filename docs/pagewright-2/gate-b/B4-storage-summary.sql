-- Gate B: storage preservation record (summary). READ-ONLY.
-- Aggregates only: no object names, no user ids. Safe to share the output.
-- Save it with the backup; Gate E compares against it (counts may only grow).
select jsonb_pretty(jsonb_build_object(
  'taken_at', now(),
  'buckets', (select coalesce(jsonb_agg(s order by s.bucket), '[]'::jsonb) from (
      select b.id as bucket, b.public, b.file_size_limit, b.allowed_mime_types,
             count(o.id) as objects,
             count(distinct (storage.foldername(o.name))[1]) as owner_folders,
             coalesce(sum((o.metadata->>'size')::bigint), 0) as bytes,
             min(o.created_at) as oldest, max(o.created_at) as newest
        from storage.buckets b left join storage.objects o on o.bucket_id = b.id
       group by b.id, b.public, b.file_size_limit, b.allowed_mime_types) s),
  'storage_object_policies', (select coalesce(jsonb_agg(policyname order by policyname), '[]'::jsonb)
                                from pg_policies where schemaname = 'storage' and tablename = 'objects')
)) as gate_b_storage_summary;
