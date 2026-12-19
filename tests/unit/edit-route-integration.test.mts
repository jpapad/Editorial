// "Change it with words" by job key — server integration (Pagewright 2.0,
// phase 1A.1 follow-up). Runs the route's whole ledgered flow
// (lib/editJob.ts, what /api/edit-picture calls) against a REAL Postgres:
// PGlite with every migration (sql/00_ALL.sql), row-level security, and the
// real credit functions (consume_ai_credit / refund_ai_credit /
// record_ai_spend). Each database call runs as the signed-in user (role
// `authenticated`, auth.uid() set), in its own transaction, the way
// PostgREST runs it.
//
// Mocked, and only these: the AI provider (no network, no cost), and
// Supabase Storage (PGlite has no Storage API) — the fake enforces the same
// own-folder rule as the storage policies of sql/07 and sql/17.
//
// What this verifies is application behaviour. What the upstream provider
// does with an aborted or repeated request (whether it bills) is NOT
// verifiable here and is not claimed.
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { editSize, runLedgeredEdit, type EditJobDeps } from "../../src/lib/editJob";
import { requestHash } from "../../src/lib/imageJobs";
import type { PictureBookArtResult } from "../../src/services/aiGenerator";
let fails = 0; const ok = (c: boolean, m: string, detail = "") => { console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : "")); if (!c) fails++; };

// ---- the database: every migration, as on Supabase
const ISO = (v: string) => v.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00");
const db = new PGlite({ parsers: { 1184: ISO, 1114: ISO } }); // timestamps come back as text, like PostgREST (full precision)
await db.exec(`
  create role anon; create role authenticated;
  create schema auth;
  create table auth.users (id uuid primary key, email text, created_at timestamptz default now(), last_sign_in_at timestamptz, email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to authenticated, anon;
`);
await db.exec(fs.readFileSync(new URL("../../sql/00_ALL.sql", import.meta.url), "utf8"));
const ADMIN = "11111111-1111-4111-8111-111111111111";
const ALICE = "22222222-2222-4222-8222-222222222222";
const BOB = "33333333-3333-4333-8333-333333333333";
const CAROL = "44444444-4444-4444-8444-444444444444";
await db.exec(`insert into auth.users (id, email) values ('${ADMIN}', 'a@x'), ('${ALICE}', 'alice@x'), ('${BOB}', 'bob@x'), ('${CAROL}', 'carol@x'); insert into public.app_admins values ('${ADMIN}');`);

