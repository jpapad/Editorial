// Pagewright LIVE visual benchmark runner (owner-authorized, paid; see
// docs/pagewright-2/live-benchmark-report.md). It drives the REAL route
// (/api/picture-book-art on the staging Next server) exactly as the studio
// does: the same request bodies, keys, sheets, Bible and storyboard version.
// It arms the live gate (tests/staging/live-gate.mjs) for exactly one
// provider request per planned call.
//
//   node node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.json tests/staging/live-benchmark.mts plan|refs|scenes
//
// plan   prints the execution manifest. It makes no calls and writes nothing.
// refs   sets up the Bible, the storyboard and the 3 model sheets, then STOPS
//        for the reference quality gate.
// scenes runs the 12 matched drafts (directed and legacy, interleaved per
//        scene) and the 2 Pro finals. The sheets come from refs.
// resheet (phase 1D.1) approves the corrected canon (owned rules) as a new
//        version of the same Bible, then draws ONLY Pip's and Moss's sheets
//        again: 2 calls. Wren, scenes and finals are not drawn.
// No retries: a failed call is recorded and never repeated.
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import fs from "node:fs";
import path from "node:path";
import { API, ANON, users } from "./lib.mjs";
import { bibleFingerprint, freezeBible, type BibleSnapshot } from "../../src/lib/visualBible";
import { approveClean, blocking, compositionGeometry, continuityReport, proposeStoryboard, readyToApprove, storyboardFingerprint, type DirectedPage, type Storyboard } from "../../src/lib/artDirection";
import { presetById, snapshotOf } from "../../src/lib/styleLibrary";
import { STORY_1D } from "../unit/fixtures/fox-bible";
import { createHash } from "node:crypto";
import { LOOKS, LOOKS_V4, liveBible, liveBibleV3, liveBibleV4, PIP_EDIT_INSTRUCTION } from "./live-benchmark-fixture";

const APP = "http://127.0.0.1:3001";
const GATE = "http://127.0.0.1:4598";
const OUT = process.env.PW_BENCH_DIR || path.join(process.cwd(), "docs", "pagewright-2", "benchmark", "live");
const STATE = path.join(OUT, "state.json");
const phase = process.argv[2];
// The resheet phase (1D.1) reads the original state but writes only to its own folder: the original evidence is not touched.
const RESHEET_DIR = process.env.PW_RESHEET_DIR || path.join(process.cwd(), "docs", "pagewright-2", "benchmark", "phase-1d1", "live");
// The pipfix phase (1D.2) likewise reads the earlier states and writes only to its own folder.
const PIPFIX_DIR = process.env.PW_PIPFIX_DIR || path.join(process.cwd(), "docs", "pagewright-2", "benchmark", "phase-1d2", "live");
// The final phase (the remaining 14 calls, after the owner approved the references) writes only to its own folder too.
const FINAL_DIR = process.env.PW_FINAL_DIR || path.join(process.cwd(), "docs", "pagewright-2", "benchmark", "final", "live");
// The resume phase (the owner's 7 authorized remaining requests) writes only to its own folder: earlier logs stay as they are.
const RESUME_DIR = process.env.PW_RESUME_DIR || path.join(process.cwd(), "docs", "pagewright-2", "benchmark", "final", "resume");
const RESULTS = path.join(phase === "resheet" ? RESHEET_DIR : phase === "pipfix" ? PIPFIX_DIR : phase === "final" ? FINAL_DIR : phase === "resume" ? RESUME_DIR : OUT, "results.jsonl");
if (!["plan", "refs", "scenes", "resheet", "pipfix", "final", "resume"].includes(phase ?? "")) {
  console.error("usage: live-benchmark.mts plan|refs|scenes|resheet|pipfix|final|resume");
  process.exit(2);
}

// ---- the benchmark's fixed inputs
const TRIM = "8.5x8.5";
const AGE = "3-5" as const;
const STYLE = "magical-watercolor";
const FLASH = "gemini-2.5-flash-image", PRO = "gemini-3-pro-image";
/** Conservative upper bounds per call (list prices, 2026-12-18): Flash 1,290 image tokens ($0.0387) + prompt and reference input; Pro 4K 2,000 image tokens ($0.24) + up to 2,000 thinking tokens ($0.024) + ≤ 6 input images × 560 and the prompt ($0.02). */
const UPPER = { [FLASH]: 0.045, [PRO]: 0.3 } as const;
/**
 * Phase 1D.2: one Pro edit at 2K (list prices checked 2026-12-19): 1,120 image tokens × $120/M = $0.1344, plus ≤ 2,060 input
 * tokens (one 560-token picture and the prompt) × $2/M = $0.0041, plus ≤ 2,000 thinking tokens × $12/M = $0.024: $0.1625 → $0.17.
 */
const UPPER_PRO_2K = 0.17;
const FINALS = [2, 6];

const pages: DirectedPage[] = STORY_1D.map((p) => ({ ...p, cast: [...p.cast] }));
const look = { style: STYLE, palette: "", age: AGE, styleSpec: snapshotOf(presetById(STYLE)!, {}) };
const ratioOf = (sb: Storyboard, n: number) => compositionGeometry(TRIM, sb.scenes[n - 1].frame.layout, sb.scenes[n - 1].frame.textPlace, sb.scenes[n - 1].composition).ratio;

