// Phase 1C — the Visual Style Bible against the STAGING stack:
// /api/picture-book-art with a Bible through real @supabase/ssr sessions,
// GoTrue, PostgREST + RLS, Storage, the credit and job ledgers, and
// sql/19 (visual_bibles, visual_bible_versions, approve_visual_bible).
// MOCKED: the AI provider only (tests/staging/mock-providers.mjs) — so this
// proves what each request CONTAINS (prompt, pictures, provenance), never
// how a model would draw it.
//
//   source ~/pagewright-staging-native/bin/sb-env.sh && \
//   node node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.json tests/staging/integration-bible.test.mts
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { API, ANON, call as rawCall, check, finish, sql, users } from "./lib.mjs";
import { BIBLE_PROMPT_VERSION, bibleFingerprint, cleanBibleContent, freezeBible, type BibleContent } from "../../src/lib/visualBible";
import { parseSession } from "../../src/utils/pictureBookSession";

const APP = process.env.PW_STAGING_APP ?? "http://127.0.0.1:3001";
const MOCK = process.env.PW_MOCK_ORIGIN ?? "http://127.0.0.1:4599";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(APP) || !/^http:\/\/127\.0\.0\.1:\d+$/.test(MOCK) || !/^http:\/\/127\.0\.0\.1:\d+$/.test(API)) {
  console.error("STAGING GUARD: app, mock and API must be loopback");
  process.exit(2);
}
const watchdog = setTimeout(() => {
  console.log("FAIL watchdog: integration-bible exceeded 420 s");
  process.exit(1);
}, 420_000);
watchdog.unref();

type U = { id: string; email: string; password: string };
/** What the route answers (only the fields these tests read). */
interface Answer {
  error?: string;
  replayed?: boolean;
  asset?: { id: string; url: string; private: boolean };
  meta?: { promptVersion?: string; referenceIds?: string[]; requestedQuality?: string; bible?: { id: string; version: number; fingerprint: string }; missingReferences?: string[] };
}
const call = async <T = Answer,>(url: string, init: RequestInit = {}, ms?: number) => (await rawCall(url, init, ms)) as unknown as { status: number; body: T };
const USERS = users() as Record<string, U>;
const RUN = `bib${Date.now().toString(36)}`;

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
const post = (body: unknown, cookie: string) => call(`${APP}/api/picture-book-art`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) }, 60_000);
const mock = {
  calls: async () => (await call<{ generateImage: number }>(`${MOCK}/__mock/calls`)).body,
  last: async () => (await call<{ text: string; images: number }>(`${MOCK}/__mock/last`)).body,
  mode: (mode: string, slowMs?: number) => call(`${MOCK}/__mock/mode`, { method: "POST", body: JSON.stringify({ mode, slowMs }) }),
};
const images = async () => (await mock.calls()).generateImage;
const charged = (id: string) => Number(sql(`select count(*) from public.usage_events where user_id='${id}' and not refunded`));

