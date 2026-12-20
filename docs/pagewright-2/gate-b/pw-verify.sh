#!/bin/bash
# Pagewright Gate B: OFFLINE verification of a backup made by pw-backup.sh.
#
#   ./pw-verify.sh /Volumes/PW-BACKUP/pw-backup-<timestamp>
#
# It never connects to production. It checks:
#   1. integrity: every file against SHA256SUMS;
#   2. readability: pg_restore can read the dump's table of contents, and it
#      holds table data, functions, grants and policies, including
#      get_shared_book(uuid) and kid_book(uuid, uuid) with their grants;
#   3. restore: a test restore into a throwaway postgres:17 container with NO
#      network and its data in memory (tmpfs), so the restored personal data
#      never touches a disk; then exact row counts and the two function
#      definitions are compared with what production had; the container is
#      removed at the end;
#   4. storage: every object present, size, MD5 and SHA-256 match.
# The summary (VERIFY.txt) holds counts, booleans and object-type names only,
# no row content and no storage object names, so it can be shared.
set -uo pipefail
OUT="${1:?usage: pw-verify.sh <backup folder>}"; OUT="$(cd "$OUT" && pwd)"
HERE="$(cd "$(dirname "$0")" && pwd)"
IMG=postgres:17
C="pw-restore-test-$$"
LOG="$OUT/verify.log"; SUM="$OUT/VERIFY.txt"
: > "$LOG"; : > "$SUM"
ok=0; bad=0
res() { if [ "$1" = 0 ]; then ok=$((ok+1)); s=PASS; else bad=$((bad+1)); s=FAIL; fi; printf '%s %s\n' "$s" "$2" | tee -a "$SUM"; }
cleanup() { docker rm -f "$C" >/dev/null 2>&1 || true; }
trap cleanup EXIT
echo "Backup: $(basename "$OUT")   verified: $(date -u +%Y-%m-%dT%H:%MZ)" | tee -a "$SUM"

# 1. integrity
( cd "$OUT" && shasum -a 256 -c --quiet SHA256SUMS ) >>"$LOG" 2>&1
res $? "1 integrity: $(wc -l < "$OUT/SHA256SUMS" | tr -d ' ') files match SHA256SUMS"

# 2. readability of the dump
dk() { docker run --rm -i --pull never --network none "$IMG" "$@"; }
dk pg_restore --list < "$OUT/db/prod.dump" > "$OUT/db/prod.toc" 2>>"$LOG"
res $? "2 pg_restore reads the dump ($(du -h "$OUT/db/prod.dump" | cut -f1))"
td=$(grep -c ' TABLE DATA ' "$OUT/db/prod.toc"); fn=$(grep -c ' FUNCTION ' "$OUT/db/prod.toc")
acl=$(grep -c ' ACL ' "$OUT/db/prod.toc"); pol=$(grep -c ' POLICY ' "$OUT/db/prod.toc")
echo "   contents: $td table-data, $fn functions, $acl grants (ACL), $pol policies" | tee -a "$SUM"
[ "$td" -gt 0 ] && [ "$fn" -gt 0 ] && [ "$acl" -gt 0 ] && [ "$pol" -gt 0 ]; res $? "2 dump has data, functions, grants and policies"
grep -q 'FUNCTION public get_shared_book(uuid)' "$OUT/db/prod.toc" && grep -q 'FUNCTION public kid_book(uuid, uuid)' "$OUT/db/prod.toc" \
  && grep -q 'ACL public FUNCTION get_shared_book(' "$OUT/db/prod.toc" && grep -q 'ACL public FUNCTION kid_book(' "$OUT/db/prod.toc"
res $? "2 dump has get_shared_book and kid_book with their grants"
n_tbl=$(wc -l < "$OUT/meta/counts.prod.tsv" | tr -d ' ')
[ "$n_tbl" -gt 0 ] && [ -s "$OUT/meta/functions-public.sql" ] && [ -s "$OUT/meta/function-grants.tsv" ] && [ -s "$OUT/meta/policies.tsv" ]
res $? "2 plain copies: $n_tbl table counts, $(grep -c '^-- ' "$OUT/meta/functions-public.sql") function definitions, grants, $(grep -cE $'^(public|storage)\t' "$OUT/meta/policies.tsv") policies"

# 3. test restore: no network, no shared folder, data in memory only
docker run -d --pull never --name "$C" --network none \
  --tmpfs /var/lib/postgresql/data:rw,size=1536m --tmpfs /restore:rw,size=1024m,mode=1777 \
  -e POSTGRES_PASSWORD="$(openssl rand -hex 16)" -e POSTGRES_HOST_AUTH_METHOD=trust \
  "$IMG" >/dev/null 2>>"$LOG"