type Call = { id: string; step: string; model: string; purpose: string; kind: "sheet" | "page" | "final" | "edit"; arm?: "new" | "legacy"; scene?: number; ratio: string; size: string };
function manifest(sb: Storyboard | null): Call[] {
  const r = (n: number) => (sb ? ratioOf(sb, n) : n === 4 ? "16:9" : "1:1");
  const calls: Call[] = ["pip", "moss", "wren"].map((id, k) => ({ id: `R${k + 1}-sheet-${id}`, step: "reference", model: FLASH, purpose: `${LOOKS[id].name}'s model sheet (Bible canon), the reference for every page they are on`, kind: "sheet", ratio: "3:2", size: "Flash ~1K" }));
  for (let n = 1; n <= 6; n++) {
    calls.push({ id: `N${n}-directed`, step: "scene", model: FLASH, purpose: `scene ${n}: new workflow (Bible v1 + approved storyboard)`, kind: "page", arm: "new", scene: n, ratio: r(n), size: "Flash ~1K" });
    calls.push({ id: `L${n}-legacy`, step: "scene", model: FLASH, purpose: `scene ${n}: legacy workflow (cast words + the same sheets)`, kind: "page", arm: "legacy", scene: n, ratio: r(n), size: "Flash ~1K" });
  }
  for (const n of FINALS) calls.push({ id: `F${n}-final`, step: "final", model: PRO, purpose: `scene ${n}: Pro 4K final repainted over N${n} (Fast vs Professional)`, kind: "final", arm: "new", scene: n, ratio: r(n), size: "Pro 4K requested" });
  return calls;
}

if (phase === "plan") {
  let cum = 0;
  console.log("id | model | kind | ratio | size | upper $ | cumulative upper $ | purpose");
  for (const c of manifest(null)) {
    cum += UPPER[c.model as keyof typeof UPPER];
    console.log(`${c.id} | ${c.model} | ${c.kind} | ${c.ratio} | ${c.size} | ${UPPER[c.model as keyof typeof UPPER].toFixed(3)} | ${cum.toFixed(3)} | ${c.purpose}`);
  }
  console.log(`TOTAL ${manifest(null).length} calls · upper bound $${cum.toFixed(3)}`);
  process.exit(0);
}

// ---- staging helpers
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(API)) {
  console.error("STAGING GUARD: loopback API required (source sb-env.sh)");
  process.exit(2);
}
const USERS = users() as Record<string, { email: string; password: string }>;
const WHO = process.env.PW_BENCH_USER || "alice";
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
const gate = async (p: string, body?: unknown) => {
  const r = await fetch(`${GATE}/__gate/${p}`, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

interface State { run: string; user: string; bible: BibleSnapshot; session: string; storyboard: { version: number; fingerprint: string; content: Storyboard }; sheets: Record<string, string>; drafts: Record<string, string> }
const cookie = await cookieFor(WHO);
const db = await sbClient(WHO);

let last = 0;
/** One planned call: arm exactly one slot, call the real route, disarm, record. Never retried. */
async function run(call: Call, body: Record<string, unknown>, opts: { route?: string; upper?: number; arm?: Record<string, unknown>; paceMs?: number } = {}) {
  const wait = (opts.paceMs ?? 8_000) - (Date.now() - last); // the route's own 10-a-minute limit, or the caller's pacing
  if (wait > 0) await sleep(wait);
  const armed = await gate("arm", { callId: call.id.replace(/[^A-Za-z0-9_-]/g, ""), model: call.model, upperUsd: opts.upper ?? UPPER[call.model as keyof typeof UPPER], ...opts.arm });
  if (armed.status !== 200) {
    console.log(`STOP before ${call.id}: the gate refused to arm: ${JSON.stringify(armed.body)}`);
    return { stop: true as const };
  }
  const before = (await gate("state")).body.calls as number;
  const t0 = Date.now();
  type Answer = { asset?: { id: string; private?: boolean }; meta?: { model: string; width: number; height: number; costUsd: number; requestedSize?: string }; error?: string };
  let status = 0, answer: Answer = {};
  try {
    const r = await fetch(`${APP}${opts.route ?? "/api/picture-book-art"}`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body), signal: AbortSignal.timeout(300_000) });
    status = r.status;
    answer = (await r.json().catch(() => ({}))) as Answer;
  } catch (err) {
    answer = { error: err instanceof Error ? err.message : String(err) };
  }
  last = Date.now();
  await gate("disarm", {});
  const after = (await gate("state")).body.calls as number;
  const rec = { id: call.id, kind: call.kind, arm: call.arm ?? null, scene: call.scene ?? null, model: call.model, ratio: body.ratio, jobKey: body.jobKey, httpStatus: status, routeMs: Date.now() - t0, providerRequests: after - before, asset: answer.asset ? { id: answer.asset.id, private: answer.asset.private } : null, meta: answer.meta ?? null, error: answer.error ?? null };
  fs.appendFileSync(RESULTS, JSON.stringify(rec) + "\n");
  console.log(`${call.id}: HTTP ${status} · provider requests ${after - before} · ${rec.routeMs} ms · ${answer.meta ? `${answer.meta.model} ${answer.meta.width}×${answer.meta.height} ~$${answer.meta.costUsd}` : answer.error ?? ""}`);
  return { stop: false as const, ok: status === 200 && Boolean(answer.asset?.id), asset: answer.asset?.id as string | undefined };
}