/** A real, tiny, distinct PNG (solid color) — a synthetic reference picture. */
function png(tag: string): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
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
  const w = 64, hgt = 64;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(hgt, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: w }, () => Buffer.from([h[0], h[1], h[2]])))]);
  const raw = Buffer.concat(Array.from({ length: hgt }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
async function upload(client: SupabaseClient, user: U, tag: string, bucket = "book-images"): Promise<string> {
  const bytes = png(`${RUN}-${tag}`);
  const path = `${user.id}/${createHash("sha256").update(bytes).digest("hex")}.png`;
  const { error } = await client.storage.from(bucket).upload(path, bytes, { contentType: "image/png" });
  if (error) throw new Error(`upload ${tag}: ${error.message}`);
  return `${bucket}/${path}`;
}
/** A storage id in alice's folder that was never uploaded (a deleted picture). */
const ghostAsset = (user: U) => `book-images/${user.id}/${createHash("sha256").update(`${RUN}-ghost`).digest("hex")}.png`;

const alice = USERS.alice, bob = USERS.bob;
const aliceCookie = await cookieFor("alice");
const bobCookie = await cookieFor("bob");
const aliceDb = await sbClient("alice");
const bobDb = await sbClient("bob");

// ---- synthetic pictures
const sheet = await upload(aliceDb, alice, "pip-sheet");
const pipRef = await upload(aliceDb, alice, "pip-ref");
const cottageRef = await upload(aliceDb, alice, "cottage-ref");
const lanternPrivate = await upload(aliceDb, alice, "lantern-private", "book-private");
const bobsPicture = await upload(bobDb, bob, "bob-ref");
const draftAsset = await upload(aliceDb, alice, "draft");

function bible(extra: { lanternRef?: string; mossRef?: string; meadowRef?: string; clothing?: string } = {}): BibleContent {
  return cleanBibleContent({
    name: "Pip's Woodland",
    identity: { medium: "soft gouache", lighting: "soft, warm", avoid: ["scary shadows"] },
    characters: [
      { id: "pip", name: "Pip", kind: "small red fox", clothing: extra.clothing ?? "a teal scarf with three cream stripes", fixed: ["the notched left ear"], references: [{ asset: pipRef, label: "scarf", approved: true }] },
      { id: "moss", name: "Moss", kind: "round hedgehog", clothing: "a yellow raincoat", references: extra.mossRef ? [{ asset: extra.mossRef, label: "turnaround", approved: true }] : [] },
    ],
    locations: [
      { id: "cottage", name: "Bramble Cottage", description: "a woodland cottage in the roots of an oak", tags: ["cottage"], references: [{ asset: cottageRef, label: "front", approved: true }] },
      { id: "meadow", name: "Buttercup Meadow", description: "a meadow of buttercups", tags: ["meadow"], references: extra.meadowRef ? [{ asset: extra.meadowRef, label: "wide", approved: true }] : [] },
    ],
    props: [{ id: "lantern", name: "Glow Lantern", kind: "magical", description: "a small brass lantern", tags: ["lantern"], references: extra.lanternRef ? [{ asset: extra.lanternRef, label: "unlit", approved: true }] : [] }],
    continuity: { states: [{ id: "lit", entityId: "lantern", fromPage: 4, state: "lit, glowing warm amber", approved: true }] },
  });
}
async function approve(client: SupabaseClient, id: string, content: BibleContent) {
  const { data, error } = await client.rpc("approve_visual_bible", { target: id, content, content_fingerprint: bibleFingerprint(content) });
  if (error) throw new Error(`approve: ${error.message}`);
  return freezeBible(id, Number(data), content);
}
const page = (scene: string, cast: string[], pageNumber = 1) => ({ scene, shot: "medium", layout: "full", textPlace: "top", pageNumber, cast: cast.map((id) => ({ id, name: id === "pip" ? "Pip" : "Moss", look: `old cast look of ${id}` })) });

console.log("── sql/19 through PostgREST: ownership, numbering, immutability");
const { data: created, error: createError } = await aliceDb.from("visual_bibles").insert({ name: "Pip's Woodland", draft: bible() }).select("id").single();
check(!createError && Boolean(created?.id), "alice saves a Visual Bible draft", createError?.message);
const BID = (created as { id: string }).id;
const v1 = await approve(aliceDb, BID, bible());
check(v1.version === 1, "approving makes version 1");
{
  const { data: seen } = await bobDb.from("visual_bibles").select("id").eq("id", BID);
  check((seen ?? []).length === 0, "bob can't see alice's Bible");
  const { error } = await bobDb.rpc("approve_visual_bible", { target: BID, content: bible(), content_fingerprint: v1.fingerprint });
  check(Boolean(error), "bob can't approve alice's Bible", error?.message);
  const upd = await aliceDb.from("visual_bible_versions").update({ content: { hacked: true } }).eq("bible_id", BID).select();
  check(Boolean(upd.error) || (upd.data ?? []).length === 0, "an approved version can't be changed, even by its owner", upd.error?.message ?? `${(upd.data ?? []).length} rows`);
  const del = await aliceDb.from("visual_bible_versions").delete().eq("bible_id", BID).select();
  check(Boolean(del.error) || (del.data ?? []).length === 0, "…or deleted on its own", del.error?.message ?? `${(del.data ?? []).length} rows`);
  check(sql(`select count(*) from public.visual_bible_versions where bible_id='${BID}'`) === "1", "version 1 is still there, unchanged");
  // Concurrency: 5 approvals at once get 5 distinct consecutive numbers.
  const { data: raceRow } = await aliceDb.from("visual_bibles").insert({ name: "Race", draft: bible() }).select("id").single();
  const RACE = (raceRow as { id: string }).id;
  const clients = await Promise.all([0, 1, 2, 3, 4].map(() => sbClient("alice")));
  const got = await Promise.all(clients.map((c, i) => c.rpc("approve_visual_bible", { target: RACE, content: { ...bible(), name: `Race ${i}` }, content_fingerprint: bibleFingerprint(cleanBibleContent({ ...bible(), name: `Race ${i}` })) })));
  const nums = got.map((g) => Number(g.data)).sort((a, b) => a - b).join(",");
  check(got.every((g) => !g.error) && nums === "1,2,3,4,5" && sql(`select latest_version from public.visual_bibles where id='${RACE}'`) === "5", "5 simultaneous approvals → versions 1–5, none lost or duplicated", nums);
  await aliceDb.from("visual_bibles").delete().eq("id", RACE);
}

console.log("── legacy: a book without a Bible is unchanged");
{
  const i0 = await images();
  const r = await post({ kind: "page", jobKey: `${RUN}:page:legacy:0`, page: page("Pip waves at the cottage", ["pip"]), sheets: [{ castId: "pip", asset: sheet }], ratio: "1:1" }, aliceCookie);
  const last = await mock.last();
  check(r.status === 200 && r.body?.meta?.promptVersion === "pb-2026.12.1" && r.body?.meta?.bible === undefined, "no Bible → the legacy prompt version, no Bible provenance", `HTTP ${r.status} ${r.body?.meta?.promptVersion}`);
  check(last.text.includes("pip: old cast look of pip") || last.text.includes("old cast look of pip"), "no Bible → the cast's own look, as before");
  check(!last.text.includes("Visual Bible") && last.images === 1 && (await images()) === i0 + 1, "no Bible text; just the one sheet attached");
}

console.log("── a page drawn with a Bible");
const pageKey = `${RUN}:page:p1-b1:0`;
{
  const c0 = charged(alice.id), i0 = await images();
  const r = await post({ kind: "page", jobKey: pageKey, page: page("Pip waves goodbye at the door of the cottage", ["pip"]), sheets: [{ castId: "pip", asset: sheet }], ratio: "1:1", bible: v1 }, aliceCookie);
  const last = await mock.last();
  const meta = r.body?.meta ?? {};
  check(r.status === 200, "a Bible page is drawn", `HTTP ${r.status} ${r.body?.error ?? ""}`);
  check(meta.bible?.id === BID && meta.bible?.version === 1 && meta.bible?.fingerprint === v1.fingerprint && meta.promptVersion === BIBLE_PROMPT_VERSION, "provenance: Bible id, version 1, fingerprint, Bible prompt version");
  check(JSON.stringify(meta.referenceIds) === JSON.stringify([sheet, pipRef, cottageRef]), "references by id: Pip's sheet, Pip's approved picture, the cottage — in that order", JSON.stringify(meta.referenceIds?.map((x: string) => x.slice(-12))));
  check(last.images === 3 && last.text.includes("[pip] Pip") && last.text.includes("Bramble Cottage") && !last.text.includes("old cast look of pip"), "the model got 3 pictures and the Bible's Pip, not the old cast text");
  check(!last.text.includes("Glow Lantern") && !last.text.includes("[moss]") && !last.text.includes("Buttercup"), "nothing irrelevant: no lantern, Moss or meadow");
  check((meta.missingReferences ?? []).length === 0, "nothing missing");
  check((await images()) === i0 + 1 && charged(alice.id) === c0 + 1, "1 provider call, 1 credit");
}

console.log("── idempotency with a Bible");
{
  const c0 = charged(alice.id), i0 = await images();
  const body = { kind: "page", jobKey: pageKey, page: page("Pip waves goodbye at the door of the cottage", ["pip"]), sheets: [{ castId: "pip", asset: sheet }], ratio: "1:1", bible: v1 };
  const again = await post(body, aliceCookie);
  check(again.status === 200 && again.body?.replayed === true && (await images()) === i0 && charged(alice.id) === c0, "same key, same Bible version → replay, no new charge");
  const v2 = await approve(aliceDb, BID, bible({ clothing: "a red bow tie" }));
  const conflict = await post({ ...body, bible: v2 }, aliceCookie);
  check(conflict.status === 412 && (await images()) === i0 && charged(alice.id) === c0, "same key with a NEWER Bible version → 412 (the fingerprint is part of the request)", `HTTP ${conflict.status}`);
  const fresh = await post({ ...body, jobKey: `${RUN}:page:p1-b2:0`, bible: v2 }, aliceCookie);
  check(fresh.status === 200 && fresh.body?.meta?.bible?.version === 2 && (await mock.last()).text.includes("red bow tie"), "the explicitly applied version 2 draws with version 2", `HTTP ${fresh.status}`);
  // A frozen snapshot is not changed by later approvals.
  check(v1.content.characters[0].clothing.includes("teal") && sql(`select content->'characters'->0->>'clothing' from public.visual_bible_versions where bible_id='${BID}' and version=1`).includes("teal"), "version 1 (frozen in the book) still says the teal scarf");
}

console.log("── refused before anything is drawn");
{
  const c0 = charged(alice.id), bc0 = charged(bob.id), i0 = await images();
  const tampered = { ...v1, content: bible({ clothing: "a purple cape" }) };
  const t = await post({ kind: "page", jobKey: `${RUN}:page:tamper:0`, page: page("Pip at the cottage", ["pip"]), bible: tampered }, aliceCookie);
  check(t.status === 400, "content changed after approval (fingerprint no longer matches version 1) → 400", `HTTP ${t.status}`);
  const b = await post({ kind: "page", jobKey: `${RUN}:page:bob:0`, page: page("Pip at the cottage", ["pip"]), bible: v1 }, bobCookie);
  check(b.status === 400, "bob sending alice's Bible version → 400 (not his)", `HTTP ${b.status}`);
  const local = await post({ kind: "page", jobKey: `${RUN}:page:local:0`, page: page("Pip", ["pip"]), bible: { ...v1, bibleId: "local", version: 0 } }, aliceCookie);
  check(local.status === 400, "an unapproved (local) Bible → 400", `HTTP ${local.status}`);
  const { data: bobBible } = await bobDb.from("visual_bibles").insert({ name: "Bob's", draft: {} }).select("id").single();
  const BOBID = (bobBible as { id: string }).id;
  const stolen = bible({ lanternRef: pipRef });
  const vs = await approve(bobDb, BOBID, stolen);
  const s = await post({ kind: "page", jobKey: `${RUN}:page:steal:0`, page: page("Pip lifts the lantern", ["pip"]), bible: vs }, bobCookie);
  check(s.status === 400 && /isn't one of your own/.test(String(s.body?.error)), "bob's own Bible pointing at alice's pictures → 400, nothing fetched", `HTTP ${s.status} ${s.body?.error ?? ""}`);
  const foreign = await approve(aliceDb, BID, bible({ lanternRef: bobsPicture }));
  const f = await post({ kind: "page", jobKey: `${RUN}:page:foreign:0`, page: page("Pip lifts the lantern", ["pip"]), sheets: [{ castId: "pip", asset: sheet }], bible: foreign }, aliceCookie);
  check(f.status === 400, "alice's Bible pointing at bob's picture → 400", `HTTP ${f.status}`);
  const sh = await post({ kind: "page", jobKey: `${RUN}:page:sheetsteal:0`, page: page("Pip", ["pip"]), sheets: [{ castId: "pip", asset: bobsPicture }], bible: v1 }, aliceCookie);
  check(sh.status === 400, "a model sheet from another user's folder → 400", `HTTP ${sh.status}`);
  check((await images()) === i0 && charged(alice.id) === c0 && charged(bob.id) === bc0, "no provider call and no charge for any refused request");
}

console.log("── a deleted picture is reported, never replaced");
{
  const v = await approve(aliceDb, BID, bible({ mossRef: ghostAsset(alice) }));
  const r = await post({ kind: "page", jobKey: `${RUN}:page:ghost:0`, page: page("Moss and Pip at the cottage", ["moss", "pip"]), sheets: [{ castId: "pip", asset: sheet }], bible: v }, aliceCookie);
  const last = await mock.last();
  check(r.status === 200 && (r.body?.meta?.missingReferences ?? []).includes("moss:unavailable"), "Moss's picture can't be read → drawn anyway, reported as moss:unavailable", `HTTP ${r.status} ${JSON.stringify(r.body?.meta?.missingReferences)}`);
  check(!(r.body?.meta?.referenceIds ?? []).includes(ghostAsset(alice)) && last.images === (r.body?.meta?.referenceIds ?? []).length && last.text.includes("No picture is attached for Moss [moss]"), "nothing stands in for it, and the prompt says so");
}

console.log("── a private Bible picture keeps the result private");
{
  const v = await approve(aliceDb, BID, bible({ lanternRef: lanternPrivate }));
  const r = await post({ kind: "page", jobKey: `${RUN}:page:private:0`, page: page("At dusk Pip lifts the lantern by the cottage", ["pip"], 4), sheets: [{ castId: "pip", asset: sheet }], bible: v }, aliceCookie);
  const a = r.body?.asset;
  check(r.status === 200 && a?.private === true && String(a?.id).startsWith(`book-private/${alice.id}/`) && /\/object\/sign\//.test(String(a?.url)), "drawn from a private picture → stored private, signed link only", `HTTP ${r.status}`);
  const last = await mock.last();
  check(last.text.includes("Glow Lantern from page 4: lit"), "page 4: the lantern's approved 'lit' state is in the prompt");
  const pub = await call(`${API}/storage/v1/object/public/${a?.id}`);
  check(pub.status >= 400, "its public link doesn't open", `HTTP ${pub.status}`);
  const bobRead = await bobDb.storage.from("book-private").download(String(a?.id).split("/").slice(1).join("/"));
  check(Boolean(bobRead.error) || !bobRead.data, "bob can't download it");
}

console.log("── final and model sheet with a Bible");
{
  const v = await approve(aliceDb, BID, bible({ lanternRef: pipRef }));
  const f = await post({ kind: "final", jobKey: `${RUN}:final:p1:0`, page: page("Pip at the cottage", ["pip"]), draftAsset, sheets: [{ castId: "pip", asset: sheet }], bible: v }, aliceCookie);
  const lastF = await mock.last();
  check(f.status === 200 && f.body?.meta?.referenceIds?.[0] === draftAsset && f.body?.meta?.requestedQuality === "print" && lastF.text.includes("Image 1 is the approved draft"), "final: the draft first, then the Bible's pictures; print quality", `HTTP ${f.status}`);
  const s = await post({ kind: "sheet", jobKey: `${RUN}:sheet:pip:0`, member: { id: "pip", name: "Pip", look: "x" }, ratio: "3:2", bible: v }, aliceCookie);
  const lastS = await mock.last();
  check(s.status === 200 && JSON.stringify(s.body?.meta?.referenceIds) === JSON.stringify([pipRef]) && lastS.images === 1 && lastS.text.includes("A character model sheet") && !lastS.text.includes("Bramble"), "a model sheet: only Pip's own approved picture, no places", `HTTP ${s.status}`);
  const photo = await post({ kind: "sheet", member: { id: "pip", name: "Pip", look: "x" }, photo: "data:image/png;base64,AAAA", consent: true, bible: v }, aliceCookie);
  check(photo.status === 400 || photo.status === 403, "no child photo with a Bible (and the photo feature stays off)", `HTTP ${photo.status}`);
}

console.log("── concurrency with a Bible (3 at once, one key)");
{
  const c0 = charged(alice.id), i0 = await images();
  await mock.mode("slow", 1500);
  const body = { kind: "page", jobKey: `${RUN}:page:race:0`, page: page("Pip at the cottage", ["pip"]), sheets: [{ castId: "pip", asset: sheet }], bible: v1 };
  const rs = await Promise.all([0, 1, 2].map(() => post(body, aliceCookie)));
  await mock.mode("ok");
  check(rs.filter((r) => r.status === 200).length === 1 && rs.filter((r) => r.status === 409).length === 2, "one draws, two are told it's busy", rs.map((r) => r.status).join(","));
  check((await images()) === i0 + 1 && charged(alice.id) === c0 + 1, "1 provider call, 1 credit");
}

console.log("── session resume and series reuse keep the version");
{
  const state = { v: 1, step: "drafts", setup: { source: "own", idea: "Pip", storyLang: "en", age: "3-5", pageCount: 12, styleId: "watercolor", bible: v1, bibleOverrides: { exclude: ["moss"], extraRules: ["autumn"] } }, plan: null, sheets: {}, drafts: {}, finals: {}, jobs: {}, attempts: {} };
  const { data: s, error } = await aliceDb.from("picture_book_sessions").insert({ title: `${RUN} resume`, state }).select("id").single();
  check(!error, "a session with a frozen Bible is saved", error?.message);
  await approve(aliceDb, BID, bible({ clothing: "a green hat" }));
  const { data: back } = await aliceDb.from("picture_book_sessions").select("state").eq("id", (s as { id: string }).id).single();
  const parsed = parseSession((back as { state: unknown }).state);
  check(parsed?.setup.bible?.version === 1 && parsed.setup.bible.fingerprint === v1.fingerprint && parsed.setup.bible.content.characters[0].clothing.includes("teal"), "resumed: still version 1, same fingerprint, even after newer approvals");
  check(parsed?.setup.bibleOverrides?.exclude?.join() === "moss" && parsed.setup.bibleOverrides.extraRules?.join() === "autumn", "the book's own overrides come back too");
  const { data: bobSees } = await bobDb.from("picture_book_sessions").select("id").eq("id", (s as { id: string }).id);
  check((bobSees ?? []).length === 0, "bob can't read alice's session");
  await aliceDb.from("picture_book_sessions").delete().eq("id", (s as { id: string }).id);
  const { data: series, error: se } = await aliceDb.from("book_series").insert({ name: `${RUN} series`, look: { style: "watercolor", cast: [], bible: { id: BID, version: 1 } } }).select("id, look").single();
  check(!se && (series as { look: { bible: { version: number } } }).look.bible.version === 1, "a series remembers its Bible version");
  const linked = await aliceDb.from("visual_bibles").update({ series_id: (series as { id: string }).id }).eq("id", BID).select("series_id");
  check(!linked.error && (linked.data ?? []).length === 1, "the Bible links to alice's series");
  const { data: bobSeries } = await bobDb.from("book_series").insert({ name: `${RUN} bob` }).select("id").single();
  const cross = await aliceDb.from("visual_bibles").update({ series_id: (bobSeries as { id: string }).id }).eq("id", BID).select("series_id");
  check(Boolean(cross.error), "…but not to bob's series", cross.error?.message ?? "updated");
  await aliceDb.from("visual_bibles").update({ series_id: null }).eq("id", BID);
  await aliceDb.from("book_series").delete().eq("id", (series as { id: string }).id);
  await bobDb.from("book_series").delete().eq("id", (bobSeries as { id: string }).id);
  await bobDb.from("visual_bibles").delete().eq("id", BOB_CLEANUP());
}
function BOB_CLEANUP() {
  return sql(`select coalesce(string_agg(id::text, ','), '00000000-0000-0000-0000-000000000000') from public.visual_bibles where user_id='${bob.id}'`).split(",")[0];
}

clearTimeout(watchdog);
finish("integration-bible");
