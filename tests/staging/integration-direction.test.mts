// Phase 1D — the Art Director engine against the STAGING stack:
// sql/20 (art_direction_versions, approve_art_direction) through PostgREST
// and RLS, /api/picture-book-art with an approved storyboard, the Edit with
// Words identity guard (/api/edit-picture) and the opt-in AI suggestion
// (/api/art-direction), through real @supabase/ssr sessions, GoTrue,
// Storage and the credit and job ledgers.
// MOCKED: the AI provider only (tests/staging/mock-providers.mjs) — so this
// proves what each request CONTAINS and what is refused or charged, never
// how a model would draw or direct a scene.
//
//   source ~/pagewright-staging-native/bin/sb-env.sh && \
//   node node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.json tests/staging/integration-direction.test.mts
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { API, ANON, call as rawCall, check, finish, sql, users } from "./lib.mjs";
import { bibleFingerprint, cleanBibleContent, freezeBible, type BibleContent, type BibleSnapshot } from "../../src/lib/visualBible";
import { cleanStoryboard, compositionGeometry, DIRECTION_PROMPT_VERSION, proposeStoryboard, storyboardFingerprint, type DirectedPage, type Storyboard } from "../../src/lib/artDirection";

const APP = process.env.PW_STAGING_APP ?? "http://127.0.0.1:3001";
const MOCK = process.env.PW_MOCK_ORIGIN ?? "http://127.0.0.1:4599";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(APP) || !/^http:\/\/127\.0\.0\.1:\d+$/.test(MOCK) || !/^http:\/\/127\.0\.0\.1:\d+$/.test(API)) {
  console.error("STAGING GUARD: app, mock and API must be loopback");
  process.exit(2);
}
const watchdog = setTimeout(() => {
  console.log("FAIL watchdog: integration-direction exceeded 420 s");
  process.exit(1);
}, 420_000);
watchdog.unref();

type U = { id: string; email: string; password: string };
interface Answer {
  error?: string;
  replayed?: boolean;
  fallback?: string;
  asset?: { id: string; url: string; private: boolean };
  meta?: { promptVersion?: string; referenceIds?: string[]; bible?: { id: string; version: number }; direction?: { id: string; version: number; fingerprint: string; kind?: string; geometry?: { ratio: string } } };
  scenes?: { page: number; location: string | null; props: string[]; characters: { id: string }[]; status: string }[];
  rejected?: string[];
}
const call = async <T = Answer,>(url: string, init: RequestInit = {}, ms?: number) => (await rawCall(url, init, ms)) as unknown as { status: number; body: T };
const USERS = users() as Record<string, U>;
const RUN = `dir${Date.now().toString(36)}`;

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
const postTo = (route: string, body: unknown, cookie: string | null) => call(`${APP}${route}`, { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }, 60_000);
const post = (body: unknown, cookie: string) => postTo("/api/picture-book-art", body, cookie);
const mock = {
  calls: async () => (await call<{ generateImage: number; generateText: number }>(`${MOCK}/__mock/calls`)).body,
  last: async () => (await call<{ text: string; images: number }>(`${MOCK}/__mock/last`)).body,
  mode: (mode: string, extra: Record<string, unknown> = {}) => call(`${MOCK}/__mock/mode`, { method: "POST", body: JSON.stringify({ mode, ...extra }) }),
};
const images = async () => (await mock.calls()).generateImage;
const texts = async () => (await mock.calls()).generateText;
const charged = (id: string) => Number(sql(`select count(*) from public.usage_events where user_id='${id}' and not refunded`));

