// Browser test of the quality review workspace (phase 1E.5) against the
// STAGING app with a REAL Supabase session: a resumable picture book of
// alice's (synthetic pictures in her storage, an approved Visual Bible and
// storyboard — the professional workflow), resumed through the real UI.
// Checks every page (free, no AI), answers a continuity item, approves with
// a reason, requests a correction (prepared in "Change in words", never
// drawn), and sees the final step gated. Screenshots: light, dark, Greek
// mobile. Every non-loopback request is aborted and counted; the mock AI
// provider's counters must not move. Everything created is removed.
//
//   source ~/pagewright-staging-native/bin/sb-env.sh && \
//   node node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.json tests/staging/browser-quality.test.mts
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { chromium, type Page } from "playwright";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { API, ANON, call, check, finish, sql, users } from "./lib.mjs";
import { cleanBibleContent, freezeBible } from "../../src/lib/visualBible";
import { cleanStoryboard, freezeStoryboard, proposeStoryboard, storyboardFingerprint, type DirectedPage } from "../../src/lib/artDirection";
import { artRatio } from "../../src/utils/pictureBookAssemble";
import { foxBible, STORY_1D } from "../unit/fixtures/fox-bible";

const APP = process.env.PW_STAGING_APP ?? "http://127.0.0.1:3001";
const MOCK = process.env.PW_MOCK_ORIGIN ?? "http://127.0.0.1:4599";
if (![APP, MOCK, API].every((u) => /^http:\/\/127\.0\.0\.1:\d+$/.test(u))) process.exit(2);
const SHOTS = path.join(process.cwd(), "docs", "pagewright-2", "phase-1e-screens");
fs.mkdirSync(SHOTS, { recursive: true });
const watchdog = setTimeout(() => { console.log("FAIL watchdog: browser-quality exceeded 420 s"); process.exit(1); }, 420_000);
watchdog.unref();

type U = { id: string; email: string; password: string };
const U = users() as Record<string, U>;
const RUN = `qcui${Date.now().toString(36)}`;
const TRIM = "8.5x8.5";
const db: SupabaseClient = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
await db.auth.signInWithPassword({ email: U.alice.email, password: U.alice.password });
const mockCalls = async () => (await call(`${MOCK}/__mock/calls`)).body as unknown as { generateImage: number; generateText: number };
const before = await mockCalls();

