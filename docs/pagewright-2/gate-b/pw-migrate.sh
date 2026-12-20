#!/bin/bash
# Pagewright Gate C: run sql/17 → sql/23 on production, one file at a time.
# Run by the owner in their own terminal (the database password is typed
# here, hidden, and never written anywhere).
#
# Order (stops at the first problem; never retries; never runs 00_ALL.sql):
#   1. backup: the encrypted image is mounted, the approved backup is there,
#      its VERIFY.txt says 0 failed and its files still match SHA256SUMS;
#   2. files: sql/17–23 match the runbook's sha256 and git HEAD;
#   3. project + schema: expected project ref, B2 verdict "ready",
#      C-postcheck next_to_run = 17; snapshot of row counts and storage;
#   4. for N in 17..23: begin; lock_timeout 5s; statement_timeout 60s;
#      <file>; commit; then C-postcheck must show mN true and the next N;
#   5. C-final (all true), row counts and storage compared with the snapshot.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$(cd "$HERE/../../.." && pwd)"
IMG=postgres:17
NET="${PW_DOCKER_NET:-bridge}"
SPARSE="${PW_IMAGE:-$HOME/Backups/pagewright/pw-backup.sparsebundle}"
BK="${PW_BK:-/Volumes/PW-BACKUP}"
BACKUP="${PW_BACKUP_NAME:-pw-backup-20261220T180428Z}"
LOGDIR="${PW_LOGDIR:-$HOME/Backups/pagewright/logs}"
export PGPORT="${PW_PGPORT:-5432}" PGDATABASE="${PW_PGDATABASE:-postgres}" PGSSLMODE="${PW_PGSSLMODE:-require}" PGAPPNAME=pw-gate-c-migrate
export PGHOST="${PW_PGHOST:?}" PGUSER="${PW_PGUSER:?}"
EXPECT_REF="${PW_EXPECT_REF:?}"
trap 'unset PGPASSWORD' EXIT
RUN="gate-c-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$LOGDIR/$RUN"; L="$LOGDIR/$RUN"
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
say() { printf '\n== [%s] %s\n' "$(now)" "$*"; }
die() { printf '\n[%s] STOP: %s\n' "$(now)" "$*" >&2; echo "STOPPED" > "$L/STATUS"; exit 1; }
pg() { docker run --rm -i --pull never --network "$NET" -e PGPASSWORD -e PGHOST -e PGPORT -e PGUSER -e PGDATABASE -e PGSSLMODE -e PGAPPNAME -e HOME=/tmp "$IMG" "$@"; }
ro() { local o rc; o=$({ echo "begin transaction read only;"; cat; echo "commit;"; } | pg psql -X -q -v ON_ERROR_STOP=1 -At -F $'\t' -f -); rc=$?
  printf '%s\n' "$o" | grep -v -e '^BEGIN$' -e '^COMMIT$'; return $rc; }
js() { /usr/bin/python3 -I -c "import json,sys; d=json.load(open(sys.argv[1])); print($2)" "$1"; }

# ---------- 1. backup
say "1. Backup"
if [ ! -d "$BK" ]; then
  echo "Mounting the encrypted backup image: type the IMAGE password if asked."
  hdiutil attach "$SPARSE" >/dev/null || die "Could not mount the backup image."
fi
[ -d "$BK/$BACKUP" ] || die "Backup $BACKUP not found in $BK."
grep -q '^RESULT: 10 passed, 0 failed$' "$BK/$BACKUP/VERIFY.txt" || die "The backup's VERIFY.txt is not '10 passed, 0 failed'."
( cd "$BK/$BACKUP" && shasum -a 256 -c --quiet SHA256SUMS ) || die "Backup files no longer match SHA256SUMS."
echo "backup $BACKUP: present, VERIFY 10/0, $(wc -l < "$BK/$BACKUP/SHA256SUMS" | tr -d ' ') files match SHA256SUMS, dump sha256 $(shasum -a 256 "$BK/$BACKUP/db/prod.dump" | cut -c1-16)"