/** One statement as a user, in its own transaction (PGlite runs one transaction at a time, so concurrent requests interleave between statements, like separate PostgREST calls). */
async function asUser<T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true);`);
    return (await tx.query<T>(sql, params)).rows;
  });
}
const pgError = (e: unknown) => ({ message: (e as Error).message, code: (e as { code?: string }).code });

// ---- a supabase-js-shaped client over that database (only what the flow uses)
type Filter = { sql: string; value: unknown };
class Query {
  private op: "select" | "insert" | "update" = "select";
  private cols = "*";
  private row: Record<string, unknown> = {};
  private filters: Filter[] = [];
  private returning: string | null = null;
  constructor(private uid: string, private table: string) {}
  select(cols: string) {
    if (this.op === "update" || this.op === "insert") this.returning = cols;
    else this.cols = cols;
    return this;
  }
  insert(row: Record<string, unknown>) { this.op = "insert"; this.row = row; return this; }
  update(row: Record<string, unknown>) { this.op = "update"; this.row = row; return this; }
  eq(col: string, value: unknown) { this.filters.push({ sql: `${col} = $`, value }); return this; }
  in(col: string, values: unknown[]) { this.filters.push({ sql: `${col} = any($)`, value: values }); return this; }
  maybeSingle() { return this.run(true); }
  then<R>(f: (v: { data: unknown; error: { message: string; code?: string } | null }) => R, r?: (e: unknown) => R) { return this.run(false).then(f, r); }
  private async run(single: boolean) {
    const params: unknown[] = [];
    const val = (v: unknown) => { params.push(v !== null && typeof v === "object" && !Array.isArray(v) ? JSON.stringify(v) : v); return `$${params.length}`; };
    let sql: string;
    if (this.op === "insert") {
      const keys = Object.keys(this.row);
      sql = `insert into public.${this.table} (${keys.join(", ")}) values (${keys.map((k) => val(this.row[k])).join(", ")})`;
    } else if (this.op === "update") {
      sql = `update public.${this.table} set ${Object.keys(this.row).map((k) => `${k} = ${val(this.row[k])}`).join(", ")}`;
    } else sql = `select ${this.cols} from public.${this.table}`;
    if (this.filters.length && this.op !== "insert") sql += ` where ${this.filters.map((f) => f.sql.replace("$", val(f.value))).join(" and ")}`;
    if (this.op === "update" && this.returning) sql += ` returning ${this.returning}`;
    try {
      const rows = await asUser(this.uid, sql, params);
      return { data: single ? (rows[0] ?? null) : this.op === "select" || this.returning ? rows : null, error: null };
    } catch (e) {
      return { data: null, error: pgError(e) };
    }
  }
}

/** Storage stand-in with the policies' rule: a user reaches only `<bucket>/<their id>/…`; book-images is public, book-private is signed links only. */
const files = new Map<string, Buffer>();
function storageFor(uid: string | null) {
  const mine = (path: string) => uid !== null && path.split("/")[0] === uid;
  return {
    from: (bucket: string) => ({
      upload: async (path: string, body: Blob | Buffer) => {
        if (!mine(path)) return { data: null, error: { message: "new row violates row-level security policy" } };
        files.set(`${bucket}/${path}`, Buffer.from(body as Buffer));
        return { data: {}, error: null };
      },
      download: async (path: string) => {
        const f = files.get(`${bucket}/${path}`);
        if (!f || (bucket === "book-private" && !mine(path))) return { data: null, error: { message: "Object not found" } };
        return { data: new Blob([new Uint8Array(f)]), error: null };
      },
      getPublicUrl: (path: string) => ({ data: { publicUrl: `https://test.supabase.co/storage/v1/object/public/${bucket}/${path}` } }),
      createSignedUrl: async (path: string) =>
        mine(path) && files.has(`${bucket}/${path}`) ? { data: { signedUrl: `https://test.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=${Math.random().toString(36).slice(2)}` }, error: null } : { data: null, error: { message: "Object not found" } },
    }),
  };
}