// ---- synthetic pictures
function png(w: number, h: number, px: (x: number, y: number) => [number, number, number]): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(px(x, y), y * (1 + w * 3) + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const uploaded: string[] = [];
async function store(bytes: Buffer, w: number, h: number) {
  const p = `${U.alice.id}/${createHash("sha256").update(bytes).digest("hex")}.png`;
  const { error } = await db.storage.from("book-images").upload(p, bytes, { contentType: "image/png" });
  if (error && !/exists/i.test(error.message)) throw new Error(error.message);
  uploaded.push(p);
  return { src: `${API}/storage/v1/object/public/book-images/${p}`, width: w, height: h, asset: { id: `book-images/${p}`, private: false }, meta: { provider: "google", model: "synthetic-test", width: w, height: h, requestedQuality: "standard", requestedSize: "1K", deliveredSize: w >= 900 ? "1K" : "small", promptVersion: "synthetic" } };
}
const sizeFor = (ratio: string) => { const [a, b] = ratio.split(":").map(Number); return a >= b ? [1024, Math.round((1024 * b) / a)] : [Math.round((1024 * a) / b), 1024]; };
const sky = (seed: number, calmTop: boolean) => (x: number, y: number): [number, number, number] => (calmTop && y < 360 ? [188, 214, 238] : [(x * 7 + seed * 31) & 255, (y * 5 + seed * 17) & 255, ((x + y) * 3 + seed) & 255]);

const bible = cleanBibleContent(foxBible());
const { data: bRow, error: bErr } = await db.from("visual_bibles").insert({ name: `${RUN} Fox` }).select("id").single();
if (bErr) throw new Error(bErr.message);
const BID = (bRow as { id: string }).id;
const { data: bv, error: bvErr } = await db.rpc("approve_visual_bible", { target: BID, content: bible, content_fingerprint: freezeBible(BID, 1, bible).fingerprint });
if (bvErr) throw new Error(bvErr.message);
const snap = freezeBible(BID, Number(bv), bible);
const pages = STORY_1D.map((p) => ({ text: p.text, scene: p.scene, cast: [...p.cast], shot: p.shot, layout: p.layout, textPlace: p.textPlace }));
const plan = { title: `${RUN} The Glow Lantern`, ageGroup: "3-5", cast: [{ id: "pip", name: "Pip", look: "a small red fox" }, { id: "moss", name: "Moss", look: "a round hedgehog" }, { id: "wren", name: "Wren", look: "a little wren" }], pages, blurb: "A synthetic test book.", dedication: "" };
const { data: sRow, error: sErr } = await db.from("picture_book_sessions").insert({ title: plan.title, state: { v: 1, step: "story" } }).select("id").single();
if (sErr) throw new Error(sErr.message);
const SID = (sRow as { id: string }).id;
const sb = cleanStoryboard(proposeStoryboard(pages as DirectedPage[], bible, { category: "picture-book", trim: TRIM, bible: { id: BID, version: snap.version, fingerprint: snap.fingerprint } }));
const { data: sv, error: svErr } = await db.rpc("approve_art_direction", { target: SID, content: sb, content_fingerprint: storyboardFingerprint(sb) });
if (svErr) throw new Error(svErr.message);
const approved = freezeStoryboard(SID, Number(sv), sb);

const sheets: Record<string, unknown> = {};
for (const [i, id] of ["pip", "moss", "wren"].entries()) sheets[id] = await store(png(768, 512, (x, y) => [(200 + i * 20) & 255, (x + y + i * 40) & 255, 150]), 768, 512);
const drafts: Record<number, unknown> = {};
drafts[-1] = await store(png(1024, 1024, sky(9, true)), 1024, 1024);
for (let i = 0; i < pages.length; i++) {
  const [w, h] = sizeFor(artRatio(TRIM, pages[i].layout));
  // Page 6 (index 5) is page 5 again with one pixel changed: a near-duplicate.
  const seed = i === 5 ? 4 : i;
  const fn = sky(seed, i !== 4 && i !== 5);
  drafts[i] = await store(png(w, h, i === 5 ? (x, y) => (x === 3 && y === 3 ? [0, 0, 0] : fn(x, y)) : fn), w, h);
}
const setup = { source: "own", idea: "A synthetic test", taleId: null, storyLang: "en", age: "3-5", pageCount: 6, styleId: "watercolor", paletteId: "", trimId: TRIM, storyFont: "", titleFont: "", emphasisColor: "#e4572e", author: "", lang2: "", heroOn: false, heroName: "", heroLook: "", seriesId: null, narrate: false, styleSnapshot: null, styleOverrides: {}, bible: snap, bibleOverrides: null };
const state = { v: 1, step: "drafts", setup, plan, sheets, drafts, finals: {}, jobs: {}, attempts: {}, storyboard: { draft: null, approved } };
const { error: upErr } = await db.from("picture_book_sessions").update({ state }).eq("id", SID);
check(!upErr, "a resumable book with an approved Bible and storyboard is seeded for alice", upErr?.message);

// ---- the browser
const browser = await chromium.launch();
const blocked: string[] = [];
async function open(lang: "en" | "el", viewport: { width: number; height: number }) {
  const ctx = await browser.newContext({ viewport });
  await ctx.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    if (host === "127.0.0.1" || host === "localhost") return route.continue();
    blocked.push(host);
    return route.abort("blockedbyclient");
  });
  await ctx.addInitScript((l) => { localStorage.setItem("pagewright-lang", l); localStorage.setItem("pagewright-theme", "light"); }, lang);
  const p = await ctx.newPage();
  const errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(`${APP}/login`);
  await p.locator("#pw-email").fill(U.alice.email);
  await p.locator("#pw-password").fill(U.alice.password);
  await p.locator("form button[type=submit]").click();
  await p.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }).catch(() => {});
  await p.goto(`${APP}/studio`);
  await p.getByRole("button", { name: lang === "en" ? /Picture book studio/ : /εικονογραφημένου|Στούντιο/i }).first().click({ timeout: 30000 });
  const dialog = p.getByRole("dialog").first();
  await dialog.getByRole("button", { name: new RegExp(RUN) }).first().click({ timeout: 30000 });
  await dialog.getByTestId("draft-view-review").waitFor({ timeout: 30000 });
  return { ctx, p, dialog, errors };
}
const shot = async (p: Page, name: string) => {
  await p.getByRole("dialog").first().screenshot({ path: path.join(SHOTS, name) });
  console.log(`  screenshot ${path.join("docs/pagewright-2/phase-1e-screens", name)}`);
};