const sheetsFor = (s: State, cast: readonly string[]) => cast.filter((id) => s.sheets[id]).map((id) => ({ castId: id, asset: s.sheets[id] }));
const castOf = (cast: readonly string[]) => cast.map((id) => ({ id, ...LOOKS[id] }));

if (phase === "refs") {
  if (fs.existsSync(STATE)) {
    console.error(`refs already ran (${STATE}); nothing is redrawn automatically`);
    process.exit(1);
  }
  const RUN = `lb${Date.now().toString(36)}`;
  const content = liveBible();
  const { data: row, error } = await db.from("visual_bibles").insert({ name: content.name, draft: content }).select("id").single();
  if (error) throw new Error(error.message);
  const bibleId = (row as { id: string }).id;
  const v = await db.rpc("approve_visual_bible", { target: bibleId, content, content_fingerprint: bibleFingerprint(content) });
  if (v.error) throw new Error(v.error.message);
  const bible = freezeBible(bibleId, Number(v.data), content);
  const { data: ses, error: se } = await db.from("picture_book_sessions").insert({ title: "Live benchmark: Pip's lantern", state: { v: 1, step: "story" } }).select("id").single();
  if (se) throw new Error(se.message);
  const session = (ses as { id: string }).id;
  const proposed = proposeStoryboard(pages, content, { category: "picture-book", trim: TRIM, age: AGE, bible: { id: bibleId, version: bible.version, fingerprint: bible.fingerprint } });
  const castIds = ["pip", "moss", "wren"];
  const issues = continuityReport({ storyboard: proposed, bible: content, pages, cast: castIds, sheets: new Set(castIds) });
  const approved = approveClean(proposed, issues);
  if (blocking(issues).length || !readyToApprove(approved, continuityReport({ storyboard: approved, bible: content, pages, cast: castIds, sheets: new Set(castIds) }))) {
    console.log("STOP: the storyboard can't be approved cleanly", JSON.stringify(blocking(issues)));
    process.exit(1);
  }
  const a = await db.rpc("approve_art_direction", { target: session, content: approved, content_fingerprint: storyboardFingerprint(approved) });
  if (a.error) throw new Error(a.error.message);
  const state: State = { run: RUN, user: WHO, bible, session, storyboard: { version: Number(a.data), fingerprint: storyboardFingerprint(approved), content: approved }, sheets: {}, drafts: {} };
  fs.writeFileSync(STATE, JSON.stringify(state, null, 1) + "\n");
  console.log(`Bible ${bibleId} v${bible.version} (${bible.fingerprint}) · storyboard v${state.storyboard.version} (${state.storyboard.fingerprint}) · session ${session}`);
  for (const call of manifest(approved).filter((c) => c.kind === "sheet")) {
    const id = call.id.split("-").pop()!;
    const r = await run(call, { kind: "sheet", jobKey: `${RUN}:sheet:${id}:0`, member: { id, ...LOOKS[id] }, ratio: "3:2", ...look, bible });
    if (r.stop) break;
    if (r.ok && r.asset) state.sheets[id] = r.asset;
    fs.writeFileSync(STATE, JSON.stringify(state, null, 1) + "\n");
  }
  console.log(`\nREFERENCE GATE: ${Object.keys(state.sheets).length}/3 sheets drawn. Review them before 'scenes'.`);
  console.log(JSON.stringify((await gate("state")).body));
  process.exit(0);
}

