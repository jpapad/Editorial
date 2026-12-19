// Route-level integration tests against the STAGING Next.js server
// (http://127.0.0.1:3001, started with ~/pagewright-staging-native/bin/staging-env.sh).
//
// REAL: Next.js routes, @supabase/ssr cookie sessions, GoTrue, PostgREST + RLS,
//       Storage (public + private buckets), the credit ledger, the job ledger.
// MOCKED: the AI provider only (Google Vertex via tests/staging/mock-providers.mjs,
//       reached through the egress guard). Mock calls are counted per test.
//       Provider-side charging is NOT validated by these tests.
//
//   source ~/pagewright-staging-native/bin/sb-env.sh && node tests/staging/integration-routes.test.mjs
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { API, ANON, check, finish, call, sql, users } from "./lib.mjs";

const APP = process.env.PW_STAGING_APP ?? "http://127.0.0.1:3001";
const MOCK = process.env.PW_MOCK_ORIGIN ?? "http://127.0.0.1:4599";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(APP) || !/^http:\/\/127\.0\.0\.1:\d+$/.test(MOCK)) {
  console.error("STAGING GUARD: app and mock must be loopback");
  process.exit(2);
}
const watchdog = setTimeout(() => { console.log("FAIL watchdog: integration-routes exceeded 420 s"); process.exit(1); }, 420_000);
watchdog.unref();

const U = users();
const RUN = `stg${Date.now().toString(36)}`;

