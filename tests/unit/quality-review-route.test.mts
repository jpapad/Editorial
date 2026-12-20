// The quality review route's flow (lib/qualityReviewRun.ts, what
// /api/quality-review runs) against a REAL Postgres: PGlite with every
// migration (sql/00_ALL.sql), row-level security and the sql/21 triggers.
// Each database call runs as the signed-in user, the way PostgREST runs it.
//
// Mocked, and only this: Supabase Storage (PGlite has no Storage API) — the
// fake enforces the same own-folder rule as the storage policies. No AI is
// involved anywhere in this flow; the egress guard would block it anyway.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { PGlite } from "@electric-sql/pglite";
import { runQualityReview } from "../../src/lib/qualityReviewRun";
import { cleanBibleContent, freezeBible } from "../../src/lib/visualBible";
import { cleanStoryboard, proposeStoryboard, storyboardFingerprint, type DirectedPage } from "../../src/lib/artDirection";
import { correctionInstruction } from "../../src/lib/qualityReviews";
import type { Finding } from "../../src/lib/qualityReview";
import { foxBible, STORY_1D } from "./fixtures/fox-bible";
import { REDACTED_PRIVATE_TOKEN, tokenId } from "../../src/utils/privateAssets";

let fails = 0;
const ok = (c: boolean, m: string, detail = "") => { console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : "")); if (!c) fails++; };

// ---- the database
const ISO = (v: string) => v.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00");
const pg = new PGlite({ parsers: { 1184: ISO, 1114: ISO } });
await pg.exec(`
  create role anon; create role authenticated;
  create schema auth;
  create table auth.users (id uuid primary key, email text, created_at timestamptz default now(), last_sign_in_at timestamptz, email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to authenticated, anon;
`);
await pg.exec(fs.readFileSync(new URL("../../sql/00_ALL.sql", import.meta.url), "utf8"));
const ALICE = "22222222-2222-4222-8222-222222222222";
const BOB = "33333333-3333-4333-8333-333333333333";
await pg.exec(`insert into auth.users (id, email) values ('${ALICE}', 'alice@x'), ('${BOB}', 'bob@x');`);
async function asUser<T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []): Promise<T[]> {
  return pg.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true);`);
    return (await tx.query<T>(sql, params)).rows;
  });
}

// ---- a supabase-js-shaped client (only what the flow uses)
class Query {
  private op: "select" | "insert" | "update" = "select";
  private cols = "*";
  private row: Record<string, unknown> = {};
  private filters: { sql: string; value: unknown }[] = [];
  private returning: string | null = null;
  private orderBy = "";
  private max = 0;
  constructor(private uid: string, private table: string, private broken = false) {}
  select(cols: string) { if (this.op !== "select") this.returning = cols; else this.cols = cols; return this; }
  insert(row: Record<string, unknown>) { this.op = "insert"; this.row = row; return this; }
  update(row: Record<string, unknown>) { this.op = "update"; this.row = row; return this; }
  eq(col: string, value: unknown) { this.filters.push({ sql: `${col} = $`, value }); return this; }
  order(col: string, o: { ascending?: boolean } = {}) { this.orderBy = ` order by ${col} ${o.ascending === false ? "desc" : "asc"}`; return this; }
  limit(n: number) { this.max = n; return this; }
  maybeSingle() { return this.run("maybe"); }
  single() { return this.run("one"); }
  then<R>(f: (v: { data: unknown; error: { message: string } | null }) => R, r?: (e: unknown) => R) { return this.run("many").then(f, r); }
  private async run(mode: "maybe" | "one" | "many") {
    if (this.broken) return { data: null, error: { message: `relation "public.${this.table}" does not exist` } };
    const params: unknown[] = [];
    const val = (v: unknown) => { params.push(v !== null && typeof v === "object" ? JSON.stringify(v) : v); return `$${params.length}`; };
    let sql: string;
    if (this.op === "insert") {
      const keys = Object.keys(this.row);
      sql = `insert into public.${this.table} (${keys.join(", ")}) values (${keys.map((k) => val(this.row[k])).join(", ")})`;
    } else if (this.op === "update") sql = `update public.${this.table} set ${Object.keys(this.row).map((k) => `${k} = ${val(this.row[k])}`).join(", ")}`;
    else sql = `select ${this.cols} from public.${this.table}`;
    if (this.filters.length && this.op !== "insert") sql += ` where ${this.filters.map((f) => f.sql.replace("$", val(f.value))).join(" and ")}`;
    if (this.op === "select") sql += this.orderBy + (this.max ? ` limit ${this.max}` : "");
    if (this.op !== "select" && this.returning) sql += ` returning ${this.returning}`;
    try {
      const rows = await asUser(this.uid, sql, params);
      if (mode === "one" && rows.length !== 1) return { data: null, error: { message: "expected one row" } };
      return { data: mode === "many" ? rows : rows[0] ?? null, error: null };
    } catch (e) {
      return { data: null, error: { message: (e as Error).message } };
    }
  }
}
const files = new Map<string, Buffer>();
function client(uid: string, opts: { noReviews?: boolean } = {}) {
  const mine = (p: string) => p.split("/")[0] === uid;
  return {
    from: (table: string) => new Query(uid, table, Boolean(opts.noReviews && table === "image_quality_reviews")),
    storage: {
      from: (bucket: string) => ({
        download: async (p: string) => {
          const f = files.get(`${bucket}/${p}`);
          return !f || (bucket === "book-private" && !mine(p)) ? { data: null, error: { message: "Object not found" } } : { data: new Blob([new Uint8Array(f)]), error: null };
        },
        getPublicUrl: (p: string) => ({ data: { publicUrl: `http://127.0.0.1:9/${bucket}/${p}` } }),
      }),
    },
  };
}