if (phase === "final") {
  // The remaining planned calls (6 scenes × new/legacy on Flash, then 2 Pro 4K finals), with the owner-approved references
  // (Pip R1c, Moss R2b, Wren R3) and the final identity (Bible v4). No sheet is drawn. Writes only to FINAL_DIR.
  fs.mkdirSync(FINAL_DIR, { recursive: true });
  const STATE_F = path.join(FINAL_DIR, "state-final.json");
  const NEW_CAP = 1.5, TOTAL_CAP = 3.0;
  const s0 = JSON.parse(fs.readFileSync(STATE, "utf8")) as State;
  const r1 = JSON.parse(fs.readFileSync(path.join(RESHEET_DIR, "state-1d1.json"), "utf8")) as { sheets: Record<string, string> };
  const r2 = JSON.parse(fs.readFileSync(path.join(PIPFIX_DIR, "state-1d2.json"), "utf8")) as { bible: { bibleId: string; version: number; fingerprint: string }; result: string | null };
  const sheets: Record<string, string> = { pip: r2.result ?? "", moss: r1.sheets.moss, wren: s0.sheets.wren };
  const live = !process.env.PW_BENCH_DIR;

  // 1. the approved references: present, content-addressed, and (live) the very files the owner approved
  const approvals = JSON.parse(fs.readFileSync(path.join(process.cwd(), "docs", "pagewright-2", "benchmark", "reference-approvals.json"), "utf8")) as { references: { character: string; sha256_16: string; status: string; file: string }[] };
  const approvedShas: Record<string, string> = Object.fromEntries(approvals.references.filter((r) => r.status === "approved").map((r) => [r.character, r.sha256_16]));
  const refCheck: Record<string, unknown>[] = [];
  for (const [id, asset] of Object.entries(sheets)) {
    const [bucket, ...rest] = asset.split("/");
    const url = db.storage.from(bucket).getPublicUrl(rest.join("/")).data.publicUrl;
    const res = await fetch(url, { cache: "no-store" }).catch(() => null);
    const bytes = res?.ok ? Buffer.from(await res.arrayBuffer()) : null;
    const sha = bytes ? createHash("sha256").update(bytes).digest("hex") : null;
    const named = rest[rest.length - 1].replace(/\.[a-z]+$/, "");
    const okNamed = sha === named;
    const okApproved = !live || (approvedShas[id] !== undefined && sha?.startsWith(approvedShas[id]));
    refCheck.push({ id, asset, bytes: bytes?.length ?? 0, sha16: sha?.slice(0, 16) ?? null, contentAddressed: okNamed, approved: live ? okApproved : "not checked (rehearsal assets)" });
    if (!bytes || !okNamed || !okApproved) {
      console.log(`STOP: reference for ${id} failed verification`, JSON.stringify(refCheck[refCheck.length - 1]));
      process.exit(1);
    }
  }
  if (live && Object.keys(approvedShas).sort().join() !== "moss,pip,wren") {
    console.log("STOP: the approval manifest doesn't approve exactly Pip, Moss and Wren", JSON.stringify(approvedShas));
    process.exit(1);
  }

  // 2. the final identity and a storyboard approved against it (resumable: an existing state is reused, never re-approved)
  let sf: State & { references: typeof refCheck; previousStoryboard: { version: number; fingerprint: string } };
  if (fs.existsSync(STATE_F)) {
    sf = JSON.parse(fs.readFileSync(STATE_F, "utf8"));
    console.log(`resuming ${STATE_F}: Bible v${sf.bible.version}, storyboard v${sf.storyboard.version}`);
  } else {
    const content = liveBibleV4();
    const v = await db.rpc("approve_visual_bible", { target: r2.bible.bibleId, content, content_fingerprint: bibleFingerprint(content) });
    if (v.error) throw new Error(v.error.message);
    const bible = freezeBible(r2.bible.bibleId, Number(v.data), content);
    const proposed = proposeStoryboard(pages, content, { category: "picture-book", trim: TRIM, age: AGE, bible: { id: bible.bibleId, version: bible.version, fingerprint: bible.fingerprint } });
    const castIds = ["pip", "moss", "wren"];
    const issues = continuityReport({ storyboard: proposed, bible: content, pages, cast: castIds, sheets: new Set(castIds) });
    const approved = approveClean(proposed, issues);
    if (blocking(issues).length || !readyToApprove(approved, continuityReport({ storyboard: approved, bible: content, pages, cast: castIds, sheets: new Set(castIds) }))) {
      console.log("STOP: the storyboard can't be approved cleanly", JSON.stringify(blocking(issues)));
      process.exit(1);
    }
    const a = await db.rpc("approve_art_direction", { target: s0.session, content: approved, content_fingerprint: storyboardFingerprint(approved) });
    if (a.error) throw new Error(a.error.message);
    sf = { run: `${s0.run}f`, user: WHO, bible, session: s0.session, storyboard: { version: Number(a.data), fingerprint: storyboardFingerprint(approved), content: approved }, sheets, drafts: {}, references: refCheck, previousStoryboard: { version: s0.storyboard.version, fingerprint: s0.storyboard.fingerprint } };
    fs.writeFileSync(STATE_F, JSON.stringify(sf, null, 1) + "\n");
  }
  const sb = sf.storyboard.content;
  const sameScenes = JSON.stringify(sb.scenes) === JSON.stringify(s0.storyboard.content.scenes);
  console.log(`Bible ${sf.bible.bibleId} v${sf.bible.version} (${sf.bible.fingerprint}) · storyboard v${sf.storyboard.version} (${sf.storyboard.fingerprint}); scenes ${sameScenes ? "identical to" : "DIFFER from"} the original storyboard v${s0.storyboard.version}`);

  // 3. the execution manifest and the budget, checked before anything is armed
  const calls = manifest(sb).filter((c) => c.kind !== "sheet");
  const inputsOf = (c: Call) => pages[c.scene! - 1].cast.length + (c.kind === "final" ? 1 : 0);
  const upperOf = (c: Call) => UPPER[c.model as keyof typeof UPPER];
  const earlier = [path.join(OUT, "ledger.jsonl"), path.join(RESHEET_DIR, "ledger.jsonl"), path.join(PIPFIX_DIR, "ledger.jsonl")]
    .filter((f) => fs.existsSync(f))
    .flatMap((f) => fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { kind: string; estimatedUsd?: number; upstream?: string }))
    .filter((e) => e.kind === "image" && e.upstream === "google")
    .reduce((t, e) => t + (e.estimatedUsd ?? 0), 0);
  const plannedUpper = calls.reduce((t, c) => t + upperOf(c), 0);
  const plan = calls.map((c) => ({ id: c.id, model: c.model, kind: c.kind, arm: c.arm ?? null, scene: c.scene, cast: pages[c.scene! - 1].cast, ratio: c.ratio, size: c.kind === "final" ? "4K (Pro, imageSize)" : "~1K (Flash: no size parameter)", quality: c.kind === "final" ? "print" : "draft", inputs: inputsOf(c), references: [...(c.kind === "final" ? [`draft N${c.scene}`] : []), ...pages[c.scene! - 1].cast.map((id) => `${id}: ${sheets[id]}`)], bible: c.arm === "legacy" ? null : `v${sf.bible.version}`, storyboard: c.arm === "legacy" ? null : `v${sf.storyboard.version}`, upperUsd: upperOf(c) }));
  fs.writeFileSync(path.join(FINAL_DIR, "execution-manifest.json"), JSON.stringify({ calls: plan, plannedUpperUsd: Number(plannedUpper.toFixed(4)), earlierEstimatedUsd: Number(earlier.toFixed(6)), newCapUsd: NEW_CAP, totalCapUsd: TOTAL_CAP, references: sf.references, storyboardScenesIdenticalToOriginal: sameScenes }, null, 1) + "\n");
  console.log(`plan: ${calls.length} calls · upper $${plannedUpper.toFixed(3)} (cap $${NEW_CAP}) · earlier live $${earlier.toFixed(4)} · total upper $${(earlier + plannedUpper).toFixed(3)} (cap $${TOTAL_CAP})`);
  if (calls.length > 14 || plannedUpper > NEW_CAP + 1e-9 || earlier + plannedUpper > TOTAL_CAP + 1e-9) {
    console.log("STOP: the plan doesn't fit the authorization");
    process.exit(1);
  }

  // 4. run, in the planned order; nothing is retried or redrawn
  const done = new Set(fs.existsSync(RESULTS) ? fs.readFileSync(RESULTS, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l).id) : []);
  const direction = { sessionId: sf.session, version: sf.storyboard.version };
  const castV4 = (cast: readonly string[]) => cast.map((id) => ({ id, ...LOOKS_V4[id] }));
  const sheetsOf = (cast: readonly string[]) => cast.map((id) => ({ castId: id, asset: sheets[id] }));
  let failures = 0;
  for (const call of calls) {
    if (done.has(call.id)) {
      console.log(`${call.id}: already ran, skipped (no repeat)`);
      continue;
    }
    const n = call.scene!;
    const p = pages[n - 1];
    const page = { scene: p.scene, shot: p.shot, layout: p.layout, textPlace: p.textPlace, cast: castV4(p.cast) };
    let body: Record<string, unknown>;
    if (call.kind === "page" && call.arm === "new") body = { kind: "page", jobKey: `${sf.run}:page:p${n - 1}-b${sf.bible.version}-a${sf.storyboard.version}:0`, page: { ...page, pageNumber: n }, sheets: sheetsOf(p.cast), ratio: ratioOf(sb, n), ...look, bible: sf.bible, direction };
    else if (call.kind === "page") body = { kind: "page", jobKey: `${sf.run}:page:p${n - 1}-legacy:0`, page, sheets: sheetsOf(p.cast), ratio: ratioOf(sb, n), ...look };
    else {
      const draft = sf.drafts[n];
      if (!draft) {
        console.log(`${call.id}: skipped, because N${n} has no draft (nothing is redrawn)`);
        continue;
      }
      body = { kind: "final", jobKey: `${sf.run}:final:p${n - 1}-b${sf.bible.version}-a${sf.storyboard.version}:0`, page: { ...page, pageNumber: n }, draftAsset: draft, sheets: sheetsOf(p.cast), ratio: ratioOf(sb, n), ...look, bible: sf.bible, direction };
    }
    const r = await run(call, body, { arm: { inputs: inputsOf(call), ...(call.kind === "final" ? { imageSize: "4K" } : {}) } });
    if (r.stop) break;
    if (r.ok && r.asset && call.kind === "page" && call.arm === "new") sf.drafts[n] = r.asset;
    fs.writeFileSync(STATE_F, JSON.stringify(sf, null, 1) + "\n");
    if (!r.ok) {
      failures++;
      const g = (await gate("state")).body as { closed: boolean };
      if (g.closed || failures >= 2) {
        console.log(`STOP: ${g.closed ? "the gate closed (a request didn't match the manifest)" : "a second failure (treated as systemic)"}; results kept`);
        break;
      }
    }
  }
  await gate("close", {});
  console.log(JSON.stringify((await gate("state")).body));
  process.exit(0);
}