/** A real, tiny, distinct PNG (solid color) — a synthetic reference picture. */
function png(tag: string): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = table[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const h = createHash("sha256").update(tag).digest();
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(64, 0);
  ihdr.writeUInt32BE(64, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: 64 }, () => Buffer.from([h[0], h[1], h[2]])))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: 64 }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
}
async function upload(client: SupabaseClient, user: U, tag: string, bucket = "book-images"): Promise<string> {
  const bytes = png(`${RUN}-${tag}`);
  const path = `${user.id}/${createHash("sha256").update(bytes).digest("hex")}.png`;
  const { error } = await client.storage.from(bucket).upload(path, bytes, { contentType: "image/png" });
  if (error) throw new Error(`upload ${tag}: ${error.message}`);
  return `${bucket}/${path}`;
}

const alice = USERS.alice, bob = USERS.bob;
const aliceCookie = await cookieFor("alice");
const bobCookie = await cookieFor("bob");
const aliceDb = await sbClient("alice");
const bobDb = await sbClient("bob");

const sheet = await upload(aliceDb, alice, "pip-sheet");
const pipRef = await upload(aliceDb, alice, "pip-ref");
const cottageRef = await upload(aliceDb, alice, "cottage-ref");
const lanternPrivate = await upload(aliceDb, alice, "lantern-private", "book-private");
const editSource = await upload(aliceDb, alice, "edit-source");

function bible(extra: { lanternRef?: string; clothing?: string } = {}): BibleContent {
  return cleanBibleContent({
    name: "Pip's Woodland",
    identity: { medium: "soft gouache", lighting: "soft, warm", avoid: ["scary shadows"] },
    characters: [
      { id: "pip", name: "Pip", kind: "small red fox", clothing: extra.clothing ?? "a teal scarf with three cream stripes", fixed: ["the notched left ear"], references: [{ asset: pipRef, label: "scarf", approved: true }] },
      { id: "moss", name: "Moss", kind: "round hedgehog", clothing: "a yellow raincoat", references: [] },
    ],
    locations: [
      { id: "cottage", name: "Bramble Cottage", description: "a woodland cottage in the roots of an oak", tags: ["cottage"], references: [{ asset: cottageRef, label: "front", approved: true }] },
      { id: "meadow", name: "Buttercup Meadow", description: "a meadow of buttercups", tags: ["meadow"], references: [] },
    ],
    props: [{ id: "lantern", name: "Glow Lantern", kind: "magical", description: "a small brass lantern", tags: ["lantern"], references: extra.lanternRef ? [{ asset: extra.lanternRef, label: "unlit", approved: true }] : [] }],
  });
}
async function approveBible(client: SupabaseClient, id: string, content: BibleContent): Promise<BibleSnapshot> {
  const { data, error } = await client.rpc("approve_visual_bible", { target: id, content, content_fingerprint: bibleFingerprint(content) });
  if (error) throw new Error(`approve bible: ${error.message}`);
  return freezeBible(id, Number(data), content);
}
const TRIM = "8.5x8.5";
const PAGES: DirectedPage[] = [
  { text: "Pip waved at the door.", scene: "Morning at Bramble Cottage: Pip waves at the round door", cast: ["pip"], shot: "medium", layout: "full", textPlace: "top" },
  { text: "Moss found the lantern.", scene: "In Buttercup Meadow Moss hands Pip the Glow Lantern", cast: ["pip", "moss"], shot: "medium", layout: "full", textPlace: "bottom" },
  { text: "Home again.", scene: "At night inside Bramble Cottage, Pip and Moss sit by the Glow Lantern", cast: ["pip", "moss"], shot: "wide", layout: "full", textPlace: "top" },
];
/** A storyboard for this Bible version, every scene approved unless listed. */
function board(b: BibleContent, snap: BibleSnapshot, drafts: number[] = []): Storyboard {
  const sb = proposeStoryboard(PAGES, b, { category: "picture-book", trim: TRIM, bible: { id: snap.bibleId, version: snap.version, fingerprint: snap.fingerprint } });
  return cleanStoryboard({ ...sb, scenes: sb.scenes.map((s) => ({ ...s, status: drafts.includes(s.page) ? "draft" : "approved" })) });
}
async function approveBoard(client: SupabaseClient, session: string, sb: Storyboard, fingerprint = storyboardFingerprint(sb)) {
  return client.rpc("approve_art_direction", { target: session, content: sb, content_fingerprint: fingerprint });
}
/** What the studio sends for page n (1-based) of the approved storyboard. */
function pageBody(sb: Storyboard, n: number, key: string, snap: BibleSnapshot, version: number, session: string, change: Partial<DirectedPage> & { ratio?: string } = {}) {
  const p = { ...PAGES[n - 1], ...change };
  const s = sb.scenes[n - 1];
  return {
    kind: "page",
    jobKey: key,
    page: { scene: p.scene, shot: p.shot, layout: p.layout, textPlace: p.textPlace, pageNumber: n, cast: p.cast.map((id) => ({ id, name: id === "pip" ? "Pip" : "Moss", look: `old cast look of ${id}` })), location: s.location ?? undefined, props: s.props },
    sheets: [{ castId: "pip", asset: sheet }],
    ratio: change.ratio ?? compositionGeometry(sb.trim, s.frame.layout, s.frame.textPlace, s.composition).ratio,
    bible: snap,
    direction: { sessionId: session, version },
  };
}