# ---------- 2. migration files
say "2. Migration files"
EXPECTED="17_picture_book_sessions.sql 5da1e13c1612e23b
18_style_library.sql 86cc91f0a7594246
19_visual_bibles.sql 0d068b96a9f64d7e
20_art_directions.sql 4541c20bcde499e0
21_quality_reviews.sql 60ad7f44f5d7e47f
22_private_share_redaction.sql 016333ccfe8e131f
23_book_design.sql 38ff0ebae700a333"
while read -r f h; do
  got=$(shasum -a 256 "$APP/sql/$f" | cut -c1-16)
  [ "$got" = "$h" ] || die "$f sha256 $got, runbook says $h."
  git -C "$APP" diff --quiet HEAD -- "sql/$f" || die "$f differs from git HEAD."
  echo "  $f  $got  ok"
done <<<"$EXPECTED"
echo "git HEAD $(git -C "$APP" rev-parse --short HEAD)"

# ---------- 3. project + schema + snapshot
say "3. Project and schema (read-only)"
[ "${PGUSER#postgres.}" = "$EXPECT_REF" ] || die "User does not belong to the expected project."
if [ -z "${PGPASSWORD:-}" ]; then read -r -s -p "Database password (hidden): " PGPASSWORD; echo; fi
export PGPASSWORD
ro < "$HERE/B2-schema-precheck.sql" > "$L/B2-before.json" 2>"$L/err.txt" || die "Could not connect or query: $(head -c 200 "$L/err.txt" | tr '\n' ' ')"
[ "$(js "$L/B2-before.json" 'd["verdict"]')" = ready ] || die "B2 verdict is '$(js "$L/B2-before.json" 'd["verdict"]')', not ready."
ro < "$HERE/C-postcheck.sql" > "$L/C-before.json" || die "C-postcheck failed."
[ "$(js "$L/C-before.json" 'd["next_to_run"]')" = 17 ] || die "C-postcheck next_to_run is not 17."
ro < "$BK/$BACKUP/meta/counts.sql" > "$L/counts-before.tsv" || die "Row count snapshot failed."
ro < "$HERE/B4-storage-summary.sql" > "$L/storage-before.json" || die "Storage snapshot failed."
NOBJ=$(js "$L/storage-before.json" 'sum(b["objects"] for b in d["buckets"])')
echo "project ref $EXPECT_REF; B2 verdict ready; next_to_run 17; $(wc -l < "$L/counts-before.tsv" | tr -d ' ') tables, $(awk -F'\t' '{s+=$2} END {print s}' "$L/counts-before.tsv") rows; $NOBJ storage objects"
if ! diff -q "$BK/$BACKUP/meta/counts.prod.tsv" "$L/counts-before.tsv" >/dev/null; then
  echo "  note: row counts changed since the backup (normal app use):"
  diff "$BK/$BACKUP/meta/counts.prod.tsv" "$L/counts-before.tsv" | sed -nE 's/^([<>]) ([^\t]+)\t(.*)$/    \1 \2 \3/p'
fi

# ---------- 4. migrations
n_prev=""
while read -r f h; do
  N="${f%%_*}"
  say "4. Migration $f"
  start=$(now)
  { echo "begin;"; echo "set local lock_timeout = '5s';"; echo "set local statement_timeout = '60s';"; cat "$APP/sql/$f"; echo; echo "commit;"; } \
    | pg psql -X -q -v ON_ERROR_STOP=1 -f - > "$L/$N.out" 2>&1
  rc=$?
  end=$(now)
  grep -v '^NOTICE' "$L/$N.out" | sed 's/^/    /' | head -20
  [ $rc = 0 ] || die "Migration $f failed (psql exit $rc) at $end. Its transaction was rolled back. No retry."
  ro < "$HERE/C-postcheck.sql" > "$L/C-after-$N.json" || die "C-postcheck after $f failed."
  nxt=$(js "$L/C-after-$N.json" 'd["next_to_run"]')
  want=$([ "$N" = 23 ] && echo done || echo $((N + 1)))
  ok_all=$(js "$L/C-after-$N.json" "all(d['m%d' % i] for i in range(17, $N + 1))")
  [ "$ok_all" = True ] && [ "$nxt" = "$want" ] || die "After $f: next_to_run=$nxt (expected $want), m17..m$N all true: $ok_all."
  echo "  $f: started $start, committed $end, C-postcheck m$N=true, next_to_run=$nxt" | tee -a "$L/RESULTS.txt"