// ---- synthetic pictures (sharp encodes the PNG)
const require = createRequire(import.meta.url);
const sharp = require(path.join(process.cwd(), "node_modules/sharp")) as (b: Buffer, o: object) => { png: () => { toBuffer: () => Promise<Buffer> } };
async function picture(w: number, h: number, px: (x: number, y: number) => [number, number, number]): Promise<Buffer> {
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(px(x, y), (y * w + x) * 3);
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
}
function store(uid: string, bytes: Buffer, bucket = "book-private"): string {
  const sha = createHash("sha256").update(bytes).digest("hex");
  files.set(`${bucket}/${uid}/${sha}.png`, bytes);
  return `${bucket}/${uid}/${sha}.png`;
}
const scene = (x: number, y: number): [number, number, number] => (y < 280 ? [190, 215, 240] : [(x * 7) & 255, (y * 5) & 255, ((x + y) * 3) & 255]);
const by = (fs_: Finding[], code: string) => fs_.find((f) => f.code === code);

// a book with an approved Bible and storyboard
const bible = cleanBibleContent(foxBible());
const [{ id: bibleId }] = await asUser<{ id: string }>(ALICE, "insert into public.visual_bibles (name) values ('Fox') returning id");
const contentFp = freezeBible(bibleId, 1, bible).fingerprint;
const [{ v: bibleVersion }] = await asUser<{ v: number }>(ALICE, "select public.approve_visual_bible($1, $2, $3) v", [bibleId, JSON.stringify(bible), contentFp]);
const bibleRef = { bibleId, version: bibleVersion, fingerprint: freezeBible(bibleId, bibleVersion, bible).fingerprint };
const [{ id: SESSION }] = await asUser<{ id: string }>(ALICE, `insert into public.picture_book_sessions (title, state) values ('Fox', '{"v":1}') returning id`);
const pages: DirectedPage[] = STORY_1D.map((p) => ({ ...p, cast: [...p.cast] }));
const sb = cleanStoryboard(proposeStoryboard(pages, bible, { category: "picture-book", trim: "8.5x8.5", bible: { id: bibleId, version: bibleVersion, fingerprint: bibleRef.fingerprint } }));
const [{ v: sbVersion }] = await asUser<{ v: number }>(ALICE, "select public.approve_art_direction($1, $2, $3) v", [SESSION, JSON.stringify(sb), storyboardFingerprint(sb)]);

const page6 = store(ALICE, await picture(1344, 768, scene));
const req = (assetId: string, extra: Record<string, unknown> = {}) => ({ assetId, subject: "page:6", category: "picture-book", stage: "final", sessionId: SESSION, page: 6, layout: { trimId: "8.5x8.5", layout: "full", textPlace: "top" }, expectedRatio: "16:9", meta: { requestedSize: "4K", requestedQuality: "high", provider: "google", model: "test" }, bible: bibleRef, storyboardVersion: sbVersion, ...extra });