// ---------------------------------------------------------------- setup
const { data: created, error: createError } = await aliceDb.from("visual_bibles").insert({ name: `${RUN} Bible`, draft: bible() }).select("id").single();
if (createError) throw new Error(createError.message);
const BID = (created as { id: string }).id;
const b1 = bible();
const v1 = await approveBible(aliceDb, BID, b1);
const newSession = async (client: SupabaseClient, title: string) => {
  const { data, error } = await client.from("picture_book_sessions").insert({ title: `${RUN} ${title}`, state: { v: 1, step: "story" } }).select("id").single();
  if (error) throw new Error(`session: ${error.message}`);
  return (data as { id: string }).id;
};
const SID = await newSession(aliceDb, "book");
const sb1 = board(b1, v1);

console.log("── sql/20 through PostgREST: ownership, numbering, immutability");
{
  const r = await approveBoard(aliceDb, SID, sb1);
  check(!r.error && Number(r.data) === 1, "alice approves her book's storyboard → version 1", r.error?.message);
  const row = sql(`select fingerprint || '|' || user_id from public.art_direction_versions where session_id='${SID}' and version=1`);
  check(row === `${storyboardFingerprint(sb1)}|${alice.id}`, "stored with its fingerprint, owned by alice");
  const { data: seen } = await bobDb.from("art_direction_versions").select("version").eq("session_id", SID);
  check((seen ?? []).length === 0, "bob can't see alice's storyboard versions");
  const bobTry = await approveBoard(bobDb, SID, sb1);
  check(Boolean(bobTry.error), "bob can't approve a storyboard for alice's book", bobTry.error?.message);
  const ins = await aliceDb.from("art_direction_versions").insert({ session_id: SID, version: 99, user_id: alice.id, content: sb1, fingerprint: storyboardFingerprint(sb1) }).select();
  check(Boolean(ins.error), "versions can't be written directly, only through the approval function", ins.error?.message ?? "inserted");
  const upd = await aliceDb.from("art_direction_versions").update({ content: { hacked: true } }).eq("session_id", SID).select();
  check(Boolean(upd.error) || (upd.data ?? []).length === 0, "an approved version can't be changed, even by its owner", upd.error?.message ?? `${(upd.data ?? []).length} rows`);
  const del = await aliceDb.from("art_direction_versions").delete().eq("session_id", SID).select();
  check(Boolean(del.error) || (del.data ?? []).length === 0, "…or deleted on its own", del.error?.message ?? `${(del.data ?? []).length} rows`);
  check(sql(`select count(*) from public.art_direction_versions where session_id='${SID}'`) === "1", "version 1 is still there, unchanged");
  const bad = await approveBoard(aliceDb, SID, sb1, "not-a-fingerprint");
  check(Boolean(bad.error), "a malformed fingerprint is refused", bad.error?.message);
  const anon = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const a = await anon.rpc("approve_art_direction", { target: SID, content: sb1, content_fingerprint: storyboardFingerprint(sb1) });
  check(Boolean(a.error), "signed out: no approval", a.error?.message);
  // Concurrency: 5 approvals at once get 5 distinct consecutive numbers.
  const RACE = await newSession(aliceDb, "race");
  const clients = await Promise.all([0, 1, 2, 3, 4].map(() => sbClient("alice")));
  const got = await Promise.all(clients.map((c) => approveBoard(c, RACE, sb1)));
  const nums = got.map((g) => Number(g.data)).sort((x, y) => x - y).join(",");
  check(got.every((g) => !g.error) && nums === "1,2,3,4,5", "5 simultaneous approvals → versions 1–5, none lost or duplicated", nums);
  await aliceDb.from("picture_book_sessions").delete().eq("id", RACE);
  check(sql(`select count(*) from public.art_direction_versions where session_id='${RACE}'`) === "0", "deleting the book deletes its storyboard versions");
}

