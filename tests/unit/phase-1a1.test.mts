// Pagewright 2.0, phase 1A.1 — hardening: the same job key can't be reused
// for a different request, failed/stale jobs are taken over by exactly one
// request (compare-and-set), "Change it with words" has its own job keys,
// private pictures inside saved books are kept as stable tokens (never
// signed links that expire, never public), a replay re-signs private links,
// and stored pictures carry the MIME type of their bytes. No network.
import { claimJob, jobDecision, requestHash, STALE_RUNNING_MS, validJobKey, type JobsDb } from "../../src/lib/imageJobs";
import { attemptName, jobKey } from "../../src/utils/pictureBookSession";
import { PRIVATE_TOKEN, privateIds, stableSrc, toStable, tokenId, withLinks } from "../../src/utils/privateAssets";
import { pictureAnswer, storePicture, type StorageLike } from "../../src/lib/serverAssets";
let fails = 0; const ok = (c: boolean, m: string, detail = "") => { console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : "")); if (!c) fails++; };

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const H = "e".repeat(64);
const meta = { provider: "google", model: "gemini-3-pro-image", width: 2048, height: 2048, requestedQuality: "print", requestedSize: "2K", deliveredSize: "2K", costUsd: 0.134, promptVersion: "pb-x", referenceIds: [], createdAt: "2026-12-18T00:00:00Z" };
const done = { asset: { id: `book-images/${USER}/${H}.png`, url: "https://x/y.png", private: false }, meta };
const now = Date.parse("2026-12-18T12:00:00Z");

// ---- request hashes and conflicts
const h1 = requestHash(["page", { scene: "a cat" }]);
ok(h1 === requestHash(["page", { scene: "a cat" }]) && h1 !== requestHash(["page", { scene: "a dog" }]) && /^[0-9a-f]{32}$/.test(h1), "a request's hash is stable, and differs for a different request");
ok(jobDecision({ status: "done", result: done, updated_at: "x", request_hash: h1 }, now, h1).action === "replay", "the same request with the same key: replayed (no new charge)");
ok(jobDecision({ status: "done", result: done, updated_at: "x", request_hash: h1 }, now, "other").action === "conflict", "a different request with a used key: refused, never handed another picture");
ok(jobDecision({ status: "running", result: null, updated_at: new Date(now - 1000).toISOString(), request_hash: h1 }, now, "other").action === "conflict", "…also while the first one is still drawing");
ok(jobDecision({ status: "failed", result: null, updated_at: "x", request_hash: h1 }, now, "other").action === "run", "a failed key may be retried with a changed request (nothing of the old one is kept)");
ok(jobDecision({ status: "done", result: done, updated_at: "x", request_hash: null }, now, h1).action === "replay", "a job recorded before hashes existed still replays");

// ---- "Change it with words" has its own keys
const ek = jobKey("6f1c2b3a-0000-4000-8000-000000000000", "edit", 2, 0);
ok(validJobKey(ek) && ek.includes(":edit:") && jobKey("s", "edit", 2, 1) !== ek, "an edit gets a job key of its own; a second change is a new key", ek);
ok(attemptName("edit", 2) !== attemptName("page", 2), "edits are counted apart from redraws");

// ---- claiming: insert races and compare-and-set takeovers
function fakeJobs(row: unknown, opts: { taken?: boolean; duplicate?: boolean } = {}) {
  const calls: string[] = [];
  const filters: string[] = [];
  const result = (data: unknown, error: { message: string; code?: string } | null = null) => Promise.resolve({ data, error });
  const query = (data: unknown) => {
    const q = {
      eq: (c: string, v: unknown) => { filters.push(`${c}=${v}`); return q; },
      in: (c: string, v: unknown[]) => { filters.push(`${c} in ${v.join("|")}`); return q; },
      maybeSingle: () => result(data),
      select: () => result(opts.taken === false ? [] : [{ job_key: "k" }]),
      then: (f: (v: unknown) => unknown) => result(data).then(f),
    };
    return q;
  };
  const inserted: Record<string, unknown>[] = [];
  const db = {
    from: () => ({
      select: () => { calls.push("select"); return query(row); },
      insert: (r: Record<string, unknown>) => { calls.push("insert"); inserted.push(r); return result(null, opts.duplicate ? { message: "duplicate key", code: "23505" } : null); },
      update: () => { calls.push("update"); return query(null); },
    }),
  };
  return { db: db as unknown as JobsDb, calls, filters, inserted };
}
const fresh = fakeJobs(null);
const c0 = await claimJob(fresh.db, ek, h1);
ok(c0.action === "run" && c0.ledger && fresh.inserted[0]?.request_hash === h1 && fresh.inserted[0]?.status === "running", "a new key is claimed with the request it is for");
const failedAt = "2026-12-18T11:00:00.000Z";
const win = fakeJobs({ status: "failed", result: null, updated_at: failedAt, request_hash: h1 });
const c1 = await claimJob(win.db, ek, h1);
// (Phase 1E.1: the second select counts the user's pictures in flight, from the shared ledger, before taking the key.)
ok(c1.action === "run" && c1.ledger && win.calls.join() === "select,select,update" && win.filters.includes(`updated_at=${failedAt}`) && win.filters.some((f) => f.startsWith("status in")), "a failed job is taken over only if nobody changed it since it was read", `${win.calls.join()} · ${win.filters.join(" ")}`);
const lose = fakeJobs({ status: "failed", result: null, updated_at: failedAt, request_hash: h1 }, { taken: false });
ok((await claimJob(lose.db, ek, h1)).action === "busy", "two retries racing for a failed job: the second one waits, it doesn't draw (or charge) again");
const stale = fakeJobs({ status: "running", result: null, updated_at: new Date(Date.now() - STALE_RUNNING_MS - 5000).toISOString(), request_hash: h1 });
// (Phase 1E.1: a job that never reported back may have been drawn — and billed — by the provider: only the user may ask again.)
ok((await claimJob(stale.db, ek, h1)).action === "authorize", "a job that died mid-way (stale) is not drawn again by itself");
ok((await claimJob(fakeJobs({ status: "running", result: null, updated_at: new Date(Date.now() - STALE_RUNNING_MS - 5000).toISOString(), request_hash: h1 }).db, ek, h1, { retryAuthorized: true })).action === "run", "a job that died mid-way (stale) can be drawn again with the user's authorization");
const conflict = fakeJobs({ status: "done", result: done, updated_at: failedAt, request_hash: h1 });
const c4 = await claimJob(conflict.db, ek, "different");
ok(c4.action === "conflict" && conflict.calls.join() === "select", "a reused key for a different request claims nothing and charges nothing");