const { ctx, p, dialog, errors } = await open("en", { width: 1440, height: 1000 });
await dialog.getByTestId("draft-view-review").click();
const panel = dialog.getByTestId("quality-review");
await panel.waitFor();
await panel.getByRole("button", { name: "Check every page (free)" }).click();
await panel.getByText(/· 0 not reviewed/).waitFor({ timeout: 120000 });
check(true, "every page is checked through the real route (free)");
check(sql(`select count(*) from public.image_quality_reviews where session_id='${SID}'`) === "7", "7 reviews kept in alice's account (cover + 6 pages)");
check((await dialog.getByTestId("review-gate").count()) === 1 && /haven't been reviewed/.test(await dialog.getByTestId("review-gate").innerText()), "the professional workflow warns while pages are unreviewed (not blocked)");

// Page 6: the near-duplicate of page 5
await panel.getByRole("tab", { name: /Page 6/ }).click();
const dup = panel.locator('[data-finding="tech.duplicate"]');
await dup.waitFor();
check(/page:5/.test(await dup.innerText()), "page 6 is flagged as a near-duplicate of page 5", await dup.innerText());
check((await panel.locator('[data-finding="char.count"]').innerText()).includes("Characters in the picture"), "the continuity checklist comes from the approved storyboard");
check((await panel.locator("svg[aria-label='Page overlays']").count()) === 1, "the page overlays are drawn on the picture");
await shot(p, "1e-review-light-desktop.png");

// Page 1: answer a continuity item, then approve with a reason
await panel.getByRole("tab", { name: /^Page 1$/ }).click();
const notch = panel.locator('[data-finding="char.pip.fixed.the-notched-left-ear"]');
await notch.getByRole("radio", { name: "Can't be seen" }).click();
await p.waitForTimeout(800);
const answer = sql(`select f->'human'->>'answer' from public.image_quality_reviews r, jsonb_array_elements(r.findings) f where r.session_id='${SID}' and r.subject='page:1' and f->>'code'='char.pip.fixed.the-notched-left-ear'`);
check(answer === "obscured", "answering 'Can't be seen' records 'obscured' (not 'missing')", answer);
const approveBtn = panel.getByRole("button", { name: "Approve", exact: true });
check(await approveBtn.isDisabled(), "Approve stays disabled while items are open and no reason is given");
await panel.getByLabel(/Reason or note/).fill("checked by eye against the model sheets");
await approveBtn.click();
await p.waitForTimeout(800);
check((await panel.getByTestId("review-state").innerText()) === "Approved" && sql(`select state from public.image_quality_reviews where session_id='${SID}' and subject='page:1'`) === "approved", "page 1 approved with a reason (state set by the database)");

// Page 5: request a correction → prepared in "Change in words", nothing drawn
await panel.getByRole("tab", { name: /^Page 5$/ }).click();
const tz = panel.locator('[data-finding="edit.text_zone"]');
await tz.waitFor();
await tz.getByRole("checkbox").check();
await panel.getByRole("button", { name: "Request a correction" }).click();
await dialog.getByTestId("draft-view-review").waitFor();
await p.waitForTimeout(800);
const box = dialog.getByRole("textbox", { name: "Change in words" }).nth(5);
const prepared = await box.inputValue();
check(/text area calm/.test(prepared) && /Change nothing else/.test(prepared), "the correction is prepared in page 5's “Change in words” box", prepared);
check(sql(`select state from public.image_quality_reviews where session_id='${SID}' and subject='page:5'`) === "correction_requested", "page 5's review is 'correction requested'");
check(await dialog.getByRole("button", { name: /Make the book/ }).isDisabled() && /can't be made yet/.test(await dialog.getByTestId("review-gate").innerText()), "the professional workflow blocks making the book while a correction is requested");
const mid = await mockCalls();
check(mid.generateImage === before.generateImage && mid.generateText === before.generateText, "no AI call so far (the correction was only prepared)");

// Dark theme (same page, no reload)
await dialog.getByTestId("draft-view-review").click();
await panel.getByRole("tab", { name: /^Page 5$/ }).click();
await p.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
await p.waitForTimeout(300);
await shot(p, "1e-review-dark-desktop.png");
check(errors.length === 0, "no page errors (English, desktop)", errors.join(" | "));
await ctx.close();

// Greek, mobile
const m = await open("el", { width: 390, height: 844 });
await m.dialog.getByTestId("draft-view-review").click();
const mp = m.dialog.getByTestId("quality-review");
await mp.waitFor();
await mp.getByRole("tab").nth(6).click();
await m.p.waitForTimeout(500);
check((await mp.getByText("Έλεγχος βιβλίου").count()) === 1 && (await mp.getByText("Σχεδόν διπλότυπο").count()) >= 1, "the workspace is in Greek (titles and findings)");
// The studio page behind the dialog already overflows at 390 px (its header toolbars — pre-existing, outside this phase);
// what is checked here is the review dialog itself: nothing inside it is wider than the dialog.
const fit = await m.p.evaluate(() => {
  const d = document.querySelector('[role="dialog"]')!;
  const box = d.getBoundingClientRect();
  const wide = [...d.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > box.right + 1 && e.getClientRects().length).map((e) => e.tagName);
  return { scroll: d.scrollWidth - d.clientWidth, wide: wide.length, right: Math.round(box.right), vw: innerWidth };
});
check(fit.scroll <= 1 && fit.wide === 0 && fit.right <= fit.vw, "the review dialog fits a 390 px phone (no element wider than the dialog)", JSON.stringify(fit));
await shot(m.p, "1e-review-el-mobile.png");
check(m.errors.length === 0, "no page errors (Greek, mobile)", m.errors.join(" | "));
await m.ctx.close();
await browser.close();

const after = await mockCalls();
check(after.generateImage === before.generateImage && after.generateText === before.generateText, "the whole review made no AI call (mock counters unchanged)", JSON.stringify({ before, after }));
check(blocked.length === 0, "no request left loopback", blocked.join(","));

// ---- clean up
await db.from("picture_book_sessions").delete().eq("id", SID);
await db.from("visual_bibles").delete().eq("id", BID);
await db.storage.from("book-images").remove(uploaded);
check(sql(`select count(*) from public.image_quality_reviews where session_id='${SID}'`) === "0", "the test book and its reviews are removed");
finish("browser-quality");