if (phase === "resume") {
  // The owner's controlled resume: EXACTLY these 7 requests, L4 and N5 being the one authorized new attempt after their 429.
  // Sequential, >= 60 s after each request completes (longer if the provider asked), stop at the first new 429.
  const AUTHORIZED = ["L4-legacy", "N5-directed", "L5-legacy", "N6-directed", "L6-legacy", "F2-final", "F6-final"];
  const REATTEMPT = new Set(["L4-legacy", "N5-directed"]);
  const NEW_CAP = 0.825, TOTAL_CAP = 3.0;
  fs.mkdirSync(RESUME_DIR, { recursive: true });
  const lines = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const sf = JSON.parse(fs.readFileSync(path.join(FINAL_DIR, "state-final.json"), "utf8")) as State & { references: unknown };
  const STATE_R = path.join(RESUME_DIR, "state-resume.json");
  const sr = fs.existsSync(STATE_R) ? (JSON.parse(fs.readFileSync(STATE_R, "utf8")) as typeof sf) : { ...sf, drafts: { ...sf.drafts } };
  const before = lines(path.join(FINAL_DIR, "results.jsonl")) as { id: string; httpStatus: number; asset: { id: string } | null }[];
  const mine = lines(RESULTS) as { id: string }[];
  const sb = sf.storyboard.content;
  const calls = manifest(sb).filter((c) => c.kind !== "sheet");
  // 1. the checkpoint: everything outside the authorization already succeeded; each authorized call has the expected history
  for (const c of calls) {
    const prior = before.filter((r) => r.id === c.id);
    const okBefore = prior.some((r) => r.httpStatus === 200 && r.asset);
    if (!AUTHORIZED.includes(c.id)) {
      if (!okBefore) { console.log(`STOP: ${c.id} isn't authorized and has no successful result`); process.exit(1); }
    } else if (REATTEMPT.has(c.id) ? !(prior.length === 1 && !okBefore) : prior.length !== 0) {
      console.log(`STOP: ${c.id} history doesn't match the authorization (${prior.length} earlier attempts)`); process.exit(1);
    }
  }
  // 2. the references, again: the approved files, unchanged
  const approvals = JSON.parse(fs.readFileSync(path.join(process.cwd(), "docs", "pagewright-2", "benchmark", "reference-approvals.json"), "utf8")) as { references: { character: string; sha256_16: string; status: string }[] };
  const approved: Record<string, string> = Object.fromEntries(approvals.references.filter((r) => r.status === "approved").map((r) => [r.character, r.sha256_16]));
  const live = !process.env.PW_BENCH_DIR;
  for (const [id, asset] of Object.entries(sf.sheets)) {
    const [bucket, ...rest] = asset.split("/");
    const res = await fetch(db.storage.from(bucket).getPublicUrl(rest.join("/")).data.publicUrl, { cache: "no-store" }).catch(() => null);
    const bytes = res?.ok ? Buffer.from(await res.arrayBuffer()) : null;
    const sha = bytes ? createHash("sha256").update(bytes).digest("hex") : "";
    if (!bytes || sha !== rest[rest.length - 1].replace(/\.[a-z]+$/, "") || (live && !sha.startsWith(approved[id] ?? "-"))) { console.log(`STOP: reference ${id} failed verification`); process.exit(1); }
  }
  // 3. the budget: what is left of the 7, against $0.825; and the whole benchmark against $3, counting every earlier failed attempt at its upper bound
  const todo = calls.filter((c) => AUTHORIZED.includes(c.id) && !mine.some((r) => r.id === c.id));
  const upper = todo.reduce((t, c) => t + UPPER[c.model as keyof typeof UPPER], 0);
  const ledgers = [path.join(OUT, "ledger.jsonl"), path.join(RESHEET_DIR, "ledger.jsonl"), path.join(PIPFIX_DIR, "ledger.jsonl"), path.join(FINAL_DIR, "ledger.jsonl"), path.join(RESUME_DIR, "ledger.jsonl")];
  const images = ledgers.flatMap(lines).filter((e) => e.kind === "image" && e.upstream === "google") as { status: number; estimatedUsd: number | null; upperUsd: number }[];
  const spent = images.reduce((t, e) => t + (e.status === 200 ? (e.estimatedUsd ?? e.upperUsd) : e.upperUsd), 0);
  console.log(`resume: ${todo.map((c) => c.id).join(", ") || "nothing left"} · upper $${upper.toFixed(3)} (cap $${NEW_CAP}) · earlier attempts counted $${spent.toFixed(4)} (failed ones at their upper bound) · total $${(spent + upper).toFixed(3)} (cap $${TOTAL_CAP})`);
  if (upper > NEW_CAP + 1e-9 || spent + upper > TOTAL_CAP + 1e-9) { console.log("STOP: the plan doesn't fit the authorization"); process.exit(1); }
  const gs = (await gate("state")).body as { upstream: string; closeOn429: boolean };
  const PACE = gs.upstream === "mock" ? Number(process.env.PW_PACE_MS || 60_000) : Math.max(60_000, Number(process.env.PW_PACE_MS || 0));
  if (gs.upstream !== "mock" && !gs.closeOn429) { console.log("STOP: the gate must run with PW_GATE_CLOSE_ON_429=1"); process.exit(1); }
  fs.writeFileSync(STATE_R, JSON.stringify(sr, null, 1) + "\n");
  // 4. run, sequentially, never twice
  const direction = { sessionId: sf.session, version: sf.storyboard.version };
  const castV4 = (cast: readonly string[]) => cast.map((id) => ({ id, ...LOOKS_V4[id] }));
  const sheetsOf = (cast: readonly string[]) => cast.map((id) => ({ castId: id, asset: sf.sheets[id] }));
  const inputsOf = (c: Call) => pages[c.scene! - 1].cast.length + (c.kind === "final" ? 1 : 0);
  let extraWait = 0;
  for (const call of todo) {
    const n = call.scene!;
    const p = pages[n - 1];
    const page = { scene: p.scene, shot: p.shot, layout: p.layout, textPlace: p.textPlace, cast: castV4(p.cast) };
    let body: Record<string, unknown>;
    // The same bodies and job keys as the final phase (an attempt after a failure takes over its failed job).
    if (call.kind === "page" && call.arm === "new") body = { kind: "page", jobKey: `${sf.run}:page:p${n - 1}-b${sf.bible.version}-a${sf.storyboard.version}:0`, page: { ...page, pageNumber: n }, sheets: sheetsOf(p.cast), ratio: ratioOf(sb, n), ...look, bible: sf.bible, direction };
    else if (call.kind === "page") body = { kind: "page", jobKey: `${sf.run}:page:p${n - 1}-legacy:0`, page, sheets: sheetsOf(p.cast), ratio: ratioOf(sb, n), ...look };
    else {
      const draft = sr.drafts[n];
      if (!draft) { console.log(`${call.id}: skipped, because N${n} has no draft (nothing is redrawn)`); continue; }
      body = { kind: "final", jobKey: `${sf.run}:final:p${n - 1}-b${sf.bible.version}-a${sf.storyboard.version}:0`, page: { ...page, pageNumber: n }, draftAsset: draft, sheets: sheetsOf(p.cast), ratio: ratioOf(sb, n), ...look, bible: sf.bible, direction };
    }
    if (last) console.log(`pacing: waiting ${Math.round((Math.max(PACE, extraWait) - (Date.now() - last)) / 1000)} s`);
    const r = await run(call, body, { paceMs: Math.max(PACE, extraWait), arm: { inputs: inputsOf(call), ...(call.kind === "final" ? { imageSize: "4K" } : {}) } });
    if (r.stop) break;
    if (r.ok && r.asset && call.kind === "page" && call.arm === "new") sr.drafts[n] = r.asset;
    fs.writeFileSync(STATE_R, JSON.stringify(sr, null, 1) + "\n");
    const g = (await gate("state")).body as { closed: boolean; lastRetryAfter: string | null; log: { callId: string; status: number }[] };
    const ra = Number(g.lastRetryAfter);
    extraWait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : g.lastRetryAfter ? Math.max(0, Date.parse(g.lastRetryAfter) - Date.now()) : 0;
    if (g.log.some((e) => e.callId === call.id.replace(/[^A-Za-z0-9_-]/g, "") && e.status === 429)) { console.log(`STOP: ${call.id} got a new 429; it is not retried`); break; }
    if (g.closed) { console.log("STOP: the gate closed"); break; }
    if (!r.ok) { console.log(`STOP: ${call.id} failed; results kept`); break; }
  }
  await gate("close", {});
  console.log(JSON.stringify((await gate("state")).body));
  process.exit(0);
}