console.log("── a page drawn with the approved storyboard");
const key1 = `${RUN}:page:p0-b1-a1:0`;
{
  const c0 = charged(alice.id), i0 = await images();
  const r = await post(pageBody(sb1, 1, key1, v1, 1, SID), aliceCookie);
  const last = await mock.last();
  const meta = r.body?.meta ?? {};
  check(r.status === 200, "a directed page is drawn", `HTTP ${r.status} ${r.body?.error ?? ""}`);
  check(meta.promptVersion === DIRECTION_PROMPT_VERSION && meta.direction?.id === SID && meta.direction?.version === 1 && meta.direction?.fingerprint === storyboardFingerprint(sb1), "provenance: the storyboard's book, version 1 and fingerprint, and the direction prompt version", JSON.stringify(meta.direction));
  check(meta.bible?.id === BID && meta.bible?.version === 1, "…and the Bible version it was approved with");
  const i6 = last.text.indexOf("6. Art direction and page composition"), i7 = last.text.indexOf("7. This picture");
  check(i6 > 0 && i7 > i6 && last.text.indexOf("Bramble Cottage") < i6, "the prompt: Bible and entities first, then 6. art direction, then 7. the picture");
  check(!/\b(write|print) (the )?words\b/i.test(last.text.slice(i6, i7)) && /empty|calm|clear/i.test(last.text.slice(i6, i7)), "the words' zone is asked for as empty space, never as typography");
  check((await images()) === i0 + 1 && charged(alice.id) === c0 + 1, "1 provider call, exactly 1 credit");
  const again = await post(pageBody(sb1, 1, key1, v1, 1, SID), aliceCookie);
  check(again.status === 200 && again.body?.replayed === true && (await images()) === i0 + 1 && charged(alice.id) === c0 + 1, "same key, same storyboard version → replay, no new call or charge");
}

console.log("── a newer storyboard version is applied explicitly");
const sb2 = cleanStoryboard({ ...sb1, scenes: sb1.scenes.map((s) => (s.page === 1 ? { ...s, camera: "low", tone: "proud" } : s)) });
{
  const r = await approveBoard(aliceDb, SID, sb2);
  check(!r.error && Number(r.data) === 2, "version 2 approved", r.error?.message);
  const c0 = charged(alice.id), i0 = await images();
  const conflict = await post(pageBody(sb2, 1, key1, v1, 2, SID), aliceCookie);
  check(conflict.status === 412 && (await images()) === i0 && charged(alice.id) === c0, "the old key with storyboard version 2 → 412 (the direction is part of the request)", `HTTP ${conflict.status}`);
  const fresh = await post(pageBody(sb2, 1, `${RUN}:page:p0-b1-a2:0`, v1, 2, SID), aliceCookie);
  check(fresh.status === 200 && fresh.body?.meta?.direction?.version === 2 && /Emotional tone: proud\./.test((await mock.last()).text), "the new key draws with version 2", `HTTP ${fresh.status}`);
  check(sql(`select content->'scenes'->0->>'camera' from public.art_direction_versions where session_id='${SID}' and version=1`) !== "low", "version 1 is unchanged");
}

