// Phase 1E — the quality review against the STAGING stack: sql/21
// (image_quality_reviews, image_review_decisions, their triggers and RLS)
// through PostgREST, and /api/quality-review through real @supabase/ssr
// sessions, GoTrue and Storage (public and private buckets).
// No AI anywhere in this flow: the mock provider's call counters must not
// move. Synthetic pictures only; everything created here is removed at the end.
//
//   source ~/pagewright-staging-native/bin/sb-env.sh && \
//   node node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.json tests/staging/integration-quality.test.mts
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { API, ANON, call as rawCall, check, finish, sql, users } from "./lib.mjs";

const APP = process.env.PW_STAGING_APP ?? "http://127.0.0.1:3001";
const MOCK = process.env.PW_MOCK_ORIGIN ?? "http://127.0.0.1:4599";
if (![APP, MOCK, API].every((u) => /^http:\/\/127\.0\.0\.1:\d+$/.test(u))) {
  console.error("STAGING GUARD: app, mock and API must be loopback");
  process.exit(2);
}
const watchdog = setTimeout(() => { console.log("FAIL watchdog: integration-quality exceeded 300 s"); process.exit(1); }, 300_000);
watchdog.unref();

type U = { id: string; email: string; password: string };
const call = async <T = Record<string, unknown>,>(url: string, init: RequestInit = {}, ms?: number) => (await rawCall(url, init, ms)) as unknown as { status: number; body: T };
const USERS = users() as Record<string, U>;
const RUN = `qc${Date.now().toString(36)}`;

