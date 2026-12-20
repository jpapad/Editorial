"""Pagewright Gate B: storage object backup and check (standard library only).

  python3 -I pw-storage.py download <backup dir> <https://<ref>.supabase.co>
  python3 -I pw-storage.py verify   <backup dir>

download: reads meta/storage-manifest.csv, fetches each object of a PUBLIC
bucket through its public URL (GET only, no key), writes it under
storage/<bucket>/<name>, and checks the size and, where the eTag is a plain
MD5, the MD5. Objects of a private bucket are reported, not fetched.
verify: re-checks every file against the manifest and storage/SHA256SUMS.
Prints counts only, never object names (they contain user ids).
"""
import csv, hashlib, json, os, sys, urllib.parse, urllib.request


def rows(out):
    with open(os.path.join(out, "meta", "storage-manifest.csv"), newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def target(out, r):
    parts = [r["bucket_id"]] + r["name"].split("/")
    if any(p in ("", ".", "..") for p in parts) or r["name"].startswith("/"):
        raise ValueError("unsafe object name in manifest")
    return os.path.join(out, "storage", *parts)


def digests(path):
    md5, sha = hashlib.md5(), hashlib.sha256()
    n = 0
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            md5.update(chunk); sha.update(chunk); n += len(chunk)
    return n, md5.hexdigest(), sha.hexdigest()


def check(r, path):
    n, md5, sha = digests(path)
    etag = (r.get("etag") or "").strip('"').lower()
    size_ok = r["bytes"] == "" or n == int(r["bytes"])
    md5_ok = None if (not etag or "-" in etag or len(etag) != 32) else md5 == etag
    return n, sha, size_ok, md5_ok


def download(out, base):
    stats = {"objects": 0, "downloaded": 0, "bytes": 0, "size_ok": 0, "md5_ok": 0, "md5_not_checkable": 0, "failed": 0}
    sums = []
    for r in rows(out):
        stats["objects"] += 1
        path = target(out, r)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        url = f"{base.rstrip('/')}/storage/v1/object/public/{urllib.parse.quote(r['bucket_id'])}/{urllib.parse.quote(r['name'], safe='/')}"
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "pw-gate-b-backup"})
            with urllib.request.urlopen(req, timeout=60) as resp, open(path, "wb") as f:
                while chunk := resp.read(1 << 20):
                    f.write(chunk)
        except Exception as e:  # noqa: BLE001
            stats["failed"] += 1
            print(f"  failed: object #{stats['objects']} in bucket {r['bucket_id']} ({type(e).__name__} {getattr(e, 'code', '')})")
            continue
        n, sha, size_ok, md5_ok = check(r, path)
        stats["downloaded"] += 1; stats["bytes"] += n
        stats["size_ok"] += size_ok
        if md5_ok is None: stats["md5_not_checkable"] += 1
        else: stats["md5_ok"] += md5_ok
        sums.append(f"{sha}  {os.path.relpath(path, os.path.join(out, 'storage'))}")
    with open(os.path.join(out, "storage", "SHA256SUMS"), "w", encoding="utf-8") as f:
        f.write("\n".join(sums) + ("\n" if sums else ""))
    print(json.dumps(stats))
    bad = stats["failed"] or stats["size_ok"] != stats["downloaded"] or stats["md5_ok"] + stats["md5_not_checkable"] != stats["downloaded"]
    sys.exit(1 if bad else 0)


def verify(out):
    rs = rows(out)
    with open(os.path.join(out, "storage", "SHA256SUMS"), encoding="utf-8") as f:
        want = dict(reversed(line.rstrip("\n").split("  ", 1)) for line in f if line.strip())
    stats = {"manifest_objects": len(rs), "files_present": 0, "bytes": 0, "size_ok": 0, "md5_ok": 0,
             "md5_not_checkable": 0, "sha256_ok": 0}
    for r in rs:
        path = target(out, r)
        if not os.path.isfile(path):
            continue
        stats["files_present"] += 1
        n, sha, size_ok, md5_ok = check(r, path)
        stats["bytes"] += n; stats["size_ok"] += size_ok
        if md5_ok is None: stats["md5_not_checkable"] += 1
        else: stats["md5_ok"] += md5_ok
        stats["sha256_ok"] += want.get(os.path.relpath(path, os.path.join(out, "storage"))) == sha
    stats["all_ok"] = (stats["files_present"] == stats["manifest_objects"] == stats["size_ok"] == stats["sha256_ok"]
                       and stats["md5_ok"] + stats["md5_not_checkable"] == stats["files_present"])
    print(json.dumps(stats))
    sys.exit(0 if stats["all_ok"] else 1)


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "download":
        download(sys.argv[2], sys.argv[3])
    elif len(sys.argv) == 3 and sys.argv[1] == "verify":
        verify(sys.argv[2])
    else:
        sys.exit(__doc__)