// ---- 1. a review is made, kept, and owner-only
const r1 = await runQualityReview(req(page6), { userId: ALICE, supabase: client(ALICE) });
const rv1 = r1.body.review as { id: string; state: string; findings: Finding[]; provenance: Record<string, unknown> };
ok(r1.status === 200 && r1.body.persisted === true && typeof rv1.id === "string", "a review of the user's own picture is made and kept", JSON.stringify(r1.body).slice(0, 300));
ok(rv1.state === "needs_review", "it needs a person (manual continuity items are open)");
ok(by(rv1.findings, "tech.size_tier")!.result === "failed", "4K asked, 1344 px delivered: never labelled 4K");
ok(by(rv1.findings, "tech.resolution")!.evidence!.ppi === 87 && by(rv1.findings, "tech.crop")!.result === "warning", "print resolution and crop on the real 8.5″ page (87 ppi, sides cropped)");
ok(Boolean(by(rv1.findings, "edit.text_zone")) && /Exactly 3 characters/.test(by(rv1.findings, "char.count")!.message) && /lit/.test(by(rv1.findings, "state.lantern")!.message), "the editorial heuristic and the checklist from the approved storyboard (3 characters, the lantern lit)");
ok((rv1.provenance.versionsChecked as { bible: boolean; storyboard: boolean }).storyboard && (rv1.provenance.versionsChecked as { bible: boolean }).bible, "the Bible and storyboard versions were read from the database, not the browser");
const bobTry = await runQualityReview(req(page6, { sessionId: null, bible: null, storyboardVersion: null }), { userId: BOB, supabase: client(BOB) });
ok(bobTry.status === 403, "someone else can't review your picture", String(bobTry.status));
ok((await asUser<{ n: number }>(BOB, "select count(*)::int n from public.image_quality_reviews"))[0].n === 0, "…and doesn't see your reviews");