done <<<"$EXPECTED"

# ---------- 5. final
say "5. Final checks (read-only)"
ro < "$HERE/C-final.sql" > "$L/C-final.json" || die "C-final failed to run."
cat "$L/C-final.json"
[ "$(js "$L/C-final.json" 'all(v is True for v in d.values())')" = True ] || die "C-final: not every check is true."
ro < "$BK/$BACKUP/meta/counts.sql" > "$L/counts-after.tsv" || die "Row counts after failed."
ro < "$HERE/B4-storage-summary.sql" > "$L/storage-after.json" || die "Storage summary after failed."
ro < "$HERE/B2-schema-precheck.sql" > "$L/B2-after.json" || true
# Existing tables: same rows unless the app wrote meanwhile; new tables: 0 rows.
/usr/bin/python3 -I - "$L" <<'PY'
import json, sys, os
L = sys.argv[1]
def tsv(p): return dict(l.rstrip("\n").split("\t") for l in open(p) if l.strip())
b, a = tsv(f"{L}/counts-before.tsv"), tsv(f"{L}/counts-after.tsv")
missing = [t for t in b if t not in a]
changed = {t: (int(b[t]), int(a[t])) for t in b if t in a and b[t] != a[t]}
# sql/17 adds exactly one row to storage.buckets (book-private): expected, not app activity
expected = {}
if changed.get("storage.buckets") and changed["storage.buckets"][1] - changed["storage.buckets"][0] == 1:
    expected["storage.buckets"] = "%d->%d (book-private, sql/17)" % changed.pop("storage.buckets")
new = {t: int(a[t]) for t in a if t not in b}
sb = {x["bucket"]: x["objects"] for x in json.load(open(f"{L}/storage-before.json"))["buckets"]}
sa = {x["bucket"]: x["objects"] for x in json.load(open(f"{L}/storage-after.json"))["buckets"]}
res = {
  "existing_tables_before": len(b), "existing_tables_still_present": len(b) - len(missing),
  "existing_tables_same_rows": len(b) - len(missing) - len(changed) - len(expected),
  "expected_change": expected,
  "changed_by_app_meanwhile": {t: f"{x}->{y}" for t, (x, y) in changed.items()},
  "new_tables": len(new), "new_tables_rows": sum(new.values()),
  "storage_before": sb, "storage_after": sa,
  "storage_existing_unchanged": all(sa.get(k) == v for k, v in sb.items()),
  "book_private_objects": sa.get("book-private"),
}
json.dump(res, open(f"{L}/integrity.json", "w"), indent=1)
print(json.dumps(res, indent=1))
ok = not missing and all(y >= x for x, y in changed.values()) and res["storage_existing_unchanged"] and res["new_tables_rows"] == 0 and sa.get("book-private") == 0
open(f"{L}/integrity.ok", "w").write("yes" if ok else "no")
PY
[ "$(cat "$L/integrity.ok")" = yes ] || die "Data/storage comparison is not clean (see integrity.json)."
echo "DONE" > "$L/STATUS"
mkdir -p "$BK/gate-c" && cp -R "$L" "$BK/gate-c/"
say "Gate C complete: 17–23 applied, every check passed. Log: $L"
