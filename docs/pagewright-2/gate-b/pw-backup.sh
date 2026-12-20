#!/bin/bash
# Pagewright Gate B: READ-ONLY backup of the production database and storage
# into an encrypted, mounted volume. Run by the owner, in their own terminal.
#
#   ./pw-backup.sh            # asks for host, user and password (password hidden)
#
# What it does, in order (it stops at the first problem):
#   1. preflight: Docker running, image postgres:17 present (never pulled),
#      the target is a mounted ENCRYPTED disk image, free space on this Mac;
#   2. read-only size query, then asks you to confirm before writing anything;
#   3. read-only metadata: exact row counts, every public function definition,
#      grants, RLS policies, the storage manifest;
#   4. pg_dump (custom format) of public, auth and storage + schema-only text
#      + roles without passwords;
#   5. downloads every storage object through its public URL (no key needed)
#      and checks size and MD5 against the manifest;
#   6. SHA256SUMS of everything, then runs pw-verify.sh.
#
# Nothing is written to the database: every query runs in a READ ONLY
# transaction, and pg_dump only reads. The password is read with echo off,
# lives only in this process's environment (and the short-lived pg containers
# it starts) and is unset on exit. Nothing secret is written to disk.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
IMG=postgres:17
BK="${PW_BK:-/Volumes/PW-BACKUP}"
FLOOR_MB=10240
NET="${PW_DOCKER_NET:-bridge}"
export PGPORT="${PW_PGPORT:-5432}" PGDATABASE="${PW_PGDATABASE:-postgres}" PGSSLMODE="${PW_PGSSLMODE:-require}" PGAPPNAME=pw-gate-b-backup
trap 'unset PGPASSWORD' EXIT

say() { printf '\n== %s\n' "$*"; }
die() { # an attempt that wrote no file leaves no empty folder behind
  if [ -n "${OUT:-}" ] && [ -d "$OUT" ] && [ -z "$(find "$OUT" -type f | head -1)" ]; then rm -r "$OUT"; fi
  printf '\nSTOP: %s\n' "$*" >&2; exit 1; }

# ---------- 1. preflight
say "1. Preflight"
docker info >/dev/null 2>&1 || die "Docker Desktop is not running."
docker image inspect "$IMG" >/dev/null 2>&1 || die "Image $IMG is not present locally (this script never downloads it)."
[ -d "$BK" ] || die "$BK is not mounted. Attach the encrypted image first (see README)."
IMGINFO="$(hdiutil info | awk -v mp="$BK" '/^image-path/ {p=substr($0, index($0,":")+2); e="?"} /^image-encrypted/ {e=$NF} $NF==mp {print e "\t" p}' | tail -1)"
[ -n "$IMGINFO" ] || die "$BK is not a mounted disk image."
IMGPATH="${IMGINFO#*$'\t'}"
[ "${IMGINFO%%$'\t'*}" = TRUE ] || die "$BK is not an encrypted disk image."
host_free=$(df -m "$HOME" | awk 'NR==2 {print $4}')
bk_free=$(df -m "$BK" | awk 'NR==2 {print $4}')
echo "Encrypted image: $IMGPATH"
echo "Free on this Mac: ${host_free} MB (floor ${FLOOR_MB} MB); free in the image: ${bk_free} MB"

if [ -z "${PGHOST:-}" ]; then
  PGHOST="${PW_PGHOST:-}"; [ -n "$PGHOST" ] || read -r -p "Session pooler host (Dashboard → Connect → Session pooler): " PGHOST
fi
if [ -z "${PGUSER:-}" ]; then
  PGUSER="${PW_PGUSER:-}"; [ -n "$PGUSER" ] || read -r -p "User (postgres.<project-ref>): " PGUSER
fi
if [ -z "${PGPASSWORD:-}" ]; then read -r -s -p "Database password (hidden): " PGPASSWORD; echo; fi
export PGHOST PGUSER PGPASSWORD
REF="${PGUSER#postgres.}"
STORAGE_BASE="${PW_STORAGE_BASE:-https://${REF}.supabase.co}"

TS="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$BK/pw-backup-$TS"
[ -e "$OUT" ] && die "$OUT already exists (earlier backups are never overwritten)."