function client(uid: string | null): EditJobDeps["supabase"] {
  return {
    auth: { getUser: async () => ({ data: { user: uid ? { id: uid } : null } }) },
    from: ((table: string) => new Query(uid ?? "00000000-0000-0000-0000-000000000000", table)) as unknown as EditJobDeps["supabase"]["from"],
    rpc: (fn: string, args: Record<string, unknown> = {}) => {
      const keys = Object.keys(args);
      return asUser<{ r: unknown }>(uid!, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) r`, keys.map((k) => args[k])).then(
        (rows) => ({ data: rows[0]?.r ?? null, error: null }),
        (e) => ({ data: null, error: pgError(e) })
      );
    },
    storage: storageFor(uid),
  } as EditJobDeps["supabase"];
}

// ---- the provider, mocked
function png(w: number, h: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write("IHDR", 12, "latin1"); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}
const provider = { calls: 0, fail: false, delayMs: 0, lastOptions: null as Parameters<EditJobDeps["edit"]>[2] | null };
const edit: EditJobDeps["edit"] = async (_picture, instruction, options) => {
  provider.calls++;
  provider.lastOptions = options;
  if (provider.delayMs) await new Promise((r) => setTimeout(r, provider.delayMs));
  if (provider.fail) throw new Error("Google (gemini-2.5-flash-image) failed (HTTP 500)");
  const result: PictureBookArtResult = { dataUri: `data:image/png;base64,${png(1200, 900).toString("base64")}`, width: 1200, height: 900, provider: "google", model: "gemini-2.5-flash-image", spend: { model: "gemini-2.5-flash-image", kind: "image", inputTokens: 300 + instruction.length, outputTokens: 1290, costUsd: 0.0388 } };
  return result;
};
const deps = (uid: string | null): EditJobDeps => ({ supabase: client(uid), edit, googleReady: async () => true });
const source = `data:image/png;base64,${png(800, 600).toString("base64")}`;
const req = (instruction = "put a hat on the cat") => ({ instruction, ratio: "4:3", style: "color" as const, quality: "draft" as const });
const run = (uid: string | null, key: string, body: Record<string, unknown> = { image: source }, instruction?: string) => runLedgeredEdit(deps(uid), body, key, req(instruction));
const used = async (uid: string) => (await asUser<{ r: { used: number } }>(uid, "select public.my_ai_usage() r"))[0].r.used;
const job = async (uid: string, key: string) => (await asUser<{ status: string; request_hash: string | null }>(uid, "select status, request_hash from public.ai_image_jobs where job_key = $1", [key]))[0];

// ---- 1. who is asking
provider.calls = 0;
const anon = await run(null, "s:edit:p0:0");
ok(anon.status === 401 && provider.calls === 0, "signed out: 401, nothing drawn");

// ---- 2. a first request, then the same request again
const K1 = "s1:edit:p0:0";
const a1 = await run(ALICE, K1);
const afterFirst = await used(ALICE);
ok(a1.status === 200 && provider.calls === 1 && afterFirst === 1, "the first request draws once and uses one credit", JSON.stringify({ status: a1.status, calls: provider.calls, afterFirst }));
const asset = a1.body.asset as { id: string; url: string; private: boolean };
ok(asset.id.startsWith(`book-images/${ALICE}/`) && files.has(asset.id) && !asset.private && a1.body.width === 1200 && (a1.body.meta as { costUsd: number }).costUsd === 0.0388, "the picture is stored in the user's own folder, with measured size and cost", asset.id);
ok((await job(ALICE, K1)).status === "done" && Boolean((await job(ALICE, K1)).request_hash), "the ledger row is done, with the request's hash");
const spend = (await db.query<{ n: number; usd: string }>(`select count(*)::int n, sum(cost_usd)::text usd from public.ai_spend where user_id = '${ALICE}'`)).rows[0];
ok(spend.n === 1, "the provider cost is recorded once against the credit", JSON.stringify(spend));
const a2 = await run(ALICE, K1);
ok(a2.status === 200 && a2.body.replayed === true && (a2.body.asset as { id: string }).id === asset.id && provider.calls === 1 && (await used(ALICE)) === afterFirst, "the same key and request again: replayed — no new drawing, no new credit");

// ---- 3. the same key for something else
const a3 = await run(ALICE, K1, { image: source }, "remove the cat");
ok(a3.status === 412 && a3.body.conflict === true && provider.calls === 1 && (await used(ALICE)) === afterFirst, "the same key with a different instruction: 412, nothing drawn or charged");

// ---- 4. ownership: another user, the same key; someone else's picture
const b1 = await run(BOB, K1);
ok(b1.status === 200 && b1.body.replayed !== true && provider.calls === 2 && (await used(BOB)) === 1 && (await used(ALICE)) === afterFirst, "the same key in another account is that account's own job (and credit)");
ok((await asUser<{ n: number }>(BOB, "select count(*)::int n from public.ai_image_jobs where user_id <> auth.uid()"))[0].n === 0, "a user can't see anyone else's ledger rows");
const privId = `book-private/${ALICE}/${"a".repeat(64)}.png`;
files.set(privId, png(640, 480));
const steal = await run(BOB, "s2:edit:p0:0", { imageAsset: privId });
ok(steal.status === 400 && provider.calls === 2 && (await used(BOB)) === 1, "another user's private picture can't be used — 400, nothing drawn or charged", JSON.stringify(steal));
const stealPublic = await run(BOB, "s2:edit:p0:1", { imageAsset: asset.id });
ok(stealPublic.status === 400 && provider.calls === 2, "nor their public one, by id");

// ---- 5. private in, private out; a replay re-signs
const p1 = await run(ALICE, "s3:edit:p1:0", { imageAsset: privId });
const pAsset = p1.body.asset as { id: string; url: string; private: boolean };
ok(p1.status === 200 && pAsset.private && pAsset.id.startsWith(`book-private/${ALICE}/`) && pAsset.url.includes("/object/sign/"), "a change of a private picture is stored privately and answered with a signed link", JSON.stringify(pAsset));
const p2 = await run(ALICE, "s3:edit:p1:0", { imageAsset: privId });
ok(p2.body.replayed === true && (p2.body.src as string) !== (p1.body.src as string) && (p2.body.src as string).includes("/object/sign/"), "its replay hands back a fresh signed link");

// ---- 6. two requests at once with the same key
const callsBefore = provider.calls;
const usedBefore = await used(CAROL);
provider.delayMs = 150;
const [c1, c2] = await Promise.all([run(CAROL, "s4:edit:p0:0"), run(CAROL, "s4:edit:p0:0")]);
provider.delayMs = 0;
const statuses = [c1.status, c2.status].sort().join();
ok(statuses === "200,409" && provider.calls === callsBefore + 1 && (await used(CAROL)) === usedBefore + 1, "two requests at once with one key: one draws (one credit), the other is told it's busy", JSON.stringify({ statuses, calls: provider.calls - callsBefore, credits: (await used(CAROL)) - usedBefore }));

// ---- 7. failure, then recovery with the same key
// (Phase 1E.1: the provider's HTTP 500 leaves the outcome UNKNOWN — it may have drawn and billed — so the same
// key is drawn again only with the user's explicit authorization; a refusal such as a 429 needs none.)
const K5 = "s5:edit:p0:0";
const u5 = await used(CAROL);
provider.fail = true;
const f1 = await run(CAROL, K5);
provider.fail = false;
ok(f1.status === 502 && f1.body.refunded === 1 && (await used(CAROL)) === u5 && (await job(CAROL, K5)).status === "failed", "a provider failure: 502, the credit refunded, the job marked failed", JSON.stringify({ s: f1.status, net: (await used(CAROL)) - u5 }));
ok((f1.body.failure as { outcome?: string })?.outcome === "unknown" && f1.body.providerBilling === "possible", "…with its outcome recorded as unknown and provider billing 'possible' (the app credit refund says nothing about the provider)", JSON.stringify(f1.body));
const callsF = provider.calls;
const f1b = await run(CAROL, K5);
ok(f1b.status === 428 && f1b.body.authorize === true && provider.calls === callsF && (await used(CAROL)) === u5, "retrying it without authorization: 428, nothing drawn, no credit", JSON.stringify({ s: f1b.status }));
const f2 = await run(CAROL, K5, { image: source, retry: "authorized" });
ok(f2.status === 200 && (await job(CAROL, K5)).status === "done" && (await used(CAROL)) === u5 + 1, "retrying the failed key with the user's authorization draws it (one credit in all)");
{
  // A refusal (the provider's 429: nothing was drawn) is retried with the same key without asking.
  const K5r = "s5r:edit:p0:0";
  const u5r = await used(CAROL);
  const refusing: EditJobDeps["edit"] = async () => { provider.calls++; throw Object.assign(new Error("Google (gemini-2.5-flash-image) failed (HTTP 429): quota reached — try again later."), { status: 429 }); };
  const r429 = await runLedgeredEdit({ ...deps(CAROL), edit: refusing }, { image: source }, K5r, req());
  ok(r429.status === 502 && (r429.body.failure as { kind?: string })?.kind === "rate_limited" && r429.body.providerBilling === "not_expected", "a provider 429 is recorded as a refusal (billing not expected)", JSON.stringify(r429.body));
  const again = await run(CAROL, K5r);
  ok(again.status === 200 && (await used(CAROL)) === u5r + 1, "…and the same key is drawn again without asking (one credit in all)");
}

// ---- 8. two (authorized) retries of a failed job at once: compare-and-set lets one through
const K6 = "s6:edit:p0:0";
provider.fail = true;
await run(CAROL, K6);
provider.fail = false;
const u6 = await used(CAROL);
const before6 = provider.calls;
provider.delayMs = 150;
const [r1, r2] = await Promise.all([run(CAROL, K6, { image: source, retry: "authorized" }), run(CAROL, K6, { image: source, retry: "authorized" })]);
provider.delayMs = 0;
ok([r1.status, r2.status].sort().join() === "200,409" && provider.calls === before6 + 1 && (await used(CAROL)) === u6 + 1, "two retries of a failed job at once: only one draws", JSON.stringify([r1.status, r2.status, provider.calls - before6]));

// ---- 9. out of credits: refused before the provider, the key can be retried later
await asUser(ADMIN, `select public.admin_set_ai_limit('${BOB}', 1)`);
const before9 = provider.calls;
const n1 = await run(BOB, "s7:edit:p0:0");
ok(n1.status === 429 && provider.calls === before9 && (await job(BOB, "s7:edit:p0:0")).status === "failed", "no credits left: 429 before any provider call; the job is left retryable", JSON.stringify(n1.body));
await asUser(ADMIN, `select public.admin_set_ai_limit('${BOB}', 20)`);
const n2 = await run(BOB, "s7:edit:p0:0");
ok(n2.status === 200 && provider.calls === before9 + 1, "after the limit is raised, the same key draws");

// ---- 10. an explicit Pro size (Pagewright 2.0 phase 1D.2): "2K" only, checked before anything is charged
const bad = (b: Record<string, unknown>, q: "draft" | "print" = "print") => "error" in editSize(b, q);
ok(JSON.stringify(editSize({ jobKey: "k:edit:p0:0" }, "print")) === "{}" && JSON.stringify(editSize({}, "draft")) === "{}", "no size: the default, nothing added to the request");
ok(JSON.stringify(editSize({ jobKey: "k:edit:p0:0", size: "2K" }, "print")) === JSON.stringify({ size: "2K" }), "size 2K with a jobKey on a print edit is accepted");
ok(["4K", "1K", "2k", "2048", 2, null, "", { s: "2K" }].every((size) => bad({ jobKey: "k:edit:p0:0", size })), "any other size value is refused (4K, 1K, 2k, numbers, null, objects)");
ok(bad({ size: "2K" }), "size without a jobKey (the plain, inline path) is refused");
ok(bad({ jobKey: "k:edit:p0:0", size: "2K" }, "draft"), "size on a draft (Flash) edit is refused: Flash has no size choice");

// the request fingerprint without a size is exactly the one before 1D.2
const sourceData = Buffer.from(source.split(",")[1], "base64");
ok((await job(ALICE, K1)).request_hash === requestHash(["edit", req(), requestHash([sourceData.toString("base64")])]), "a request without size keeps its earlier fingerprint (older ledger rows still replay)");

const proReq = { ...req("give the fox a notched ear"), quality: "print" as const };
await asUser(ADMIN, `select public.admin_set_ai_limit('${CAROL}', 100)`);
const K10 = "s10:edit:p0:0";
const u10 = await used(CAROL), c10 = provider.calls;
const s1 = await runLedgeredEdit(deps(CAROL), { image: source }, K10, { ...proReq, size: "2K" });
ok(s1.status === 200 && provider.calls === c10 + 1 && provider.lastOptions?.size === "2K" && provider.lastOptions?.quality === "print" && (await used(CAROL)) === u10 + 1, "a 2K edit reaches the provider asking for 2K, one credit", JSON.stringify({ s: s1.status, o: provider.lastOptions }));
ok((await job(CAROL, K10)).request_hash === requestHash(["edit", { ...proReq, size: "2K" }, requestHash([sourceData.toString("base64")])]) && (await job(CAROL, K10)).request_hash !== requestHash(["edit", proReq, requestHash([sourceData.toString("base64")])]), "the asked size is part of the request fingerprint");
const s2 = await runLedgeredEdit(deps(CAROL), { image: source }, K10, proReq);
ok(s2.status === 412 && s2.body.conflict === true && provider.calls === c10 + 1 && (await used(CAROL)) === u10 + 1, "the same key without the size (i.e. 4K): 412 before the provider, nothing charged", JSON.stringify(s2.body));
const s3 = await runLedgeredEdit(deps(CAROL), { image: source }, K10, { ...proReq, size: "2K" });
ok(s3.status === 200 && s3.body.replayed === true && provider.calls === c10 + 1 && (await used(CAROL)) === u10 + 1, "the same key and size again: replayed, no new drawing or credit");
const c11 = provider.calls;
const s4 = await runLedgeredEdit(deps(CAROL), { image: source }, "s11:edit:p0:0", proReq);
ok(s4.status === 200 && provider.calls === c11 + 1 && provider.lastOptions?.size === undefined, "without a size the provider gets no size (its default applies, unchanged)");

console.log("\nVerified here: application behaviour (auth, RLS ownership, ledger, credits, storage rule).");
console.log("Not verifiable here: whether the upstream provider bills a request the app abandoned or repeated.");
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