console.log("── refused before anything is drawn (no call, no charge)");
{
  const c0 = charged(alice.id), bc0 = charged(bob.id), i0 = await images();
  const shot = await post(pageBody(sb1, 1, `${RUN}:page:x1:0`, v1, 1, SID, { shot: "close" }), aliceCookie);
  check(shot.status === 422, "the page's shot changed since approval → 422", `HTTP ${shot.status} ${shot.body?.error ?? ""}`);
  const cast = await post(pageBody(sb1, 1, `${RUN}:page:x2:0`, v1, 1, SID, { cast: ["pip", "moss"] }), aliceCookie);
  check(cast.status === 422, "the page's cast changed → 422", `HTTP ${cast.status}`);
  const ratio = await post(pageBody(sb1, 1, `${RUN}:page:x3:0`, v1, 1, SID, { ratio: "16:9" }), aliceCookie);
  check(ratio.status === 422, "another picture ratio than the storyboard's geometry → 422", `HTTP ${ratio.status}`);
  const DSID = await newSession(aliceDb, "with a draft");
  const sbDraft = board(b1, v1, [2]);
  await approveBoard(aliceDb, DSID, sbDraft);
  const draft = await post(pageBody(sbDraft, 2, `${RUN}:page:x4:0`, v1, 1, DSID), aliceCookie);
  check(draft.status === 422 && /isn't approved/.test(String(draft.body?.error)), "a scene still in draft → 422", `HTTP ${draft.status} ${draft.body?.error ?? ""}`);
  const v2 = await approveBible(aliceDb, BID, bible({ clothing: "a red bow tie" }));
  const other = await post(pageBody(sb1, 1, `${RUN}:page:x5:0`, v2, 1, SID), aliceCookie);
  check(other.status === 422 && /another Visual Bible version/.test(String(other.body?.error)), "a storyboard approved with Bible v1, drawn with Bible v2 → 422", `HTTP ${other.status} ${other.body?.error ?? ""}`);
  const missing = await post(pageBody(sb1, 1, `${RUN}:page:x6:0`, v1, 9, SID), aliceCookie);
  check(missing.status === 400, "a storyboard version that doesn't exist → 400", `HTTP ${missing.status}`);
  // A stored row whose content doesn't match its fingerprint (well-formed, but wrong) is never used.
  await approveBoard(aliceDb, DSID, sb1, "0123456789abcdef");
  const forged = await post(pageBody(sb1, 1, `${RUN}:page:x7:0`, v1, 2, DSID), aliceCookie);
  check(forged.status === 400 && /doesn't match/.test(String(forged.body?.error)), "a version whose fingerprint doesn't match its content → 400", `HTTP ${forged.status} ${forged.body?.error ?? ""}`);
  const noBible = await post({ ...pageBody(sb1, 1, `${RUN}:page:x8:0`, v1, 1, SID), bible: undefined }, aliceCookie);
  check(noBible.status === 400, "a direction without the book's Bible → 400", `HTTP ${noBible.status}`);
  const sheetDirected = await post({ kind: "sheet", jobKey: `${RUN}:sheet:pip:0`, member: { id: "pip", name: "Pip", look: "x" }, ratio: "3:2", bible: v1, direction: { sessionId: SID, version: 1 } }, aliceCookie);
  check(sheetDirected.status === 400, "model sheets are never art-directed → 400", `HTTP ${sheetDirected.status}`);
  // bob, with his own approved Bible, naming alice's book's storyboard.
  const { data: bobBible } = await bobDb.from("visual_bibles").insert({ name: `${RUN} bob`, draft: {} }).select("id").single();
  const bobV = await approveBible(bobDb, (bobBible as { id: string }).id, cleanBibleContent({ name: "Bob's", characters: [{ id: "pip", name: "Pip", kind: "fox" }] }));
  const foreign = await post({ ...pageBody(sb1, 1, `${RUN}:page:x9:0`, bobV, 1, SID), sheets: [] }, bobCookie);
  check(foreign.status === 400 && /isn't yours/.test(String(foreign.body?.error)), "bob naming alice's storyboard → 400 (RLS: it isn't his)", `HTTP ${foreign.status} ${foreign.body?.error ?? ""}`);
  check((await images()) === i0 && charged(alice.id) === c0 && charged(bob.id) === bc0, "no provider call and no charge for any refused request");
  await bobDb.from("visual_bibles").delete().eq("id", (bobBible as { id: string }).id);
  await aliceDb.from("picture_book_sessions").delete().eq("id", DSID);
}

console.log("── a private Bible picture keeps a directed page private");
{
  const bp = bible({ lanternRef: lanternPrivate });
  const vp = await approveBible(aliceDb, BID, bp);
  const PSID = await newSession(aliceDb, "private");
  const sbp = board(bp, vp);
  check(sbp.scenes[1].props.includes("lantern"), "page 2's approved scene names the Glow Lantern");
  await approveBoard(aliceDb, PSID, sbp);
  const r = await post(pageBody(sbp, 2, `${RUN}:page:p1-b${vp.version}-a1:0`, vp, 1, PSID), aliceCookie);
  const a = r.body?.asset;
  check(r.status === 200 && a?.private === true && String(a?.id).startsWith(`book-private/${alice.id}/`) && /\/object\/sign\//.test(String(a?.url)), "drawn from a private picture → stored private, signed link only", `HTTP ${r.status} ${r.body?.error ?? ""}`);
  check((r.body?.meta?.referenceIds ?? []).includes(lanternPrivate), "the private lantern picture was the scene's reference");
  const pub = await call(`${API}/storage/v1/object/public/${a?.id}`);
  check(pub.status >= 400, "its public link doesn't open", `HTTP ${pub.status}`);
  const bobRead = await bobDb.storage.from("book-private").download(String(a?.id).split("/").slice(1).join("/"));
  check(Boolean(bobRead.error) || !bobRead.data, "bob can't download it");
  await aliceDb.from("picture_book_sessions").delete().eq("id", PSID);
}

console.log("── Edit with Words keeps the approved identities");
{
  const c0 = charged(alice.id), i0 = await images();
  const KE = `${RUN}:edit:p0:0`;
  const body = { jobKey: KE, instruction: "add a small butterfly", imageAsset: editSource, ratio: "1:1", style: "color", guard: { bible: v1, pageNumber: 1, scene: PAGES[0].scene, cast: ["pip"] } };
  const r = await postTo("/api/edit-picture", body, aliceCookie);
  const last = await mock.last();
  check(r.status === 200 && (await images()) === i0 + 1 && charged(alice.id) === c0 + 1, "a guarded edit: 1 provider call, 1 credit, the usual ledger", `HTTP ${r.status} ${r.body?.error ?? ""}`);
  check(last.text.includes("keep this book's approved look exactly") && last.text.includes("teal scarf") && last.text.includes("Bramble Cottage"), "the edit prompt spells out Pip's approved look and the place");
  const again = await postTo("/api/edit-picture", body, aliceCookie);
  check(again.status === 200 && again.body?.replayed === true && charged(alice.id) === c0 + 1, "replay: no new charge");
  const plain = await postTo("/api/edit-picture", { jobKey: `${RUN}:edit:p1:0`, instruction: "add a small butterfly", imageAsset: editSource, ratio: "1:1", style: "color" }, aliceCookie);
  const lastPlain = await mock.last();
  check(plain.status === 200 && !lastPlain.text.includes("approved look"), "without a guard the edit prompt is as before");
  const i1 = await images(), c1 = charged(alice.id);
  const forged = await postTo("/api/edit-picture", { ...body, jobKey: `${RUN}:edit:p2:0`, guard: { ...body.guard, bible: { ...v1, content: bible({ clothing: "a purple cape" }) } } }, aliceCookie);
  check(forged.status === 400 && (await images()) === i1 && charged(alice.id) === c1, "a guard whose Bible doesn't match its approved version → 400, no call, no charge", `HTTP ${forged.status}`);
  const bobGuard = await postTo("/api/edit-picture", { ...body, jobKey: `${RUN}:edit:p3:0` }, bobCookie);
  check(bobGuard.status === 400 && (await images()) === i1, "bob using alice's Bible as a guard → 400", `HTTP ${bobGuard.status}`);
}

console.log("── the AI suggestion (opt-in): invented ids are dropped and reported");
{
  const suggestion = {
    scenes: [
      { page: 2, kind: "interaction", camera: "eye-level", composition: "thirds", location: "castle", props: ["lantern", "sword"], characters: [{ id: "moss", pose: "holding out the lantern", expression: "kind" }, { id: "dragon", pose: "roaring" }], mood: "warm", focal: "the lantern" },
      { page: 3, kind: "closing", location: "cottage" },
    ],
  };
  await mock.mode("json", { text: JSON.stringify(suggestion) });
  const c0 = charged(alice.id), i0 = await images(), t0 = await texts();
  const req = { bible: v1, pages: PAGES, targets: [2], names: { pip: "Pip", moss: "Moss" }, category: "picture-book", age: "3-5" };
  const r = await postTo("/api/art-direction", req, aliceCookie);
  await mock.mode("ok");
  const s = r.body?.scenes ?? [];
  check(r.status === 200 && s.length === 1 && s[0].page === 2, "one explicit request → a suggestion for the one page asked for", `HTTP ${r.status} ${r.body?.error ?? ""}`);
  check(s[0]?.location === null && JSON.stringify(s[0]?.props) === JSON.stringify(["lantern"]) && s[0]?.characters.map((c) => c.id).join() === "pip,moss" && s[0]?.status === "draft", "no invented place, object or character; the page's cast kept; a draft", JSON.stringify(s[0]));
  const rej = (r.body?.rejected ?? []).join(" | ");
  check(/castle/.test(rej) && /sword/.test(rej) && /dragon/.test(rej) && /page 3: not asked for/.test(rej), "every invention is reported", rej);
  check((await texts()) === t0 + 1 && (await images()) === i0 && charged(alice.id) === c0, "1 text call, no image call, no image credit");
  check(!(await mock.last()).text.includes("teal scarf"), "the model is given ids and names only, never canonical looks");
  const out = await postTo("/api/art-direction", req, null);
  check(out.status === 401, "signed out → 401", `HTTP ${out.status}`);
  const t1 = await texts();
  const stolen = await postTo("/api/art-direction", req, bobCookie);
  check(stolen.status === 400 && (await texts()) === t1, "bob with alice's Bible → 400, no AI call", `HTTP ${stolen.status}`);
  await mock.mode("json", { text: JSON.stringify({ scenes: [{ page: 7 }] }) });
  const empty = await postTo("/api/art-direction", req, aliceCookie);
  await mock.mode("ok");
  check(empty.status === 502 && empty.body?.fallback === "deterministic", "an unusable answer → 502 with the deterministic fallback disclosed", `HTTP ${empty.status}`);
}

await aliceDb.from("picture_book_sessions").delete().eq("id", SID);
check(sql(`select count(*) from public.art_direction_versions where session_id='${SID}'`) === "0", "cleanup: the test book and its versions are gone");
clearTimeout(watchdog);
finish("integration-direction");