pg() { # a pg client in a throwaway container; no folder is shared, all output comes back on stdout
  docker run --rm -i --pull never --network "$NET" --user "$(id -u):$(id -g)" \
    -e PGPASSWORD -e PGHOST -e PGPORT -e PGUSER -e PGDATABASE -e PGSSLMODE -e PGAPPNAME -e HOME=/tmp \
    "$IMG" "$@"
}
ro() { # one read-only query → unaligned, tab-separated rows on stdout
  { echo "begin transaction read only;"; cat; echo "commit;"; } |
    pg psql -X -q -v ON_ERROR_STOP=1 -At -F $'\t' -f - | grep -v -e '^BEGIN$' -e '^COMMIT$' || true
}

# ---------- 2. size check, before anything is written
say "2. Size check (read-only)"
mkdir -p "$OUT"/{db,meta,storage}; chmod 700 "$OUT"
SIZES="$(ro <<'SQL'
select current_setting('server_version_num')::int / 10000,
       current_setting('server_version'),
       pg_database_size(current_database()),
       (select coalesce(sum(pg_total_relation_size(c.oid)), 0) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname in ('public', 'auth', 'storage') and c.relkind in ('r', 'p', 'm')),
       (select count(*) from storage.objects),
       (select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects),
       (select string_agg(id || ':' || case when public then 'public' else 'PRIVATE' end, ',' order by id) from storage.buckets);
SQL
)" || die "Could not connect or query. Check host, user and password."
[ -n "$SIZES" ] || die "Could not connect or query. Check host, user and password."
IFS=$'\t' read -r MAJOR VER DBB SCHB NOBJ SOBJ BUCKETS <<<"$SIZES"
mb() { awk -v b="$1" 'BEGIN {printf "%.2f", b/1048576}'; }
printf 'server %s | database %s MB | public+auth+storage %s MB | storage %s objects, %s MB | buckets %s\n' \
  "$VER" "$(mb "$DBB")" "$(mb "$SCHB")" "$NOBJ" "$(mb "$SOBJ")" "$BUCKETS"
printf '{"server_version":"%s","database_bytes":%s,"schemas_bytes":%s,"storage_objects":%s,"storage_bytes":%s,"buckets":"%s"}\n' \
  "$VER" "$DBB" "$SCHB" "$NOBJ" "$SOBJ" "$BUCKETS" > "$OUT/meta/sizing.json"
[ "$MAJOR" -le 17 ] || die "Server is PostgreSQL $MAJOR; pg_dump 17 is too old for it."
NEED_MB=$(( (SCHB + SOBJ) / 1048576 * 3 / 2 + 50 ))   # dump ≤ table size; storage 1:1; 50% margin
echo "Estimated space needed: ~${NEED_MB} MB (inside the image, so also on this Mac)."
[ "$NEED_MB" -lt "$bk_free" ] || die "Not enough room in the encrypted image (${bk_free} MB)."
[ $((host_free - NEED_MB)) -gt "$FLOOR_MB" ] || die "This would take the Mac below the ${FLOOR_MB} MB floor. Use an external drive."
# Automatic identity guards (instead of the question) when the expected values are given.
if [ -n "${PW_EXPECT_REF:-}" ]; then
  [ "$REF" = "$PW_EXPECT_REF" ] || die "Connected project is not the expected one (user does not match ${PW_EXPECT_REF})."
  echo "project ref matches the app's NEXT_PUBLIC_SUPABASE_URL: yes"
fi
if [ -n "${PW_EXPECT_OBJECTS:-}" ]; then
  [ "$NOBJ" = "$PW_EXPECT_OBJECTS" ] || die "Storage has $NOBJ objects, expected $PW_EXPECT_OBJECTS: not the expected project or state."
  echo "storage object count matches the expected $PW_EXPECT_OBJECTS: yes"
  PW_ASSUME_YES=1
fi
if [ "${PW_ASSUME_YES:-}" != 1 ]; then
  read -r -p "Continue with the backup? [y/N] " a; [ "$a" = y ] || [ "$a" = Y ] || die "Cancelled by you."
fi