for i in $(seq 1 60); do docker exec "$C" pg_isready -U postgres -q 2>/dev/null && break; sleep 1; done
sleep 2; docker exec "$C" pg_isready -U postgres -q; res $? "3 throwaway restore database started (no network, tmpfs)"
docker exec -i "$C" sh -c 'cat > /restore/prod.dump' < "$OUT/db/prod.dump"
docker exec -i "$C" sh -c 'cat > /restore/counts.sql' < "$OUT/meta/counts.sql"
q() { docker exec -i "$C" psql -X -q -U postgres -d postgres -v ON_ERROR_STOP=1 -At -F $'\t' "$@"; }
# roles the dump refers to (owners and grantees), created empty and NOLOGIN
roles=$(docker exec "$C" sh -c "pg_restore --schema-only -f - /restore/prod.dump" 2>>"$LOG" \
  | sed -nE 's/.* OWNER TO ([^;]+);$/\1/p; s/^(GRANT|REVOKE) .* (TO|FROM) ([^;]+);$/\3/p' \
  | sed -E 's/ WITH GRANT OPTION//; s/ GRANTED BY .*//' | tr ',' '\n' | tr -d ' "' | grep -vE '^(postgres|PUBLIC|public|pg_.*)$' | sort -u)
for r in $roles; do q -c "do \$\$ begin create role \"$r\" nologin; exception when duplicate_object then null; end \$\$;" >>"$LOG" 2>&1; done
q -c 'create schema if not exists extensions; create extension if not exists "uuid-ossp" with schema extensions; create extension if not exists pgcrypto with schema extensions; create extension if not exists pg_trgm with schema extensions;' >>"$LOG" 2>&1
docker exec "$C" pg_restore -U postgres -d postgres --no-password /restore/prod.dump > "$OUT/restore-errors.log" 2>&1
nerr=$(grep '^pg_restore: error:' "$OUT/restore-errors.log" | grep -vc 'schema "public" already exists')
echo "   restore: $(echo "$roles" | grep -c .) roles pre-created, $nerr unexpected restore errors (\"schema public already exists\" is expected and not counted; details in restore-errors.log, inside the encrypted volume)" | tee -a "$SUM"
grep -oE 'TOC entry [0-9]+; [0-9]+ [0-9]+ [A-Z][A-Z ]+ [a-z_]+ [^ ]+' "$OUT/restore-errors.log" | sed -E 's/TOC entry [0-9]+; [0-9]+ [0-9]+ /   failed object: /' | sort | uniq -c | head -40 | tee -a "$SUM"
# exact row counts, same query as production
q -f /restore/counts.sql > "$OUT/meta/counts.restored.tsv" 2>>"$LOG"
if diff "$OUT/meta/counts.prod.tsv" "$OUT/meta/counts.restored.tsv" > "$OUT/meta/counts.diff"; then d=0; else d=1; fi
res $d "3 exact row counts equal in $n_tbl tables (public, auth, storage); total rows $(awk -F'\t' '{s+=$2} END {print s}' "$OUT/meta/counts.prod.tsv")"
[ $d = 0 ] || sed -E 's/^([<>]) ([^\t]+)\t(.*)$/   \1 \2 rows=\3/' "$OUT/meta/counts.diff" | head -20 | tee -a "$SUM"
fsha=$(q -c "select 'get_shared_book', encode(sha256(convert_to(pg_get_functiondef(to_regprocedure('public.get_shared_book(uuid)')), 'UTF8')), 'hex') union all select 'kid_book', encode(sha256(convert_to(pg_get_functiondef(to_regprocedure('public.kid_book(uuid,uuid)')), 'UTF8')), 'hex');" 2>>"$LOG")
[ -n "$fsha" ] && [ "$fsha" = "$(cat "$OUT/meta/share-functions.sha256")" ]
res $? "3 get_shared_book and kid_book restored byte-identical (sha256 equals production)"
g=$(q -c "select has_function_privilege('anon', 'public.get_shared_book(uuid)', 'execute') and has_function_privilege('anon', 'public.kid_book(uuid,uuid)', 'execute') and not has_function_privilege('anon', 'public.ai_credit_summary(text)', 'execute');" 2>>"$LOG")
[ "$g" = t ]; res $? "3 grants restored (anon may call the share functions, not the credit summary)"
cleanup

# 4. storage
st=$(/usr/bin/python3 -I "$HERE/pw-storage.py" verify "$OUT"); s=$?
echo "   storage: $st" | tee -a "$SUM"
res $s "4 storage objects complete, sizes, MD5 and SHA-256 match"

echo "RESULT: $ok passed, $bad failed" | tee -a "$SUM"
( cd "$OUT" && shasum -a 256 VERIFY.txt verify.log restore-errors.log meta/counts.restored.tsv meta/counts.diff db/prod.toc > VERIFY.SHA256SUMS )
[ "$bad" = 0 ]