/** Signs in through @supabase/ssr exactly as the app's server client expects, returning the Cookie header. */
async function cookieFor(name) {
  const jar = new Map();
  const c = createServerClient(API, ANON, { cookies: { getAll: () => [...jar].map(([n, v]) => ({ name: n, value: v })), setAll: (list) => list.forEach(({ name: n, value }) => (value ? jar.set(n, value) : jar.delete(n))) } });
  const { error } = await c.auth.signInWithPassword({ email: U[name].email, password: U[name].password });
  if (error) throw new Error(`${name}: ${error.message}`);
  return [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
}
async function sbClient(name) {
  const c = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  await c.auth.signInWithPassword({ email: U[name].email, password: U[name].password });
  return c;
}
const post = (path, body, cookie, init = {}) => call(`${APP}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body), ...init }, 60_000);
const mock = {
  calls: async () => (await call(`${MOCK}/__mock/calls`)).body,
  mode: (mode, slowMs) => call(`${MOCK}/__mock/mode`, { method: "POST", body: JSON.stringify({ mode, slowMs }) }),
  reset: () => call(`${MOCK}/__mock/reset`, { method: "POST" }),
};
const charged = (id) => Number(sql(`select count(*) from public.usage_events where user_id='${id}' and not refunded`));
const refunded = (id) => Number(sql(`select count(*) from public.usage_events where user_id='${id}' and refunded`));
const job = (id, key) => sql(`select status from public.ai_image_jobs where user_id='${id}' and job_key='${key}'`);
const images = async () => (await mock.calls()).generateImage;
// References must be content-addressed like storePicture() names them: <uid>/<sha256>.<ext> (serverAssets.ownAssetPath).
const contentName = (uid, bytes) => `${uid}/${createHash("sha256").update(bytes).digest("hex")}.png`;
/** A distinct synthetic variant of a PNG (an extra ancillary chunk after IHDR) so its hash differs. */
function variant(png, tag) {
  const data = Buffer.from(`pw-staging ${tag}`);
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from("tEXt"), data]);
  let c, crc = 0xffffffff;
  for (const b of body) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  const crcBuf = Buffer.alloc(4); crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([png.subarray(0, 33), len, body, crcBuf, png.subarray(33)]);
}

const aliceCookie = await cookieFor("alice");
const bobCookie = await cookieFor("bob");
const carolCookie = await cookieFor("carol");
const daveCookie = await cookieFor("dave");
await mock.reset();
const sheetBody = (key, look = "a girl with red rain boots and a yellow coat") => ({ kind: "sheet", jobKey: key, member: { name: "Mia", look }, ratio: "3:2" });

console.log("── /api/picture-book-art: authentication");
{
  const r = await post("/api/picture-book-art", sheetBody(`${RUN}:sheet:anon:0`), null);
  check(r.status === 401, "no session → 401", `HTTP ${r.status}`);
  const t = await post("/api/picture-book-art", sheetBody(`${RUN}:sheet:anon:1`), aliceCookie.replace(/=base64-[A-Za-z0-9_-]{20}/, "=base64-AAAAAAAAAAAAAAAAAAAA"));
  check(t.status === 401, "a tampered session cookie → 401", `HTTP ${t.status}`);
  check((await images()) === 0, "no provider call for refused requests");
}

console.log("── sheet: charge, store, ledger");
const K1 = `${RUN}:sheet:mia:0`;
let sheetAsset;
{
  const c0 = charged(U.alice.id), i0 = await images();
  const r = await post("/api/picture-book-art", sheetBody(K1), aliceCookie);
  sheetAsset = r.body?.asset?.id;
  check(r.status === 200 && sheetAsset?.startsWith(`book-images/${U.alice.id}/`), "alice draws a character sheet → stored in HER folder of the public bucket", `HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
  check(r.body?.meta?.provider === "google" && r.body?.meta?.width === 1248 && r.body?.meta?.height === 832, "metadata reports the real provider and the measured size (3:2 → 1248×832)", JSON.stringify(r.body?.meta ?? {}).slice(0, 140));
  check(!JSON.stringify(r.body).includes("data:image"), "the answer is a reference, not an inline base64 picture");
  check((await images()) === i0 + 1, "exactly 1 provider (mock) call");
  check(charged(U.alice.id) === c0 + 1, "exactly 1 AI credit charged");
  check(job(U.alice.id, K1) === "done", "the job ledger says done");
  const stored = sql(`select count(*) from storage.objects where bucket_id='book-images' and name='${sheetAsset.split("/").slice(1).join("/")}'`);
  check(stored === "1", "the picture exists in Storage");
  const spend = sql(`select count(*) from public.ai_spend`);
  check(Number(spend) >= 1, "the Google cost counter recorded the (mock) spend", `ai_spend rows=${spend}`);
}

console.log("── idempotency");
{
  const c0 = charged(U.alice.id), i0 = await images();
  const r = await post("/api/picture-book-art", sheetBody(K1), aliceCookie);
  check(r.status === 200 && r.body?.asset?.id === sheetAsset && r.body?.replayed === true, "same key + same payload → the stored picture is handed back (replay)", `HTTP ${r.status} replayed=${r.body?.replayed}`);
  check((await images()) === i0 && charged(U.alice.id) === c0, "replay: no provider call, no new charge");
  const d = await post("/api/picture-book-art", sheetBody(K1, "a boy with a green scarf"), aliceCookie);
  check(d.status === 412 && d.body?.conflict === true, "same key + DIFFERENT payload → 412 conflict", `HTTP ${d.status}`);
  check((await images()) === i0 && charged(U.alice.id) === c0, "conflict: no provider call, no charge");
  const b = await post("/api/picture-book-art", sheetBody(K1), bobCookie);
  check(b.status === 200 && b.body?.asset?.id?.startsWith(`book-images/${U.bob.id}/`) && b.body?.replayed !== true, "bob using alice's key gets his OWN fresh picture (keys are per user; alice's result is not leaked)", b.body?.asset?.id?.split("/").slice(0, 2).join("/"));
}

console.log("── busy (a running job)");
{
  const K2 = `${RUN}:sheet:busy:0`;
  const alice = await sbClient("alice");
  await alice.from("ai_image_jobs").insert({ job_key: K2, status: "running", request_hash: null });
  const c0 = charged(U.alice.id), i0 = await images();
  const r = await post("/api/picture-book-art", sheetBody(K2), aliceCookie);
  check(r.status === 409 && r.body?.busy === true, "a key that is still running → 409 busy", `HTTP ${r.status}`);
  check((await images()) === i0 && charged(U.alice.id) === c0, "busy: no provider call, no charge");
}

console.log("── provider failure → refund, then recovery on the same key");
{
  const K3 = `${RUN}:sheet:fail:0`;
  const c0 = charged(U.alice.id), r0 = refunded(U.alice.id);
  await mock.mode("fail500");
  const r = await post("/api/picture-book-art", sheetBody(K3), aliceCookie);
  await mock.mode("ok");
  check(r.status === 502 && r.body?.refunded === 1, "a provider failure → 502 with refunded: 1", `HTTP ${r.status}`);
  check(charged(U.alice.id) === c0 && refunded(U.alice.id) === r0 + 1, "the credit was reserved and refunded (net 0)");
  check(job(U.alice.id, K3) === "failed", "the ledger marks the job failed");
  const i0 = await images();
  // Phase 1E.1: a provider 5xx after the request was sent has an unknown outcome (it may have been drawn and billed),
  // so a plain retry is refused with 428 until the user explicitly asks to draw again.
  const plain = await post("/api/picture-book-art", sheetBody(K3), aliceCookie);
  check(plain.status === 428 && plain.body?.authorize === true && (await images()) === i0 && charged(U.alice.id) === c0, "unknown outcome: a plain retry → 428 authorize, no provider call, no charge", `HTTP ${plain.status}`);
  const again = await post("/api/picture-book-art", { ...sheetBody(K3), retry: "authorized" }, aliceCookie);
  check(again.status === 200 && (await images()) === i0 + 1 && charged(U.alice.id) === c0 + 1, "failed page recovery: the explicitly authorized retry draws once and charges once", `HTTP ${again.status}`);
  check(job(U.alice.id, K3) === "done", "the ledger now says done");
}

console.log("── interrupted request (client disconnects mid-draw)");
{
  const K4 = `${RUN}:sheet:cut:0`;
  const c0 = charged(U.alice.id), i0 = await images();
  await mock.mode("slow", 3000);
  const ac = new AbortController();
  const p = fetch(`${APP}/api/picture-book-art`, { method: "POST", headers: { "content-type": "application/json", cookie: aliceCookie }, body: JSON.stringify(sheetBody(K4)), signal: ac.signal }).catch((e) => e);
  await new Promise((r) => setTimeout(r, 800));
  ac.abort();
  await p;
  await new Promise((r) => setTimeout(r, 4500));
  await mock.mode("ok");
  const status = job(U.alice.id, K4);
  const r = await post("/api/picture-book-art", sheetBody(K4), aliceCookie);
  check(status === "done" && r.status === 200 && r.body?.replayed === true, "the server finished the draw after the disconnect; the retry is a replay", `ledger=${status} HTTP ${r.status} replayed=${r.body?.replayed}`);
  check((await images()) === i0 + 1 && charged(U.alice.id) === c0 + 1, "interrupted + retried: 1 provider call, 1 charge in total");
}

console.log("── concurrency (3 simultaneous requests, one key)");
{
  const K5 = `${RUN}:sheet:race:0`;
  const c0 = charged(U.alice.id), i0 = await images();
  await mock.mode("slow", 1500);
  const rs = await Promise.all([0, 1, 2].map(() => post("/api/picture-book-art", sheetBody(K5), aliceCookie)));
  await mock.mode("ok");
  const codes = rs.map((r) => r.status).sort().join(",");
  check(rs.filter((r) => r.status === 200).length === 1 && rs.filter((r) => r.status === 409).length === 2, "exactly one draws, the other two get 409 busy", codes);
  check((await images()) === i0 + 1 && charged(U.alice.id) === c0 + 1, "concurrency: 1 provider call, 1 charge");
}

console.log("── page from a sheet reference; ownership of references");
{
  const page = { scene: "Mia jumps into a puddle", cast: [{ id: "mia", name: "Mia", look: "a girl with red rain boots" }] };
  const c0 = charged(U.alice.id), i0 = await images();
  const r = await post("/api/picture-book-art", { kind: "page", jobKey: `${RUN}:page:1:0`, page, sheets: [{ castId: "mia", asset: sheetAsset }], ratio: "1:1" }, aliceCookie);
  check(r.status === 200 && r.body?.meta?.referenceIds?.includes(sheetAsset) && r.body?.asset?.private === false, "a page drawn from alice's stored sheet (reference by storage id)", `HTTP ${r.status}`);
  check((await images()) === i0 + 1 && charged(U.alice.id) === c0 + 1, "page: 1 provider call, 1 charge");
  const bc0 = charged(U.bob.id), bi0 = await images();
  const b = await post("/api/picture-book-art", { kind: "page", jobKey: `${RUN}:page:1:0`, page, sheets: [{ castId: "mia", asset: sheetAsset }] }, bobCookie);
  check(b.status === 400, "bob cannot use alice's sheet as a reference → 400", `HTTP ${b.status} ${b.body?.error ?? ""}`);
  check((await images()) === bi0 && charged(U.bob.id) === bc0, "no provider call and no charge for bob's refused request");
}

console.log("── private references stay private");
let privateResult;
{
  const alice = await sbClient("alice");
  const pub = await call(`${API}/storage/v1/object/public/${sheetAsset}`);
  const bytes = Buffer.from(typeof pub.body === "string" ? pub.body : "", "latin1");
  const raw = await fetch(`${API}/storage/v1/object/public/${sheetAsset}`).then((x) => x.arrayBuffer());
  const refBytes = variant(Buffer.from(raw), `${RUN}-private-ref`);
  const refPath = contentName(U.alice.id, refBytes);
  const up = await alice.storage.from("book-private").upload(refPath, refBytes, { contentType: "image/png" });
  check(!up.error && bytes.length > 0, "a private reference picture is in alice's private folder", up.error?.message);
  const r = await post("/api/picture-book-art", { kind: "page", jobKey: `${RUN}:page:2:0`, page: { scene: "Mia waves", cast: [{ id: "mia", name: "Mia", look: "a girl" }] }, sheets: [{ castId: "mia", asset: `book-private/${refPath}` }] }, aliceCookie);
  privateResult = r.body?.asset;
  check(r.status === 200 && privateResult?.private === true && privateResult?.id?.startsWith(`book-private/${U.alice.id}/`), "a picture drawn from a private reference is stored PRIVATE", `HTTP ${r.status} ${r.body?.error ?? privateResult?.id?.split("/")[0]}`);
  if (!privateResult) { clearTimeout(watchdog); finish("integration-routes (stopped early)"); }
  check(/\/object\/sign\//.test(privateResult?.url ?? "") && !/\/object\/public\//.test(privateResult?.url ?? ""), "its link is a signed URL, never a public one");
  const viaSigned = await call(privateResult.url);
  check(viaSigned.status === 200, "the signed link opens", `HTTP ${viaSigned.status}`);
  const publicTry = await call(`${API}/storage/v1/object/public/${privateResult.id}`);
  check(publicTry.status >= 400, "the public URL of the private result fails (no public fallback)", `HTTP ${publicTry.status}`);
  const bob = await sbClient("bob");
  const bobDl = await bob.storage.from("book-private").download(privateResult.id.split("/").slice(1).join("/"));
  check(Boolean(bobDl.error), "bob cannot download alice's private result");
}

console.log("── child-photo feature stays off");
{
  const c0 = charged(U.alice.id), i0 = await images();
  const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const r = await post("/api/picture-book-art", { kind: "sheet", jobKey: `${RUN}:sheet:photo:0`, member: { name: "Kid" }, photo: tinyPng, consent: true }, aliceCookie);
  check(r.status === 403, "a sheet from a child's photo is refused (feature off) → 403", `HTTP ${r.status}`);
  check((await images()) === i0 && (await mock.calls()).generateText === 0 && charged(U.alice.id) === c0, "no photo check, no provider call, no charge");
  const stored = sql(`select count(*) from storage.objects where name like '%${RUN}-photo%'`);
  check(stored === "0", "nothing stored from the photo");
}

console.log("── monthly limit");
{
  sql(`insert into public.user_quotas (user_id, ai_monthly_limit) values ('${U.dave.id}', 0) on conflict (user_id) do update set ai_monthly_limit = 0`);
  const i0 = await images();
  const r = await post("/api/picture-book-art", sheetBody(`${RUN}:sheet:dave:0`), daveCookie);
  check(r.status === 429 && /Monthly AI limit/.test(r.body?.error ?? ""), "a user at the monthly limit → 429", `HTTP ${r.status}`);
  check((await images()) === i0 && job(U.dave.id, `${RUN}:sheet:dave:0`) === "failed", "no provider call; the job is closed as failed");
}

console.log("── /api/edit-picture (Edit with Words), real route");
{
  const carol = await sbClient("carol");
  // carol's own picture to change: a copy of a synthetic picture in her public folder
  const raw = variant(Buffer.from(await fetch(`${API}/storage/v1/object/public/${sheetAsset}`).then((x) => x.arrayBuffer())), `${RUN}-edit-src`);
  const path = contentName(U.carol.id, raw);
  await carol.storage.from("book-images").upload(path, raw, { contentType: "image/png" });
  const src = `book-images/${path}`;
  const KE = `${RUN}:edit:p1:0`;
  const n = await post("/api/edit-picture", { jobKey: KE, instruction: "add a hat", imageAsset: src }, null);
  check(n.status === 401, "ledgered edit without a session → 401", `HTTP ${n.status}`);
  const c0 = charged(U.carol.id), i0 = await images();
  const r = await post("/api/edit-picture", { jobKey: KE, instruction: "add a hat", imageAsset: src, ratio: "1:1" }, carolCookie);
  check(r.status === 200 && r.body?.asset?.id?.startsWith(`book-images/${U.carol.id}/`) && r.body?.meta?.referenceIds?.[0] === src, "carol changes her picture in words → stored, with the source as reference", `HTTP ${r.status} ${r.body?.error ?? ""}`);
  check((await images()) === i0 + 1 && charged(U.carol.id) === c0 + 1 && job(U.carol.id, KE) === "done", "edit: 1 provider call, 1 charge, ledger done");
  const again = await post("/api/edit-picture", { jobKey: KE, instruction: "add a hat", imageAsset: src, ratio: "1:1" }, carolCookie);
  check(again.status === 200 && again.body?.replayed === true && (await images()) === i0 + 1 && charged(U.carol.id) === c0 + 1, "edit replay: same picture, no call, no charge");
  const diff = await post("/api/edit-picture", { jobKey: KE, instruction: "remove the trees", imageAsset: src, ratio: "1:1" }, carolCookie);
  check(diff.status === 412, "edit: same key, different change → 412", `HTTP ${diff.status}`);
  const steal = await post("/api/edit-picture", { jobKey: `${RUN}:edit:p9:0`, instruction: "add a hat", imageAsset: sheetAsset }, carolCookie);
  check(steal.status === 400 && (await images()) === i0 + 1, "carol cannot edit alice's picture by its storage id → 400, no call", `HTTP ${steal.status}`);
  await mock.mode("fail500");
  const f = await post("/api/edit-picture", { jobKey: `${RUN}:edit:p2:0`, instruction: "add a hat", imageAsset: src, ratio: "1:1" }, carolCookie);
  await mock.mode("ok");
  check(f.status === 502 && f.body?.refunded === 1 && charged(U.carol.id) === c0 + 1, "edit provider failure → 502, refunded, net charge unchanged", `HTTP ${f.status}`);
  const inline = `data:image/png;base64,${raw.toString("base64")}`;
  const plain = await post("/api/edit-picture", { instruction: "make the coat blue", image: inline, style: "color" }, carolCookie);
  check(plain.status === 200 && String(plain.body?.src ?? "").startsWith("data:image/") && charged(U.carol.id) === c0 + 2, "the editor's plain (inline) edit path still works and charges once", `HTTP ${plain.status}`);
}

console.log("── style snapshots are frozen (a book keeps the version it was made with)");
{
  const alice = await sbClient("alice");
  const base = { id: "custom-frozen1", name: "Staging Frozen Ink", description: "", output: "color", basedOn: null, negative: [], palette: { colors: [], prompt: "" }, lighting: "", texture: "", composition: [], quality: "draft" };
  const v1 = { ...base, version: 1, masterPrompt: "STAGING-INK-V1 bold ink outlines with flat colors", updatedAt: new Date().toISOString() };
  await alice.from("user_styles").upsert({ id: v1.id, name: v1.name, version: 1, style: v1, updated_at: v1.updatedAt }, { onConflict: "user_id,id" });
  // The book froze version 1 as its snapshot (what the studio stores with the book).
  const snapshot = { schema: 1, id: v1.id, version: 1, source: "custom", name: v1.name, output: "color", masterPrompt: v1.masterPrompt, negative: [], palette: "", paletteId: "", lighting: "", texture: "", rendering: "", composition: [], quality: "draft" };
  // Later the user edits the style: version 2 in the account.
  const v2 = { ...base, version: 2, masterPrompt: "STAGING-INK-V2 soft pastel watercolor", updatedAt: new Date().toISOString() };
  await alice.from("user_styles").upsert({ id: v2.id, name: v2.name, version: 2, style: v2, updated_at: v2.updatedAt }, { onConflict: "user_id,id" });
  check(sql(`select version from public.user_styles where user_id='${U.alice.id}' and id='custom-frozen1'`) === "2", "the account now holds version 2 of the style");
  const r = await post("/api/picture-book-art", { kind: "sheet", jobKey: `${RUN}:sheet:frozen:0`, member: { name: "Mia", look: "a girl" }, style: "custom-frozen1", styleSpec: snapshot }, aliceCookie);
  const last = (await call(`${MOCK}/__mock/last`)).body?.text ?? "";
  check(r.status === 200 && last.includes("STAGING-INK-V1") && !last.includes("STAGING-INK-V2"), "the book's picture is drawn with its frozen version 1, not the edited version 2", `HTTP ${r.status} v1=${last.includes("STAGING-INK-V1")} v2=${last.includes("STAGING-INK-V2")}`);
  const line = await post("/api/picture-book-art", { kind: "sheet", jobKey: `${RUN}:sheet:frozen:1`, member: { name: "Mia", look: "a girl" }, styleSpec: { ...snapshot, output: "lineart" } }, aliceCookie);
  check(line.status === 400, "a line-art (coloring) snapshot is refused for a color picture book → 400", `HTTP ${line.status}`);
}

console.log("── nothing unexpected left the app");
{
  const calls = await mock.calls();
  check(calls.unexpected === 0, "the mock saw no unexpected provider call", JSON.stringify(calls.unexpectedHosts));
  console.log(`mock totals: token=${calls.token} image=${calls.generateImage} text=${calls.generateText} failedOnPurpose=${calls.failedOnPurpose}`);
}

clearTimeout(watchdog);
finish("integration-routes");