// ---- private pictures inside books
const signed = `https://x.supabase.co/storage/v1/object/sign/book-private/${USER}/${H}.png?token=abc&t=1`;
const token = `${PRIVATE_TOKEN}book-private/${USER}/${H}.png`;
ok(stableSrc(signed) === token && tokenId(token) === `book-private/${USER}/${H}.png`, "a signed private link is saved as a stable token, not a link that expires");
ok(stableSrc("https://x.supabase.co/storage/v1/object/public/book-images/a.png") === "https://x.supabase.co/storage/v1/object/public/book-images/a.png" && stableSrc("data:image/png;base64,AAAA") === "data:image/png;base64,AAAA", "public links and inline pictures are unchanged");
ok(stableSrc(`https://x/storage/v1/object/sign/book-private/../${OTHER}/${H}.png?t`) === `https://x/storage/v1/object/sign/book-private/../${OTHER}/${H}.png?t` && tokenId("pw-private:book-images/x.png") === null && tokenId(42) === null, "only well-formed private ids become tokens");
const book = { pages: [{ elements: [{ type: "image", src: signed }, { type: "text", text: "hi" }] }, { background: signed }], cover: { src: "https://public/x.png" } };
const saved = toStable(book);
ok(JSON.stringify(saved).includes(token) && !JSON.stringify(saved).includes("token=abc") && book.pages[0].elements![0].src === signed, "saving a book replaces every signed private link (without changing the open book)");
ok(privateIds(saved).join() === `book-private/${USER}/${H}.png`, "the book's private pictures are listed once each");
const fresh2 = `https://x.supabase.co/storage/v1/object/sign/book-private/${USER}/${H}.png?token=new`;
const opened = withLinks(saved, { [`book-private/${USER}/${H}.png`]: fresh2 });
ok(JSON.stringify(opened).includes(fresh2) && !JSON.stringify(opened).includes(PRIVATE_TOKEN), "the owner opens the book with fresh signed links");
const shared = withLinks(saved, {});
ok(JSON.stringify(shared).includes(token) && !JSON.stringify(shared).includes("/object/public/book-private"), "anyone else sees nothing — the picture is never made public");
ok(JSON.stringify(toStable({ a: 1, b: [true, null, "x"] })) === JSON.stringify({ a: 1, b: [true, null, "x"] }), "a book without private pictures is saved unchanged");

// ---- storage: MIME from the bytes, private links re-signed on replay
function png(w: number, h: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write("IHDR", 12, "latin1"); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}
const uploads: { path: string; type: string }[] = [];
let signs = 0;
const storage: StorageLike = {
  storage: {
    from: (bucket: string) => ({
      upload: async (path: string, _b: Blob | Buffer, o: { contentType: string }) => { uploads.push({ path, type: o.contentType }); return { data: {}, error: null }; },
      download: async () => ({ data: null, error: { message: "Object not found" } }),
      getPublicUrl: (path: string) => ({ data: { publicUrl: `https://x/public/${bucket}/${path}` } }),
      createSignedUrl: async (path: string) => { signs++; return { data: { signedUrl: `https://x/sign/${bucket}/${path}?token=${signs}` }, error: null }; },
    }),
  },
};
const mislabeled = `data:image/jpeg;base64,${png(1200, 900).toString("base64")}`;
const st = await storePicture(storage, USER, mislabeled);
ok(st !== null && st.id.endsWith(".png") && uploads[0].type === "image/png", "a picture is stored as what its bytes are, whatever its label said", JSON.stringify(uploads[0]));
ok((await storePicture(storage, USER, "data:image/png;base64,AAAA")) === null, "bytes that aren't a picture aren't stored");
const privResult = { asset: { id: `book-private/${USER}/${H}.png`, url: "https://x/sign/old?token=expired", private: true }, meta };
const a1 = await pictureAnswer(storage, USER, privResult as never, true);
ok(a1.replayed && a1.src.includes("token=") && !a1.src.includes("expired") && a1.asset.url === a1.src, "replaying a private picture hands back a fresh signed link, not the expired one");
const a2 = await pictureAnswer(storage, OTHER, privResult as never, true);
ok(a2.src.includes("expired"), "a link is never signed for someone else's private folder");
const a3 = await pictureAnswer(storage, USER, done as never, false);
ok(a3.src === done.asset.url && !a3.replayed && a3.width === 2048, "a public picture is answered as stored, with its measured size");

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
