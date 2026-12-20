-- Gate B, step 1: size estimate before any backup. READ-ONLY.
-- One SELECT, one JSON result (the Supabase SQL Editor shows only the last
-- statement's result). Returns sizes and counts only: no row content, no
-- user ids, no object names. Safe to share the output.
select jsonb_pretty(jsonb_build_object(
  'server_version', current_setting('server_version'),
  'database_bytes', pg_database_size(current_database()),
  'database_pretty', pg_size_pretty(pg_database_size(current_database())),
  'public_schema_bytes', (select coalesce(sum(pg_total_relation_size(c.oid)), 0)
                            from pg_class c join pg_namespace n on n.oid = c.relnamespace
                           where n.nspname = 'public' and c.relkind in ('r', 'm', 'p')),
  'public_tables_largest', (select coalesce(jsonb_agg(t order by t.total_bytes desc), '[]'::jsonb) from (
      select c.relname as "table",
             pg_total_relation_size(c.oid) as total_bytes,
             pg_relation_size(c.oid) + coalesce(pg_total_relation_size(nullif(c.reltoastrelid, 0)), 0) as data_bytes,
             c.reltuples::bigint as approx_rows
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'
       order by pg_total_relation_size(c.oid) desc limit 12) t),
  'auth_users', (select count(*) from auth.users),
  'storage_by_bucket', (select coalesce(jsonb_agg(s order by s.bucket), '[]'::jsonb) from (
      select b.id as bucket, b.public,
             count(o.id) as objects,
             coalesce(sum((o.metadata->>'size')::bigint), 0) as bytes,
             pg_size_pretty(coalesce(sum((o.metadata->>'size')::bigint), 0)) as pretty
        from storage.buckets b left join storage.objects o on o.bucket_id = b.id
       group by b.id, b.public) s)
)) as gate_b_sizing;