// ---- 2. integrity and versions
const real = files.get(page6.replace(/^book-private\//, "book-private/"))!;
const fakeSha = "f".repeat(64);
files.set(`book-private/${ALICE}/${fakeSha}.png`, real);
ok((await runQualityReview(req(`book-private/${ALICE}/${fakeSha}.png`), { userId: ALICE, supabase: client(ALICE) })).status === 409, "bytes that don't hash to their id are not reviewed (409)");
ok((await runQualityReview(req(page6, { bible: { ...bibleRef, fingerprint: "forged" } }), { userId: ALICE, supabase: client(ALICE) })).status === 400, "a Bible fingerprint that doesn't match the approved one is refused");
ok((await runQualityReview(req(page6, { storyboardVersion: 99 }), { userId: ALICE, supabase: client(ALICE) })).status === 400, "a storyboard version that doesn't exist is refused");
ok((await runQualityReview(req(`book-private/${ALICE}/${"e".repeat(64)}.png`), { userId: ALICE, supabase: client(ALICE) })).status === 404, "a picture that isn't in storage: 404");

// ---- 3. decisions, then a fresh inspection keeps them
await asUser(ALICE, "insert into public.image_review_decisions (review_id, decision, finding_code, annotation) values ($1, 'annotate', 'char.pip.fixed.the-notched-left-ear', $2)", [rv1.id, JSON.stringify({ answer: "obscured", note: "turned away" })]);
await asUser(ALICE, "insert into public.image_review_decisions (review_id, decision, finding_code, reason) values ($1, 'override', 'edit.text_zone', 'the words go in a box')", [rv1.id]);
const again = await runQualityReview(req(page6), { userId: ALICE, supabase: client(ALICE) });
const rv2 = again.body.review as { id: string; state: string; findings: Finding[] };
ok(rv2.id === rv1.id && rv2.state === "needs_review", "re-inspecting the same picture updates the same review and keeps its state");
const notch = by(rv2.findings, "char.pip.fixed.the-notched-left-ear")!;
ok(notch.human?.answer === "obscured" && notch.result === "not_evaluated", "a person's answer survives a fresh inspection ('obscured' stays undecided)");
ok(Boolean(by(rv2.findings, "edit.text_zone")!.overridden), "an override survives a fresh inspection");
let refused = false;
try { await asUser(ALICE, "insert into public.image_review_decisions (review_id, decision) values ($1, 'approve')", [rv1.id]); } catch { refused = true; }
ok(refused, "approving with open findings and no reason is refused by the database");
await asUser(ALICE, "insert into public.image_review_decisions (review_id, decision, reason) values ($1, 'approve', 'checked every page by eye')", [rv1.id]);
const after = await runQualityReview(req(page6), { userId: ALICE, supabase: client(ALICE) });
ok((after.body.review as { state: string }).state === "approved", "an approval stays with the picture it was given to");

// ---- 4. a corrected picture: its own review, no inherited approval, linked to the previous one
const corrected = store(ALICE, await picture(1344, 768, (x, y) => { const p = scene(x, y); return y > 700 && x < 40 ? [0, 0, 0] : p; }));
const c1 = await runQualityReview(req(corrected), { userId: ALICE, supabase: client(ALICE) });
const crv = c1.body.review as { id: string; state: string; previousReviewId: string; findings: Finding[] };
ok(c1.status === 200 && crv.id !== rv1.id && crv.state === "needs_review", "a corrected picture gets its own review — the approval doesn't transfer", crv.state);
ok(crv.previousReviewId === rv1.id, "…linked to the review of the picture it replaces");
ok((await asUser<{ state: string }>(ALICE, "select state from public.image_quality_reviews where id = $1", [rv1.id]))[0].state === "approved", "the original's review is unchanged");
// a near-duplicate on another page of the same book
const dup = store(ALICE, await picture(1344, 768, (x, y) => { const p = scene(x, y); return x === 5 && y === 5 ? [0, 0, 0] : p; }));
const d1 = await runQualityReview(req(dup, { subject: "page:2", page: 2 }), { userId: ALICE, supabase: client(ALICE) });
const dupF = by((d1.body.review as { findings: Finding[] }).findings, "tech.duplicate")!;
ok(dupF.result === "warning" && /page:6/.test(dupF.message), "the same picture on another page is flagged as a near-duplicate", dupF.message);

// ---- 5. a coloring page, and a server without sql/21
const coloring = store(ALICE, await picture(1200, 1200, (x, y) => ((x > 200 && x < 214) || (x > 626 && x < 640) || (y > 200 && y < 214) || (y > 986 && y < 1000)) && x >= 200 && x < 640 && y >= 200 && y < 1000 ? [0, 0, 0] : [255, 255, 255]));
const col = await runQualityReview({ assetId: coloring, subject: "coloring:1", category: "coloring", stage: "final", layout: { trimId: "8.5x11", layout: "full", textPlace: "top" }, coloring: { age: "3-5", style: "bold-easy-coloring" } }, { userId: ALICE, supabase: client(ALICE) });
const colF = (col.body.review as { findings: Finding[] }).findings;
ok(col.status === 200 && Boolean(by(colF, "coloring.stroke_print")) && Boolean(by(colF, "coloring.color")) && !colF.some((f) => f.code.startsWith("char.")), "a coloring page gets the print-size coloring checks (no character checklist without a Bible)", colF.map((f) => f.code).join(","));
const offline = await runQualityReview(req(page6, { sessionId: null, storyboardVersion: null }), { userId: ALICE, supabase: client(ALICE, { noReviews: true }) });
ok(offline.status === 200 && offline.body.persisted === false && (offline.body.review as { state: string }).state === "needs_review", "without sql/21 the findings are still returned — persisted: false");

// ---- 6. the correction instruction (prepared text only)
const text = correctionInstruction([by(rv2.findings, "char.pip.fixed.the-notched-left-ear")!, by(rv2.findings, "state.lantern")!], "warmer light");
ok(/the notched left ear/.test(text) && /lit, glowing warm amber/.test(text) && /warmer light/.test(text) && /Change nothing else\.$/.test(text), "a correction request becomes a targeted instruction for Edit with words", text);

// ---- 7. the share links' redacted token (sql/22) is still a private reference to the viewer: it shows the placeholder
ok(tokenId(REDACTED_PRIVATE_TOKEN) === `book-private/00000000-0000-0000-0000-000000000000/${"0".repeat(64)}.png`, "the redacted token keeps the private shape, so viewers show their placeholder");
const redacted = (await pg.query<{ r: string }>(`select public.redact_private_refs('{"a":"pw-private:book-private/${ALICE}/${"a".repeat(64)}.png"}'::jsonb)->>'a' r`)).rows[0].r;
ok(redacted === REDACTED_PRIVATE_TOKEN, "the database's redaction and the app's constant are the same token");

console.log(fails ? `${fails} FAILED` : "ALL PASSED");
process.exit(fails ? 1 : 0);