# ---------- 3. metadata (read-only)
say "3. Metadata (read-only)"
COUNTS_SQL="$(cat <<'SQL'
select t.table_schema || '.' || t.table_name,
       (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', t.table_schema, t.table_name), false, true, '')))[1]::text
  from information_schema.tables t
 where t.table_schema in ('public', 'auth', 'storage') and t.table_type = 'BASE TABLE'
 order by 1;
SQL
)"
echo "$COUNTS_SQL" > "$OUT/meta/counts.sql"
ro <<<"$COUNTS_SQL" > "$OUT/meta/counts.prod.tsv"
ro > "$OUT/meta/functions-public.sql" <<'SQL'
select '-- ' || p.oid::regprocedure::text || E'\n' || pg_get_functiondef(p.oid) || E';\n'
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prokind in ('f', 'p')
   and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
 order by 1;
SQL
ro > "$OUT/meta/function-grants.tsv" <<'SQL'
select p.oid::regprocedure::text, coalesce(p.proacl::text, '(default)'), p.prosecdef
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prokind in ('f', 'p')
   and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
 order by 1;
SQL
ro > "$OUT/meta/table-grants.tsv" <<'SQL'
select n.nspname || '.' || c.relname, c.relkind, coalesce(c.relacl::text, '(default)'), c.relrowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname in ('public', 'storage') and c.relkind in ('r', 'v', 'm', 'S', 'p')
 order by 1;
SQL
ro > "$OUT/meta/policies.tsv" <<'SQL'
select schemaname, tablename, policyname, permissive, array_to_string(roles, ','), cmd, coalesce(qual, ''), coalesce(with_check, '')
  from pg_policies where schemaname in ('public', 'storage') order by 1, 2, 3;
SQL
ro > "$OUT/meta/share-functions.sha256" <<'SQL'
select 'get_shared_book', encode(sha256(convert_to(pg_get_functiondef(to_regprocedure('public.get_shared_book(uuid)')), 'UTF8')), 'hex')
union all
select 'kid_book', encode(sha256(convert_to(pg_get_functiondef(to_regprocedure('public.kid_book(uuid,uuid)')), 'UTF8')), 'hex');
SQL
pg psql -X -q -v ON_ERROR_STOP=1 -c "begin transaction read only" \
  -c "\copy (select bucket_id, name, (metadata->>'size')::bigint as bytes, metadata->>'mimetype' as mimetype, metadata->>'eTag' as etag, created_at from storage.objects order by bucket_id, name) to stdout with (format csv, header)" \
  -c "commit" > "$OUT/meta/storage-manifest.csv"
echo "tables: $(wc -l < "$OUT/meta/counts.prod.tsv" | tr -d ' '), public functions: $(grep -c '^-- ' "$OUT/meta/functions-public.sql"), policies: $(wc -l < "$OUT/meta/policies.tsv" | tr -d ' '), objects in manifest: $(( $(wc -l < "$OUT/meta/storage-manifest.csv") - 1 ))"

# read-only checks B1, B2 (schema pre-check), B3 and B4, exactly as in the SQL Editor
for f in B1-sizing B2-schema-precheck B3-function-backup B4-storage-summary; do
  ro < "$HERE/$f.sql" > "$OUT/meta/$f.json"
done
echo "B2 verdict: $(/usr/bin/python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["verdict"])' "$OUT/meta/B2-schema-precheck.json")"

# ---------- 4. pg_dump (read-only by design)
say "4. pg_dump"
pg pg_dump --format=custom --compress=6 --schema=public --schema=auth --schema=storage > "$OUT/db/prod.dump"
pg pg_dump --schema-only --schema=public > "$OUT/db/schema-public.sql"
if ! pg pg_dumpall --roles-only --no-role-passwords > "$OUT/db/roles.sql" 2>"$OUT/db/roles.err"; then
  echo "note: roles dump not permitted on this server (not needed for the data; see db/roles.err)"
else rm -f "$OUT/db/roles.err"; fi
ls -l "$OUT/db" | awk 'NR>1 {printf "  %-20s %s bytes\n", $9, $5}'

# ---------- 5. storage objects
say "5. Storage objects (public URLs, no key)"
/usr/bin/python3 -I "$HERE/pw-storage.py" download "$OUT" "$STORAGE_BASE"

# ---------- 6. checksums + verification
say "6. Checksums"
( cd "$OUT" && find . -type f ! -name SHA256SUMS ! -name VERIFY.txt -print0 | sort -z | xargs -0 shasum -a 256 > SHA256SUMS )
echo "$(wc -l < "$OUT/SHA256SUMS" | tr -d ' ') files hashed"
unset PGPASSWORD
"$HERE/pw-verify.sh" "$OUT"
