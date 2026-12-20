-- Gate B: save the two function definitions that SQL 22 replaces (needed
-- for its rollback). READ-ONLY. One SELECT, one JSON result.
-- Optional cross-check: pw-backup.sh already saves both (meta/functions-public.sql,
-- meta/share-functions.sha256). If you copy them by hand, save them in the encrypted folder as
--   get_shared_book.before-22.sql and kid_book.before-22.sql
-- and note the two sha256 values from this result. The definitions contain
-- no user data, but keep them with the backup, not in the repo.
select jsonb_pretty(jsonb_build_object(
  'taken_at', now(),
  'get_shared_book_sha256', encode(sha256(convert_to(pg_get_functiondef(to_regprocedure('public.get_shared_book(uuid)')), 'UTF8')), 'hex'),
  'kid_book_sha256',        encode(sha256(convert_to(pg_get_functiondef(to_regprocedure('public.kid_book(uuid,uuid)')), 'UTF8')), 'hex'),
  'get_shared_book', pg_get_functiondef(to_regprocedure('public.get_shared_book(uuid)')),
  'kid_book',        pg_get_functiondef(to_regprocedure('public.kid_book(uuid,uuid)')),
  'grants', (select jsonb_agg(jsonb_build_object('function', p.oid::regprocedure::text, 'acl', p.proacl::text) order by p.proname)
               from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname in ('get_shared_book', 'kid_book'))
)) as gate_b_function_backup;