if (phase === "pipfix") {
  // Phase 1D.2: approve Bible v3 (Pip's refinement only), then ONE targeted Pro 2K edit of Pip's R1b sheet. Nothing else.
  fs.mkdirSync(PIPFIX_DIR, { recursive: true });
  const STATE3 = path.join(PIPFIX_DIR, "state-1d2.json");
  if (fs.existsSync(STATE3)) {
    console.error(`pipfix already ran (${STATE3}); nothing is redrawn automatically`);
    process.exit(1);
  }
  const s = JSON.parse(fs.readFileSync(STATE, "utf8")) as State;
  const r1 = JSON.parse(fs.readFileSync(path.join(RESHEET_DIR, "state-1d1.json"), "utf8")) as { bible: BibleSnapshot; sheets: Record<string, string> };
  const source = r1.sheets.pip;
  if (!source) {
    console.error("no R1b sheet for Pip in state-1d1.json");
    process.exit(1);
  }
  const content = liveBibleV3();
  const v = await db.rpc("approve_visual_bible", { target: r1.bible.bibleId, content, content_fingerprint: bibleFingerprint(content) });
  if (v.error) throw new Error(v.error.message);
  const bible = freezeBible(r1.bible.bibleId, Number(v.data), content);
  const RUN = `${s.run}p`;
  const body = { jobKey: `${RUN}:edit:pip:0`, imageAsset: source, instruction: PIP_EDIT_INSTRUCTION, ratio: "3:2", style: "color", quality: "print", size: "2K", guard: { bible, pageNumber: 0, scene: "", cast: ["pip"] } };
  const state3 = { run: RUN, bible: { bibleId: bible.bibleId, version: bible.version, fingerprint: bible.fingerprint }, previous: { version: r1.bible.version, fingerprint: r1.bible.fingerprint }, source, request: { ...body, guard: { ...body.guard, bible: { bibleId: bible.bibleId, version: bible.version, fingerprint: bible.fingerprint } } }, result: null as string | null };
  fs.writeFileSync(STATE3, JSON.stringify(state3, null, 1) + "\n");
  console.log(`Bible ${bible.bibleId} v${bible.version} (${bible.fingerprint}); was v${r1.bible.version} (${r1.bible.fingerprint}) · source ${source}`);
  const call: Call = { id: "R1c-edit-pip", step: "reference", model: PRO, purpose: "Pip's R1b sheet, targeted Pro 2K edit: left-ear notch and scarf only (phase 1D.2)", kind: "edit", ratio: "3:2", size: "Pro 2K" };
  const r = await run(call, body, { route: "/api/edit-picture", upper: UPPER_PRO_2K, arm: { imageSize: "2K", inputs: 1 } });
  if (!r.stop && r.ok && r.asset) state3.result = r.asset;
  fs.writeFileSync(STATE3, JSON.stringify(state3, null, 1) + "\n");
  if (!r.stop && !r.ok) console.log(`STOP: ${call.id} failed; its result is kept, and nothing else is drawn`);
  await gate("close", {});
  console.log(JSON.stringify((await gate("state")).body));
  process.exit(0);
}

