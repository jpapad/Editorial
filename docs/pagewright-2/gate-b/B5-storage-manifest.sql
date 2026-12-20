-- Gate B, OPTIONAL: full object manifest. READ-ONLY.
-- SENSITIVE: object names contain user ids. Export as CSV straight into the
-- encrypted backup folder ("Export → CSV" in the SQL Editor). Never paste
-- this result into a chat, ticket or the repo.
select o.bucket_id, o.name, (o.metadata->>'size')::bigint as bytes,
       o.metadata->>'mimetype' as mimetype, o.metadata->>'eTag' as etag,
       o.created_at, o.updated_at
  from storage.objects o
 order by o.bucket_id, o.name;