async function cookieFor(name: string) {
  const jar = new Map<string, string>();
  const c = createServerClient(API, ANON, { cookies: { getAll: () => [...jar].map(([n, v]) => ({ name: n, value: v })), setAll: (list) => list.forEach(({ name: n, value }) => (value ? jar.set(n, value) : jar.delete(n))) } });
  const { error } = await c.auth.signInWithPassword({ email: USERS[name].email, password: USERS[name].password });
  if (error) throw new Error(`${name}: ${error.message}`);
  return [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
}
async function sbClient(name: string): Promise<SupabaseClient> {
  const c = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  await c.auth.signInWithPassword({ email: USERS[name].email, password: USERS[name].password });
  return c;
}

/** A synthetic 1344×768 RGB PNG: a calm sky over a busy pattern, varied by `seed`. */
function png(seed: number, w = 1344, h = 768): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * (1 + w * 3) + 1 + x * 3;
    if (y < 260) { raw[o] = 190; raw[o + 1] = 215; raw[o + 2] = 240; } else { raw[o] = (x * 7 + seed) & 255; raw[o + 1] = (y * 5) & 255; raw[o + 2] = ((x + y) * 3) & 255; }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const uploaded: { client: SupabaseClient; bucket: string; path: string }[] = [];
async function upload(client: SupabaseClient, user: U, seed: number, bucket: string): Promise<string> {
  const bytes = png(seed);
  const path = `${user.id}/${createHash("sha256").update(bytes).digest("hex")}.png`;
  const { error } = await client.storage.from(bucket).upload(path, bytes, { contentType: "image/png" });
  if (error) throw new Error(`upload: ${error.message}`);
  uploaded.push({ client, bucket, path });
  return `${bucket}/${path}`;
}
const mockCalls = async () => (await call<{ generateImage: number; generateText: number }>(`${MOCK}/__mock/calls`)).body;

const alice = USERS.alice;
const aliceCookie = await cookieFor("alice"), bobCookie = await cookieFor("bob");
const aliceDb = await sbClient("alice"), bobDb = await sbClient("bob");
const before = await mockCalls();
const seed = Date.now() % 251;
const privateAsset = await upload(aliceDb, alice, seed, "book-private");
const publicAsset = await upload(aliceDb, alice, seed + 1, "book-images");
const review = (assetId: string, cookie: string | null, extra: Record<string, unknown> = {}) =>
  call<{ error?: string; persisted?: boolean; review?: { id: string; state: string; findings: { code: string; result: string; evidence?: Record<string, unknown> }[] } }>(`${APP}/api/quality-review`, { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify({ assetId, subject: `page:${RUN.slice(-6)}`, category: "picture-book", stage: "final", layout: { trimId: "8.5x8.5", layout: "full", textPlace: "top" }, expectedRatio: "16:9", meta: { requestedSize: "4K" }, ...extra }) }, 60_000);

// ---- 1. the route: owner only, measured, kept
const r1 = await review(privateAsset, aliceCookie);
check(r1.status === 200 && r1.body.persisted === true && Boolean(r1.body.review?.id), "a private picture is reviewed through the real route and kept (sql/21 on staging)", JSON.stringify(r1.body).slice(0, 200));
const f = (code: string) => r1.body.review?.findings.find((x) => x.code === code);
check(f("tech.size_tier")?.result === "failed" && f("tech.resolution")?.evidence?.ppi === 87, "4K asked, 1344 px delivered: never labelled 4K; 87 ppi on the 8.5″ page");
const rp = await review(publicAsset, aliceCookie, { subject: `page:${RUN.slice(-5)}p` });
check(rp.status === 200 && rp.body.persisted === true, "a public-bucket picture is read through its public link and reviewed", JSON.stringify(rp.body).slice(0, 200));
check((await review(privateAsset, bobCookie)).status === 403, "someone else's picture: 403");
check((await review(privateAsset, null)).status === 401, "signed out: 401");
const bogus = `book-private/${alice.id}/${"0".repeat(64)}.png`;
check((await review(bogus, aliceCookie)).status === 404, "a picture that isn't stored: 404");

// ---- 2. decisions through PostgREST, checked by the database
const id = r1.body.review!.id;
const { error: directState } = await aliceDb.from("image_quality_reviews").update({ state: "approved" }).eq("id", id);
check(Boolean(directState), "the state can't be written directly through the API", directState?.message);
const { error: noReason } = await aliceDb.from("image_review_decisions").insert({ review_id: id, decision: "approve" });
check(Boolean(noReason) && /reason/.test(noReason!.message), "approving with open findings and no reason is refused", noReason?.message);
const { error: bobDecides } = await bobDb.from("image_review_decisions").insert({ review_id: id, decision: "approve", reason: "looks fine to me" });
check(Boolean(bobDecides), "someone else can't decide on your review");
const { data: bobSees } = await bobDb.from("image_quality_reviews").select("id").eq("id", id);
check(Array.isArray(bobSees) && bobSees.length === 0, "…or see it");
const { data: ov, error: ovErr } = await aliceDb.from("image_review_decisions").insert({ review_id: id, decision: "override", finding_code: "tech.crop", reason: "the sides are only sky" }).select("id, resulting_state").single();
check(!ovErr && ov?.resulting_state === "needs_review", "an override with a reason is recorded", ovErr?.message);
const { data: ap, error: apErr } = await aliceDb.from("image_review_decisions").insert({ review_id: id, decision: "approve", reason: "draft resolution accepted for the proof" }).select("resulting_state").single();
check(!apErr && ap?.resulting_state === "approved", "approve with a reason works", apErr?.message);
const { error: upd } = await aliceDb.from("image_review_decisions").update({ decision: "reject" }).eq("id", ov!.id);
const { data: stillThere } = await aliceDb.from("image_review_decisions").select("decision").eq("id", ov!.id).single();
check(stillThere?.decision === "override", "decisions can't be rewritten (append-only)", upd?.message);
const again = await review(privateAsset, aliceCookie);
check(again.body.review?.state === "approved" && again.body.review?.id === id, "a fresh inspection keeps the approval and the same review");
check(sql(`select count(*) from public.image_review_decisions where review_id = '${id}'`) === "2", "the database holds exactly the two accepted decisions");

// ---- 3. no AI anywhere
const after = await mockCalls();
check(after.generateImage === before.generateImage && after.generateText === before.generateText, "the review made no AI call (mock counters unchanged)", JSON.stringify({ before, after }));

// ---- clean up
await aliceDb.from("image_quality_reviews").delete().in("id", [id, rp.body.review!.id]);
for (const u of uploaded) await u.client.storage.from(u.bucket).remove([u.path]);
check(sql(`select count(*) from public.image_quality_reviews where id in ('${id}', '${rp.body.review!.id}')`) === "0", "test reviews removed (their decisions with them)");
finish("integration-quality");