if (phase === "resheet") {
  fs.mkdirSync(RESHEET_DIR, { recursive: true });
  const STATE2 = path.join(RESHEET_DIR, "state-1d1.json");
  if (fs.existsSync(STATE2)) {
    console.error(`resheet already ran (${STATE2}); nothing is redrawn automatically`);
    process.exit(1);
  }
  const s = JSON.parse(fs.readFileSync(STATE, "utf8")) as State;
  const content = liveBible();
  const v = await db.rpc("approve_visual_bible", { target: s.bible.bibleId, content, content_fingerprint: bibleFingerprint(content) });
  if (v.error) throw new Error(v.error.message);
  const bible = freezeBible(s.bible.bibleId, Number(v.data), content);
  const RUN = `${s.run}r`;
  const state2 = { run: RUN, bible, previous: { version: s.bible.version, fingerprint: s.bible.fingerprint }, sheets: {} as Record<string, string> };
  fs.writeFileSync(STATE2, JSON.stringify(state2, null, 1) + "\n");
  console.log(`Bible ${bible.bibleId} v${bible.version} (${bible.fingerprint}); was v${s.bible.version} (${s.bible.fingerprint})`);
  for (const [k, id] of ["pip", "moss"].entries()) {
    const call: Call = { id: `R${k + 1}b-sheet-${id}`, step: "reference", model: FLASH, purpose: `${LOOKS[id].name}'s corrected model sheet (phase 1D.1)`, kind: "sheet", ratio: "3:2", size: "Flash ~1K" };
    const r = await run(call, { kind: "sheet", jobKey: `${RUN}:sheet:${id}:0`, member: { id, ...LOOKS[id] }, ratio: "3:2", ...look, bible });
    if (r.stop) break;
    if (r.ok && r.asset) state2.sheets[id] = r.asset;
    fs.writeFileSync(STATE2, JSON.stringify(state2, null, 1) + "\n");
    if (!r.ok) {
      console.log(`STOP: ${call.id} failed; its result is kept, and nothing else is drawn`);
      break;
    }
  }
  await gate("close", {});
  console.log(JSON.stringify((await gate("state")).body));
  process.exit(0);
}

if (phase === "scenes") {
  const s = JSON.parse(fs.readFileSync(STATE, "utf8")) as State;
  if (Object.keys(s.sheets).length !== 3) {
    console.error("STOP: the references are incomplete");
    process.exit(1);
  }
  const sb = s.storyboard.content;
  const done = new Set(fs.existsSync(RESULTS) ? fs.readFileSync(RESULTS, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l).id) : []);
  const direction = { sessionId: s.session, version: s.storyboard.version };
  for (const call of manifest(sb).filter((c) => c.kind !== "sheet")) {
    if (done.has(call.id)) {
      console.log(`${call.id}: already ran, skipped (no repeat)`);
      continue;
    }
    const n = call.scene!;
    const p = pages[n - 1];
    const page = { scene: p.scene, shot: p.shot, layout: p.layout, textPlace: p.textPlace, cast: castOf(p.cast) };
    let body: Record<string, unknown>;
    if (call.kind === "page" && call.arm === "new") body = { kind: "page", jobKey: `${s.run}:page:p${n - 1}-b${s.bible.version}-a${s.storyboard.version}:0`, page: { ...page, pageNumber: n }, sheets: sheetsFor(s, p.cast), ratio: ratioOf(sb, n), ...look, bible: s.bible, direction };
    else if (call.kind === "page") body = { kind: "page", jobKey: `${s.run}:page:p${n - 1}-legacy:0`, page, sheets: sheetsFor(s, p.cast), ratio: ratioOf(sb, n), ...look };
    else {
      const draft = s.drafts[n];
      if (!draft) {
        console.log(`${call.id}: skipped, because N${n} has no draft (nothing is redrawn)`);
        continue;
      }
      body = { kind: "final", jobKey: `${s.run}:final:p${n - 1}-b${s.bible.version}-a${s.storyboard.version}:0`, page: { ...page, pageNumber: n }, draftAsset: draft, sheets: sheetsFor(s, p.cast), ratio: ratioOf(sb, n), ...look, bible: s.bible, direction };
    }
    const r = await run(call, body);
    if (r.stop) break;
    if (r.ok && r.asset && call.kind === "page" && call.arm === "new") s.drafts[n] = r.asset;
    fs.writeFileSync(STATE, JSON.stringify(s, null, 1) + "\n");
  }
  await gate("close", {});
  console.log(JSON.stringify((await gate("state")).body));
  process.exit(0);
}
