// Phase 2.5/2.6: the editorial design panel against the STAGING stack, with
// the real benchmark pictures (Pip / Moss / Wren, phase 1D.2 and 1E — no
// picture is generated or regenerated: they are uploaded from docs/ as the
// synthetic user alice). Through a real browser session it:
//   - exports the book as it was (legacy free pages) to PDF;
//   - lays the book out with the panel only (preview → approve → apply):
//     a cover, a title page, six story pages in five families (A, B, C, D,
//     E, G), and a closing page — the N2/N4/N5/N6 problems are solved by
//     layout alone;
//   - checks what was saved (layouts, design, words never over the picture
//     where the layout keeps them apart, the picture never distorted, a
//     layout leaves the pictures' quality reviews untouched);
//   - exports the laid-out book to PDF and takes the page renders out of it
//     (the PDF's own page pictures, so what is shown is what is exported);
//     the panel's preview guides never reach the PDF;
//   - takes screenshots (panel light/dark, Greek/English, mobile, pages
//     overview, check, each page before/after).
// Network: loopback only, plus fonts.googleapis.com / fonts.gstatic.com GET
// requests for the book's own OFL faces (the editor loads them from there in
// production too; nothing is stored in the repository). Everything else is
// aborted and counted. No AI is involved (mock counters are compared).
//
//   source ~/pagewright-staging-native/bin/sb-env.sh && source ~/pagewright-staging-native/bin/staging-env.sh && \
//   node node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.json tests/staging/browser-editorial.test.mts
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { chromium, type BrowserContext, type Page } from "playwright";
import { createClient } from "@supabase/supabase-js";
import { API, ANON, call, check, finish, sql, users } from "./lib.mjs";
import { EL } from "../../src/lib/i18n-el";

const APP = process.env.PW_STAGING_APP ?? "http://127.0.0.1:3001";
const MOCK = process.env.PW_MOCK_ORIGIN ?? "http://127.0.0.1:4599";
if (![APP, MOCK, API].every((u) => /^http:\/\/127\.0\.0\.1:\d+$/.test(u))) process.exit(2);
const watchdog = setTimeout(() => { console.log("FAIL watchdog: browser-editorial exceeded 900 s"); process.exit(1); }, 900_000);
watchdog.unref();

const root = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(root, "docs/pagewright-2/benchmark/phase-3");
// Phase 2.1's exported pages: the "before" of every comparison (never written to).
const PHASE21 = path.join(root, "docs/pagewright-2/benchmark/phase-2.1");
for (const d of ["pages", "screenshots", "before-after", "full-res", "pdfs", "editor"]) fs.mkdirSync(path.join(OUT, d), { recursive: true });
const require = createRequire(import.meta.url);
const sharp = require(path.join(root, "node_modules/sharp")) as unknown as (typeof import("sharp"))["default"];

type U = { id: string; email: string; password: string };
const U = users() as Record<string, U>;
const RUN = `ed${Date.now().toString(36)}`;
const A = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
{
  const { error } = await A.auth.signInWithPassword({ email: U.alice.email, password: U.alice.password });
  if (error) throw new Error(error.message);
}
const mockBefore = (await call(`${MOCK}/__mock/calls`)).body as unknown as Record<string, number>;

// ---- leftovers of an earlier run that stopped before its clean-up (integration-api counts alice's books)
async function cleanUp(onlyRun?: string) {
  const { data: stale } = await A.from("books").select("id, title");
  for (const b of (stale ?? []) as { id: string; title: string }[]) if (/^ed[a-z0-9]+ /.test(b.title) && (!onlyRun || b.title.startsWith(`${onlyRun} `))) await A.from("books").delete().eq("id", b.id);
  sql(`delete from public.image_quality_reviews where user_id='${U.alice.id}' and provenance->>'computedBy' = 'benchmark-replay'`);
}
await cleanUp();

// ---- the benchmark pictures, uploaded as they are (public bucket, alice's folder; content-addressed)
const bench = (f: string) => path.join(root, "docs/pagewright-2/benchmark", f);
const FILES: Record<string, string> = {
  N1: "final/live/originals/N1-directed.png",
  N2: "final/live/originals/N2-directed.png",
  N3: "final/live/originals/N3-directed.png",
  N4: "final/live/originals/N4-directed.png",
  N5: "final/resume/originals/N5-directed.png",
  N6: "final/resume/originals/N6-directed.png",
};
const PIC: Record<string, { url: string; sha: string; w: number; h: number; asset: string }> = {};
for (const [id, f] of Object.entries(FILES)) {
  const bytes = fs.readFileSync(bench(f));
  const sha = createHash("sha256").update(bytes).digest("hex");
  const p = `${U.alice.id}/${sha}.png`;
  // Content-addressed: if an earlier run already stored these exact bytes, the file is the same picture.
  const up = await A.storage.from("book-images").upload(p, bytes, { contentType: "image/png" });
  const error = up.error && !/exists|Duplicate/i.test(up.error.message) ? up.error : null;
  const meta = await sharp(bytes).metadata();
  PIC[id] = { url: A.storage.from("book-images").getPublicUrl(p).data.publicUrl, sha, w: meta.width!, h: meta.height!, asset: `book-images/${p}` };
  check(!error, `benchmark picture ${id} uploaded unchanged (${meta.width}×${meta.height}, sha ${sha.slice(0, 10)}…)`, error?.message);
}

// ---- a coloring outline from the app's own stamp library (stampLibrary.ts ANIMAL_SVG: drawn by hand, not AI), rasterised to PNG
{
  const { ANIMAL_SVG } = await import("../../src/components/editor/stampLibrary");
  const bytes = await sharp(Buffer.from(ANIMAL_SVG.replace(/<svg /, '<svg width="1200" height="1200" '))).flatten({ background: "#ffffff" }).png().toBuffer();
  const sha = createHash("sha256").update(bytes).digest("hex");
  const p = `${U.alice.id}/${sha}.png`;
  const up = await A.storage.from("book-images").upload(p, bytes, { contentType: "image/png" });
  check(!up.error || /exists|Duplicate/i.test(up.error.message), "the coloring outline fixture is stored", up.error?.message);
  PIC.LINE = { url: A.storage.from("book-images").getPublicUrl(p).data.publicUrl, sha, w: 1200, h: 1200, asset: `book-images/${p}` };
}

// ---- their phase 1E reviews (the zero-cost replay's findings, docs/pagewright-2/benchmark/qc-replay/replay.json), so suggestions rest on them
const replay = JSON.parse(fs.readFileSync(bench("qc-replay/replay.json"), "utf8")) as { engine: string; results: { id: string; findings: unknown[]; state: string }[] };
const esc = (s: string) => s.replace(/'/g, "''");
for (const id of Object.keys(FILES)) {
  const r = replay.results.find((x) => x.id === id)!;
  sql(`insert into public.image_quality_reviews (user_id, subject, asset_id, image_sha256, category, engine_version, state, findings, provenance)
       values ('${U.alice.id}', 'page:${id.slice(1)}', '${PIC[id].asset}', '${PIC[id].sha}', 'picture-book', '${esc(replay.engine)}', 'needs_review', '${esc(JSON.stringify(r.findings))}'::jsonb, '{"computedBy":"benchmark-replay"}'::jsonb)
       on conflict (user_id, asset_id, engine_version) do nothing`);
}
const reviewsBefore = sql(`select md5(string_agg(id::text || state || findings::text, ',' order by id)) from public.image_quality_reviews where user_id='${U.alice.id}' and image_sha256 in (${Object.values(PIC).map((p) => `'${p.sha}'`).join(",")})`);
const PICS = Object.entries(PIC).filter(([k]) => k !== "LINE").map(([, v]) => v);
check(/^[0-9a-f]{32}$/.test(reviewsBefore), "the six pictures have their 1E reviews on record (state needs_review, unchanged by this test)");

// ---- the book as phase 1 left it: free pages, the picture full-page and the words over it (the N2/N4/N5/N6 problems)
const S = 612; // 8.5 × 8.5 in
const space = { width: S, height: S, bleed: 0 };
const stamp = (id: string, pic: string, box = { x: 0, y: 0, w: S, h: S }) => {
  const p = PIC[pic];
  const k = Math.max(box.w / p.w, box.h / p.h);
  return { kind: "stamp", id, src: p.url, label: pic, x: box.x + (box.w - p.w * k) / 2, y: box.y + (box.h - p.h * k) / 2, width: p.w * k, height: p.h * k, rotation: 0, scaleX: 1, scaleY: 1 };
};
const words = (id: string, text: string, top: boolean) => ({ kind: "text", id, text, role: "storyText", fontFamily: "Arial, Helvetica, sans-serif", fontSize: 22, align: "center", fill: "#1f2937", isDragging: false, x: 48, y: top ? 40 : S - 170, width: S - 96, height: 130, rotation: 0, scaleX: 1, scaleY: 1 });

interface Lang { title: string; texts: Record<string, string>; emphasis: Record<string, string[]>; end: string; dedication: string; interlude: string }
const ELB: Lang = {
  title: "Το δάσος του Πιπ",
  texts: {
    N1: "Ένα φωτεινό πρωινό, ο Πιπ άνοιξε τη στρογγυλή πράσινη πόρτα και βγήκε στις φτέρες. Πέρα μακριά, το δάσος έλαμπε.",
    N2: "Όμως το Φανάρι της Λάμψης είχε σβήσει. Το τζάμι του ήταν σκοτεινό και κρύο, και τα μάτια του Πιπ γέμισαν δάκρυα.",
    N3: "Ο Μος τού έδωσε ένα κουτί σπίρτα και μια ζεστή αγκαλιά. «Θα βρεις τον δρόμο», του είπε.",
    N4: "Ο Πιπ πήδηξε από πέτρα σε πέτρα πάνω από το Ρυάκι με τα Βότσαλα. Το φανάρι κουνιόταν στο πόδι του.",
    N5: "Στον λόφο, την ώρα που έπεφτε ο ήλιος, ο Πιπ σήκωσε ψηλά το φανάρι — και οι χαμένες πυγολαμπίδες ακολούθησαν το φως του!",
    N6: "Το βράδυ, ο Πιπ, ο Μος και η Ρεν μοιράστηκαν μια ζεστή σούπα δίπλα στο Φανάρι της Λάμψης. Νύσταζαν κι ήταν ευτυχισμένοι.",
  },
  emphasis: { N2: ["Φανάρι", "Λάμψης"], N6: ["Φανάρι", "Λάμψης"] },
  end: "Τέλος",
  dedication: "Για κάθε παιδί που ψάχνει το δικό του φως.",
  interlude: "Ένα ένα, τα φωτάκια γύρισαν στο δάσος.\nΚι ο Πιπ χαμογέλασε.",
};
const ENB: Lang = {
  title: "Pip's Woodland",
  texts: {
    N1: "One bright morning, Pip opened the round green door and stepped out into the ferns. Far away, the woods were glowing.",
    N2: "But the Glow Lantern had gone out. Its glass was dark and cold, and Pip's eyes filled with tears.",
    N3: "Moss gave Pip a box of matches and a warm hug. “You'll find the way,” Moss said.",
    N4: "Pip leapt from stone to stone across Pebble Creek, the lantern swinging in one paw.",
    N5: "On the hill at sunset, Pip lifted the lantern high — and the lost fireflies followed its light!",
    N6: "That night, Pip, Moss and Wren shared warm soup by the Glow Lantern, sleepy and happy.",
  },
  emphasis: { N2: ["Glow", "Lantern"], N6: ["Glow", "Lantern"] },
  end: "The End",
  dedication: "",
  interlude: "One by one, the little lights went home.\nAnd Pip smiled.",
};

/** Story ids, or "title" / "dedication" / "interlude" (words only) / "closing" (empty), in book order; page 1 is the cover (N5). */
function legacyPages(lang: Lang, order: string[]) {
  const pages: Record<string, unknown>[] = [{ id: "cover", pageNumber: 1, space, lines: [], objects: [stamp("cover-art", "N5")] }];
  for (const id of order) {
    const n = pages.length + 1;
    if (id === "interlude") pages.push({ id: "interlude", pageNumber: n, space, lines: [], objects: [words("interlude-words", lang.interlude, true)] });
    else if (id === "closing") pages.push({ id, pageNumber: n, space, lines: [], objects: [stamp("closing-art", "N1", { x: 150, y: 150, w: 312, h: 312 })] });
    else if (id === "coloring") pages.push({ id, pageNumber: n, space, lines: [], inColor: false, objects: [stamp("coloring-art", "LINE", { x: 60, y: 60, w: 492, h: 492 })] });
    else if (!id.startsWith("N")) pages.push({ id, pageNumber: n, space, lines: [], objects: [] });
    else pages.push({ id: `p-${id}`, pageNumber: n, space, lines: [], objects: [stamp(`${id}-art`, id), { ...words(`${id}-words`, lang.texts[id], id !== "N2"), ...(lang.emphasis[id] ? { emphasis: lang.emphasis[id], emphasisColor: "#b5523b" } : {}) }] });
  }
  return pages;
}

async function makeBook(lang: Lang, order: string[], suffix = ""): Promise<string> {
  const { data, error } = await A.from("books").insert({ user_id: U.alice.id, title: `${RUN} ${lang.title}${suffix}`, pages: legacyPages(lang, order), status: "draft", trim_size: "8.5x8.5", bleed: false, collection: null }).select("id").single();
  check(!error && Boolean(data), `the ${lang === ELB ? "Greek" : "English"} benchmark book${suffix} is created as phase 1 left it (free pages)`, error?.message);
  return (data as { id: string }).id;
}
const STORY_EL = ["N1", "N2", "N3", "N4", "N5", "N6"];
// 11 free pages; the N6 spread adds its facing page: 12 (a multiple of 4, as the existing export preflight requires).
const ORDER_EL = ["title", "dedication", "N1", "N2", "N3", "N4", "N5", "interlude", "N6", "closing"];
// 6 free pages, the spread adds one: 7 (not a multiple of 4). The cover carries a long English title.
const ORDER_EN = ["N2", "N4", "N6", "coloring", "closing"];
const LONG_EN = "Pip and the Glow Lantern: A Long Night Walk Through Pebble Creek and the Whispering Woods";
const BOOK_EL = await makeBook(ELB, ORDER_EL);
const BOOK_LEGACY = await makeBook(ELB, ORDER_EL, " (legacy copy)");
const BOOK_EN = await makeBook(ENB, ORDER_EN);

// ---- browser
const browser = await chromium.launch();
const blocked: string[] = [];
const fontRequests: string[] = [];
const errors: string[] = [];
async function context(lang: "en" | "el", viewport = { width: 1440, height: 960 }): Promise<{ ctx: BrowserContext; p: Page }> {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, deviceScaleFactor: 1 });
  await ctx.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === "127.0.0.1" || u.hostname === "localhost") return route.continue();
    if ((u.hostname === "fonts.googleapis.com" || u.hostname === "fonts.gstatic.com") && route.request().method() === "GET") {
      fontRequests.push(u.hostname);
      return route.continue();
    }
    blocked.push(route.request().url());
    return route.abort("blockedbyclient");
  });
  await ctx.addInitScript((l) => localStorage.setItem("pagewright-lang", l), lang);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error" && m.text().startsWith("Digital PDF export failed")) errors.push(m.text().slice(0, 2500)); });
  await p.goto(`${APP}/login`);
  await p.locator("#pw-email").fill(U.alice.email);
  await p.locator("#pw-password").fill(U.alice.password);
  await p.locator("form button[type=submit]").click();
  await p.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }).catch(() => {});
  return { ctx, p };
}
const shot = async (p: Page, name: string) => p.screenshot({ path: path.join(OUT, "screenshots", name) });
const L = (en: string, lang: "en" | "el") => (lang === "el" ? (EL[en] ?? en) : en);

/** Exports through the digital PDF dialog (phase 3). Screenshots of the dialog are taken when `shots` names them. */
async function exportPdf(p: Page, opts: { profile?: "standard" | "high"; shots?: string; lang?: "en" | "el" } = {}): Promise<{ pdf: Buffer | null; ms: number; summary: string }> {
  const lang = opts.lang ?? "en";
  const dl = p.waitForEvent("download", { timeout: 240000 }).catch(() => null);
  await p.getByRole("button", { name: L("Export", lang), exact: true }).first().click({ timeout: 20000 });
  const dialog = p.getByRole("dialog", { name: L("Export digital PDF", lang) });
  await dialog.waitFor({ timeout: 15000 });
  if (opts.profile === "high") await dialog.getByRole("radio", { name: new RegExp(`^${L("High quality digital", lang)}`) }).click();
  await p.waitForTimeout(300);
  if (opts.shots) await shot(p, `${opts.shots}-choice.png`);
  const t0 = Date.now();
  await dialog.getByRole("button", { name: L("Export PDF", lang), exact: true }).click();
  if (opts.shots) {
    await p.waitForTimeout(1200);
    await shot(p, `${opts.shots}-progress.png`);
  }
  const d = await dl;
  const ms = Date.now() - t0;
  await dialog.getByText(new RegExp(L("Downloaded {name}", lang).replace("{name}", ".*"))).waitFor({ timeout: 30000 }).catch(() => {});
  const summary = (await dialog.getByRole("status").last().innerText().catch(() => "")).replace(/\n/g, " | ");
  if (opts.shots) await shot(p, `${opts.shots}-done.png`);
  const err = await dialog.getByRole("alert").innerText().catch(() => "");
  if (err) errors.push(`export: ${err}`);
  await dialog.getByRole("button", { name: L("Close", lang), exact: true }).last().click().catch(() => {});
  await p.waitForTimeout(500);
  return { pdf: d ? fs.readFileSync((await d.path())!) : null, ms, summary };
}

// ---- an independent reader: Apple's PDFKit (macOS), compiled once per run — reopens each exported PDF,
// reports pages, sizes, extracted text and search hits, and renders every page as a reader shows it.
const TOOLS = fs.mkdtempSync(path.join(os.tmpdir(), "pw-p3-"));
const VERIFY_BIN = path.join(TOOLS, "pdf-verify");
{
  const c = spawnSync("swiftc", ["-O", path.join(root, "tests/tools/pdf-verify.swift"), "-o", VERIFY_BIN], { encoding: "utf8", timeout: 300_000 });
  check(c.status === 0, "the PDF reader (Apple PDFKit) is ready", (c.stderr ?? "").slice(0, 300));
}
interface Reopened { pageCount: number; pages: { width: number; height: number; text: string }[]; found: Record<string, number>; meta: Record<string, string> }
/** Reopens a PDF with the reader: what it holds, and each page drawn at `dpi` (PNG buffers, in order). */
function reopen(pdf: Buffer, dpi: number, words: string[] = []): { info: Reopened; renders: Buffer[] } {
  const dir = fs.mkdtempSync(path.join(TOOLS, "r-"));
  fs.writeFileSync(path.join(dir, "in.pdf"), pdf);
  const r = spawnSync(VERIFY_BIN, [path.join(dir, "in.pdf"), dir, String(dpi), ...words], { encoding: "utf8", timeout: 300_000, maxBuffer: 64 * 1024 * 1024 });
  const info = JSON.parse(r.stdout || '{"pageCount":0,"pages":[],"found":{},"meta":{}}') as Reopened;
  const renders = fs.readdirSync(dir).filter((f) => /^page-\d+\.png$/.test(f)).sort().map((f) => fs.readFileSync(path.join(dir, f)));
  fs.rmSync(dir, { recursive: true, force: true });
  return { info, renders };
}
const norm = (t: string) => t.replace(/\s+/g, " ").trim();
/** What the file itself says: fonts embedded (subset names), pictures and how they are compressed, gradients, links. */
function pdfFacts(pdf: Buffer) {
  const s = pdf.toString("latin1");
  const images = [...s.matchAll(/\/Subtype \/Image[\s\S]*?>>/g)].map((m) => m[0]);
  return {
    fonts: [...new Set([...s.matchAll(/\/BaseFont \/([A-Z]{6}\+[^\s/\]>]+)/g)].map((m) => m[1]))],
    embedded: (s.match(/\/FontFile2|\/FontFile3|\/FontFile\b/g) ?? []).length,
    toUnicode: (s.match(/\/ToUnicode/g) ?? []).length,
    images: images.length,
    jpeg: images.filter((d) => /DCTDecode/.test(d)).length,
    flate: images.filter((d) => /FlateDecode/.test(d) && !/DCTDecode/.test(d)).length,
    shadings: (s.match(/\/ShadingType 2/g) ?? []).length,
    leaks: ["http://", "https://", "book-images", "book-private", "storage/v1", "token=", "/object/sign", U.alice.id].filter((x) => s.includes(x)),
  };
}

// ============================================================================
// 1. Greek book: the legacy export, then the layout through the panel (English UI for stable selectors; screenshots in both)
const { ctx, p } = await context("en");
await p.goto(`${APP}/studio/editor?book=${BOOK_LEGACY}`);
await p.waitForTimeout(6000);
const legacyExport = await exportPdf(p);
const legacyPdf = legacyExport.pdf;
check(Boolean(legacyPdf) && legacyPdf!.toString("latin1").startsWith("%PDF"), "the book as phase 1 left it (free pages) still exports, as a digital PDF", `${legacyPdf?.length ?? 0} bytes`);
const legacyRead = legacyPdf ? reopen(legacyPdf, 1200 / 8.5, [ELB.texts.N2.slice(0, 12)]) : { info: { pageCount: 0, pages: [], found: {}, meta: {} }, renders: [] };
const legacyRenders = legacyRead.renders;
check(legacyRead.info.pageCount === 11, "11 pages, as the book has: no page-count rule and no blank page added for a digital PDF", `${legacyRead.info.pageCount}`);
// Its words are in Arial — a system face the browser has but a PDF can't embed from the web: kept as images of the canvas (honestly reported, never hidden text).
check(/kept as pictures/.test(legacyExport.summary) && (legacyRead.info.found[ELB.texts.N2.slice(0, 12)] ?? 0) === 0, "an old book's system-font words are drawn as they look (no hidden text), and the dialog says so", legacyExport.summary);
fs.writeFileSync(path.join(OUT, "pdfs", "legacy-free-pages-standard.pdf"), legacyPdf ?? Buffer.alloc(0));
for (const [i, id] of STORY_EL.entries()) if (legacyRenders[(i < 5 ? i : i + 1) + 3]) fs.writeFileSync(path.join(OUT, "before-after", `${id}-before.png`), await sharp(legacyRenders[(i < 5 ? i : i + 1) + 3]).resize(720).png().toBuffer());


type P = { id: string; pageNumber: number; isCover?: boolean; editorial?: { layout: string; params?: Record<string, unknown> }; objects: { kind: string; id: string; slot?: string; x: number; y: number; width: number; height: number; scaleX?: number; scaleY?: number; text?: string; src?: string; crop?: { width: number; height: number }; fontFamily?: string; fontSize?: number }[]; thumbnailDataUrl?: string; background?: { color?: string } };
const R = (o: { x: number; y: number; width: number; height: number; scaleX?: number; scaleY?: number }) => ({ l: o.x, t: o.y, r: o.x + o.width * Math.abs(o.scaleX ?? 1), b: o.y + o.height * Math.abs(o.scaleY ?? 1) });
const overlap = (a: ReturnType<typeof R>, b: ReturnType<typeof R>) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
const slot = (pg: P, s2: string) => pg.objects.find((o) => o.slot === s2);
const panel = p.locator('aside[aria-label="Book design"]');
async function openPanel() {
  await p.getByRole("button", { name: "Book design", exact: true }).click();
  await panel.waitFor({ timeout: 15000 });
  await panel.getByText("Loading the book's fonts…").waitFor({ state: "detached", timeout: 30000 }).catch(() => {});
}
async function goToPage(n: number) {
  await panel.getByRole("tab", { name: "Pages", exact: true }).click();
  await panel.locator("div.grid > button").nth(n - 1).click();
  await panel.getByRole("tab", { name: "Layout", exact: true }).click();
  await p.waitForTimeout(500);
}
async function layout(n: number, opts: { kind: string; family: RegExp; params?: string[]; fields?: Record<string, string>; shotName?: string }) {
  await goToPage(n);
  await panel.getByLabel("Kind of page").selectOption(opts.kind);
  await panel.getByRole("radio", { name: opts.family }).click();
  for (const t of opts.params ?? []) await panel.getByRole("tab", { name: t, exact: true }).click();
  for (const [label, v] of Object.entries(opts.fields ?? {})) await panel.getByLabel(label, { exact: true }).fill(v);
  await p.waitForTimeout(700);
  const crop = panel.getByLabel("I've looked at the crop and approve it");
  if (await crop.count()) await crop.check();
  if (opts.shotName) await shot(p, opts.shotName);
  const apply = panel.getByRole("button", { name: "Apply to this page" });
  const enabled = await apply.isEnabled();
  check(enabled, `page ${n}: the layout can be applied after its preview`, enabled ? "" : (await panel.innerText()).slice(0, 400));
  if (enabled) await apply.click();
  await p.waitForTimeout(900);
}
async function pickTheme(name: RegExp, shotName: string) {
  await panel.getByRole("tab", { name: "Style", exact: true }).click();
  await panel.getByRole("radio", { name: name }).click();
  await p.waitForTimeout(400);
  await shot(p, shotName);
}
/**
 * Export through the digital dialog; reopen the PDF with the reader; keep its pages (1200 px for review,
 * 300 dpi for a few) and the PDF itself; check what a reader gets: pages, sizes, text, search, fonts, links.
 */
async function exportRenders(tag: string, expected: number, fullRes: number[], o: { profile?: "standard" | "high"; texts?: string[]; words?: string[]; shots?: string; page?: Page } = {}) {
  const pg0 = o.page ?? p;
  await pg0.waitForTimeout(3500);
  const { pdf, ms, summary } = await exportPdf(pg0, { profile: o.profile, shots: o.shots });
  await pg0.waitForTimeout(2500);
  check(Boolean(pdf) && pdf!.toString("latin1").startsWith("%PDF"), `${tag}: the book exports to a digital PDF`, `${pdf?.length ?? 0} bytes`);
  if (!pdf) {
    console.log(`  ${tag}: ${summary} — ${errors.slice(-3).join(" ‖ ")}`);
    throw new Error(`${tag}: no PDF to check`);
  }
  const buf = pdf ?? Buffer.alloc(0);
  fs.writeFileSync(path.join(OUT, "pdfs", `${tag}.pdf`), buf);
  const { info, renders } = reopen(buf, 1200 / 8.5, o.words ?? []);
  check(info.pageCount === expected && renders.length === expected, `${tag}: the reader reopens it — ${expected} pages${expected % 4 ? " (not a multiple of 4)" : ""}`, `${info.pageCount} pages, ${renders.length} drawn`);
  check(info.pages.every((pg) => Math.abs(pg.width - 612) < 0.01 && Math.abs(pg.height - 612) < 0.01), `${tag}: every page is 612 × 612 pt (8.5 × 8.5 in, the book's trim — no bleed in a digital PDF)`, JSON.stringify(info.pages.map((pg) => [pg.width, pg.height]).slice(0, 3)));
  const all = norm(info.pages.map((pg) => pg.text).join(" "));
  const missing = (o.texts ?? []).filter((t) => !all.includes(norm(t)));
  if (o.texts?.length) check(missing.length === 0, `${tag}: the words come out of the PDF as text, exactly (accents and punctuation included)`, missing.map((m) => m.slice(0, 40)).join(" / ") + " ‖ " + all.slice(0, 300));
  const notFound = (o.words ?? []).filter((w) => !(info.found[w] > 0));
  if (o.words?.length) check(notFound.length === 0, `${tag}: the reader's search finds them (${(o.words ?? []).join(", ")})`, JSON.stringify(info.found));
  const facts = pdfFacts(buf);
  check(facts.embedded >= 1 && facts.embedded === facts.fonts.length && facts.toUnicode >= facts.fonts.length, `${tag}: fonts embedded as subsets, each with a ToUnicode map (${facts.fonts.join(", ")})`, JSON.stringify(facts));
  check(facts.leaks.length === 0, `${tag}: no link, storage path, signed URL or user id inside the file`, facts.leaks.join(", "));
  for (const [i, r] of renders.entries()) fs.writeFileSync(path.join(OUT, "pages", `pdf-${tag}-${String(i + 1).padStart(2, "0")}.png`), await sharp(r).resize(1200).png().toBuffer());
  if (fullRes.length) {
    const hi = reopen(buf, 300).renders;
    for (const n of fullRes) if (hi[n - 1]) fs.writeFileSync(path.join(OUT, "full-res", `pdf-${tag}-${String(n).padStart(2, "0")}.png`), hi[n - 1]);
  }
  let guidePixels = 0;
  for (const r of renders) {
    const { data: px, info: im } = await sharp(r).raw().toBuffer({ resolveWithObject: true });
    for (let i = 0; i < px.length; i += im.channels) if (Math.abs(px[i] - 37) < 6 && Math.abs(px[i + 1] - 99) < 6 && Math.abs(px[i + 2] - 235) < 6) guidePixels++;
  }
  check(guidePixels < 50, `${tag}: no preview guide reaches the exported pages`, `${guidePixels} guide-coloured pixels`);
  renderInfo[tag] = { pages: info.pageCount, bytes: buf.length, ms, summary, fonts: facts.fonts, images: facts.images, jpeg: facts.jpeg, png: facts.flate, gradients: facts.shadings, meta: info.meta };
  return { renders, pdf: buf, info, facts, summary };
}
const renderInfo: Record<string, Record<string, unknown>> = {};
async function checkText(): Promise<string> {
  await panel.getByRole("tab", { name: "Check", exact: true }).click();
  await p.waitForTimeout(800);
  return panel.innerText();
}
/** What was saved, for a Greek Pip book (pages found by their layout: a copy may leave one out). */
async function savedChecks(book: string, tag: string, preset: string, coverLayout: string, check1: string, o: { title: string; interlude: boolean }) {
  const { data: saved } = await A.from("books").select("pages, design").eq("id", book).single();
  const sp = (saved as { pages: P[] }).pages;
  const design = (saved as { design: { preset: string; layout?: { cover: string } } | null }).design;
  check(design?.preset === preset && design?.layout?.cover === coverLayout, `${tag}: the theme is saved with the book (books.design, with its composition)`, JSON.stringify(design?.layout ?? null));
  const layouts = sp.map((x) => x.editorial?.layout ?? "free");
  const want = [coverLayout, "matter.title", "matter.dedication", "pb.full-art", "pb.image-above", "pb.framed", "pb.panorama", "pb.text-above", ...(o.interlude ? ["pb.text-only"] : []), "pb.art-text-spread", "pb.art-text-spread", "matter.closing"];
  check(JSON.stringify(layouts) === JSON.stringify(want), `${tag}: each page carries its layout (A, B, C, D, E, G, H + cover and matter)`, layouts.join(", "));
  const by = (l: string) => sp.find((x) => x.editorial?.layout === l)!;
  for (const [l, id] of [["pb.image-above", "N2"], ["pb.text-above", "N5"]] as const) {
    const pg = by(l), art = slot(pg, "art"), txt = slot(pg, "text");
    check(Boolean(art && txt) && !overlap(R(art!), R(txt!)), `${tag} ${id}: the words do not sit over the picture (${l})`);
  }
  { const pg = by("pb.panorama"), r = R(slot(pg, "art")!); check(r.l >= -0.5 && r.r <= S + 0.5 && pg.editorial?.params?.span === "page", `${tag} N4: the panorama stays on one page`); }
  { const [a, b] = sp.filter((x) => x.editorial?.layout === "pb.art-text-spread"); check(Boolean(slot(a, "art")) && !slot(a, "text") && Boolean(slot(b, "text")) && !slot(b, "art"), `${tag} N6: picture and words on facing pages`); }
  for (const pg of sp) for (const ob of pg.objects.filter((x) => x.kind === "stamp" && x.slot === "art")) {
    const pic = Object.values(PIC).find((q) => q.url === ob.src);
    if (!pic) continue;
    const shown = ob.crop ? ob.crop.width / ob.crop.height : pic.w / pic.h;
    check(Math.abs(ob.width / ob.height - shown) < 0.01, `${tag} page ${pg.pageNumber}: the picture keeps its proportions${ob.crop ? " (an approved crop)" : ""}`);
  }
  const texts = sp.flatMap((pg) => pg.objects.filter((x) => x.kind === "text").map((x) => x.text ?? ""));
  check(STORY_EL.every((id) => texts.includes(ELB.texts[id])) && texts.includes(o.title) && texts.includes(ELB.end) && texts.includes(ELB.dedication) && (!o.interlude || texts.includes(ELB.interlude)), `${tag}: every Greek text is kept word for word (accents included)`);
  check(!texts.some((t) => /\[[^\]]*(Author|Συγγραφ)/i.test(t)) && !texts.some((t) => /©|ISBN/.test(t)), `${tag}: no author, copyright or ISBN was invented`);
  const bodySizes = sp.filter((pg) => pg.editorial?.layout.startsWith("pb.")).flatMap((pg) => pg.objects.filter((x) => x.kind === "text" && x.slot === "text").map((x) => x.fontSize ?? 0));
  check(bodySizes.every((x) => x >= 18), `${tag}: story text never below 18 pt (ages 3–5)`, bodySizes.join(","));
  const failed = Number(/(\d+) problem\(s\)/.exec(check1)?.[1] ?? -1);
  check(failed === 0, `${tag}: no failed layout checks`, check1.slice(0, 700).replace(/\n/g, " | "));
  return { sp, bodySizes };
}
/** The editor's own drawing of each page (its canvas, overlays hidden) at the PDF renders' size: the reference for fidelity. */
async function editorRenders(count: number, tag: string): Promise<Buffer[]> {
  const out: Buffer[] = [];
  for (let n = 1; n <= count; n++) {
    await goToPage(n);
    await p.waitForTimeout(700);
    const url = await p.evaluate(() => {
      const st = (window as unknown as { Konva: { stages: { scaleX(): number; find(s: string): { visible(): boolean; hide(): void; show(): void }[]; toDataURL(o: object): string }[] } }).Konva.stages[0];
      const hide = st.find(".editor-overlay").filter((x) => x.visible());
      hide.forEach((x) => x.hide());
      try {
        return st.toDataURL({ pixelRatio: 1200 / 612 / st.scaleX() });
      } finally {
        hide.forEach((x) => x.show());
      }
    });
    const b = Buffer.from(url.split(",")[1], "base64");
    out.push(b);
    fs.writeFileSync(path.join(OUT, "editor", `editor-${tag}-${String(n).padStart(2, "0")}.png`), b);
  }
  return out;
}
/** Mean absolute difference (0–255, grey) between two page pictures, at 400 px. */
async function pageDiff(a: Buffer, b: Buffer): Promise<number> {
  const g = async (x: Buffer) => (await sharp(x).flatten({ background: "#ffffff" }).resize(400, 400, { fit: "fill" }).greyscale().raw().toBuffer());
  const [x, y] = await Promise.all([g(a), g(b)]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d += Math.abs(x[i] - y[i]);
  return d / x.length;
}

const EL_WORDS = ["Λάμψης", "πυγολαμπίδες", "Βότσαλα", "Τέλος"];
const LONG_EL = "Ο Πιπ, το Φανάρι της Λάμψης και οι χαμένες πυγολαμπίδες του μεγάλου δάσους";

// ---- 1a. Storybook Classic: laid out page by page in the panel
await p.goto(`${APP}/studio/editor?book=${BOOK_EL}`);
await p.waitForTimeout(6000);
await openPanel();
check(await panel.isVisible(), "the Book design panel opens from the top bar");
await pickTheme(/^Storybook Classic/, "theme-picker-classic-en-light.png");
await goToPage(5);
const sugg = await panel.innerText();
check(/suggested/i.test(sugg) && /Image above, text below/.test(sugg), "N2: the panel suggests 'image above, text below' from the picture's 1E text-zone finding (heuristic, not applied by itself)");
await layout(1, { kind: "cover", family: /framed artwork/i, fields: { Title: ELB.title }, shotName: "panel-cover-preview-classic-en-light.png" });
await layout(2, { kind: "matter", family: /^Title page/, fields: { Title: ELB.title } });
await layout(3, { kind: "matter", family: /^Dedication/, fields: { Words: ELB.dedication } });
await layout(4, { kind: "picture-book", family: /Full-page illustration/, params: ["Words on top"] });
await layout(5, { kind: "picture-book", family: /Image above, text below/ });
await layout(6, { kind: "picture-book", family: /Framed illustration/ });
await layout(7, { kind: "picture-book", family: /Full-width panorama/, params: ["Words below", "One page"] });
await layout(8, { kind: "picture-book", family: /Text above, image below/ });
await layout(9, { kind: "picture-book", family: /Text-only page/ });
await layout(10, { kind: "picture-book", family: /Illustration and text spread/, params: ["Picture left"] });
await layout(12, { kind: "matter", family: /Closing page/, fields: { Heading: ELB.end } });
await panel.getByRole("tab", { name: "Pages", exact: true }).click();
await p.waitForTimeout(2500);
await shot(p, "panel-pages-overview-classic-en-light.png");
const checkClassic = await checkText();
await shot(p, "panel-check-classic-en-light.png");
check(await p.getByRole("button", { name: "Undo" }).isEnabled(), "applying layouts recorded undo steps");
const editorClassic = await editorRenders(12, "el-classic");
await p.getByRole("button", { name: "Book design", exact: true }).click(); // the panel closed: the export dialog stands alone in its screenshots
const elTexts = [ELB.title, ELB.dedication, ...STORY_EL.map((id) => ELB.texts[id]), ELB.interlude, ELB.end];
const classicStd = await exportRenders("el-classic-standard", 12, [1, 5, 12], { texts: elTexts, words: EL_WORDS, shots: "export-dialog-en" });
const classicHigh = await exportRenders("el-classic-high", 12, [1, 5], { profile: "high", texts: elTexts, words: EL_WORDS, shots: "export-dialog-high-en" });
check(classicHigh.pdf.length > classicStd.pdf.length, "High quality keeps more picture detail than Standard (a larger file)", `${classicStd.pdf.length} → ${classicHigh.pdf.length}`);
const fidelity: { page: number; diff: number }[] = [];
for (const [i, r] of classicStd.renders.entries()) if (editorClassic[i]) fidelity.push({ page: i + 1, diff: Math.round((await pageDiff(editorClassic[i], r)) * 100) / 100 });
check(fidelity.length === 12 && fidelity.every((f) => f.diff < 6), "every exported page matches the editor's own drawing of it (mean difference under 6/255 at 400 px)", JSON.stringify(fidelity));
await panel.waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
await openPanel();
const { sp: spClassic } = await savedChecks(BOOK_EL, "classic", "classic-storybook", "cover.framed", checkClassic, { title: ELB.title, interlude: true });

// ---- 1b. Immersive Picture Book: the same laid-out book, re-themed in one step — a copy with one manual edit (which must
// survive), without its interlude page (11 pages: not a multiple of 4), and with a long title the cover must fit.
const moved = (structuredClone(spClassic) as P[]).filter((pg) => pg.editorial?.layout !== "pb.text-only").map((pg, i) => ({ ...pg, pageNumber: i + 1 }));
for (const pg of moved.slice(0, 2)) {
  const t = pg.objects.find((o) => o.slot === "title");
  if (t) t.text = LONG_EL;
  const ed = pg.editorial as { content?: { title?: string } } | undefined;
  if (ed?.content) ed.content.title = LONG_EL;
}
const dedText = moved[2].objects.find((o) => o.slot === "text")!;
dedText.y += 48; // the user nudged the dedication down by hand
const { data: dsrc } = await A.from("books").select("design").eq("id", BOOK_EL).single();
const { data: imm, error: immErr } = await A.from("books").insert({ user_id: U.alice.id, title: `${RUN} ${ELB.title} (immersive)`, pages: moved, design: (dsrc as { design: unknown }).design, status: "draft", trim_size: "8.5x8.5", bleed: false, collection: null }).select("id").single();
check(!immErr, "a copy of the laid-out book is made for the second theme (11 pages, long title)", immErr?.message);
const BOOK_IMM = (imm as { id: string }).id;
await p.goto(`${APP}/studio/editor?book=${BOOK_IMM}`);
await p.waitForTimeout(6000);
await openPanel();
await pickTheme(/^Immersive Picture Book/, "theme-picker-immersive-en-light.png");
await panel.getByRole("button", { name: "Apply the theme to the book" }).click();
await p.waitForTimeout(1500);
await shot(p, "theme-applied-immersive-en-light.png");
await panel.getByRole("tab", { name: "Pages", exact: true }).click();
await p.waitForTimeout(2500);
await shot(p, "panel-pages-overview-immersive-en-light.png");
await p.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
await p.waitForTimeout(400);
await shot(p, "panel-pages-overview-immersive-en-dark.png");
await p.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
const checkImm = await checkText();
await shot(p, "panel-check-immersive-en-light.png");
await p.getByRole("button", { name: "Book design", exact: true }).click();
const immTexts = [LONG_EL, ELB.dedication, ...STORY_EL.map((id) => ELB.texts[id]), ELB.end];
const immStd = await exportRenders("el-immersive-standard", 11, [1, 5, 11], { texts: immTexts, words: EL_WORDS });
check(immStd.facts.shadings >= 2, "the immersive fades are real PDF gradients (smooth axial shadings, no bands)", JSON.stringify(immStd.facts));
await openPanel();
const { sp: spImm, bodySizes: immBody } = await savedChecks(BOOK_IMM, "immersive", "immersive", "cover.full-art", checkImm, { title: LONG_EL, interlude: false });
const immCover = spImm[0];
const coverTitle = immCover.objects.find((o) => o.slot === "title")!;
check(coverTitle.text === LONG_EL && coverTitle.x >= 0 && coverTitle.x + coverTitle.width <= S && !/title_overflow|text_overflow/.test(checkImm), "a long Greek title fits the cover (set smaller where needed, never past the page)", JSON.stringify({ size: coverTitle.fontSize, w: coverTitle.width }));
check(immBody.every((x) => x >= 20), "immersive story text is set larger than in 2.1 (at least 20 pt; 2.1 fell to the 18 pt floor)", immBody.join(","));
check(immCover.objects.filter((o) => o.slot?.startsWith("scrim")).length === 1, "the cover's fade is one gradient (2.1 stacked 16 bands)");
const keptDed = spImm[2].objects.find((o) => o.id === dedText.id);
check(Boolean(keptDed) && Math.abs(keptDed!.y - dedText.y) < 0.5, "re-theming kept the dedication the user moved by hand where they put it", JSON.stringify(keptDed && { y: keptDed.y, want: dedText.y }));
check(spImm[4].background?.color === "#16202f" && spClassic[4].background?.color === "#fbf6ec", "the theme changed the book's paper (cream → night blue) on every laid-out page");
check(spImm.some((pg) => pg.editorial?.layout === "pb.image-above" && pg.objects.some((o) => o.slot === "mat")), "on night-blue pages, a light-edged picture sits on the theme's plate (no recolouring, no cut-out)");
const reviewsAfter = sql(`select md5(string_agg(id::text || state || findings::text, ',' order by id)) from public.image_quality_reviews where user_id='${U.alice.id}' and image_sha256 in (${PICS.map((q) => `'${q.sha}'`).join(",")})`);
check(reviewsAfter === reviewsBefore, "laying out and re-theming changed none of the pictures' quality reviews or states");
await ctx.close();

// ============================================================================
// 2. Greek UI screenshots of the same book (light, dark, mobile)
{
  const { ctx: c2, p: q } = await context("el");
  await q.goto(`${APP}/studio/editor?book=${BOOK_EL}`);
  await q.waitForTimeout(6000);
  await q.getByRole("button", { name: L("Book design", "el") }).click();
  const pn = q.locator(`aside[aria-label="${L("Book design", "el")}"]`);
  await pn.waitFor({ timeout: 15000 });
  await q.waitForTimeout(1500);
  await shot(q, "panel-layout-el-light.png");
  await pn.getByRole("tab", { name: L("Pages", "el"), exact: true }).click();
  await q.waitForTimeout(2500);
  await shot(q, "panel-pages-overview-el-light.png");
  await q.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await pn.getByRole("tab", { name: L("Style", "el"), exact: true }).click();
  await q.waitForTimeout(500);
  await shot(q, "theme-picker-el-dark.png");
  await q.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
  await q.waitForTimeout(300);
  await shot(q, "theme-picker-el-light.png");
  const cards = await pn.getByRole("radio").allInnerTexts();
  check(cards.some((c) => /Κλασικό|Classic/i.test(c)) && cards.length >= 4, "the theme cards are offered in Greek", cards.join(" / ").slice(0, 300));
  await q.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await pn.getByRole("tab", { name: L("Check", "el"), exact: true }).click();
  await q.waitForTimeout(500);
  await shot(q, "panel-check-el-dark.png");
  // The export dialog in Greek (dark, then light).
  await q.getByRole("button", { name: L("Book design", "el") }).click();
  await q.getByRole("button", { name: L("Export", "el"), exact: true }).first().click();
  const dlg = q.getByRole("dialog", { name: L("Export digital PDF", "el") });
  await dlg.waitFor({ timeout: 15000 });
  await q.waitForTimeout(400);
  await shot(q, "export-dialog-el-dark.png");
  await q.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
  await q.waitForTimeout(300);
  await shot(q, "export-dialog-el-light.png");
  const dlgText = (await dlg.textContent()) ?? ""; // the words as written (innerText would give the uppercase labels)
  check(/12 σελίδες/.test(dlgText) && /Τυπικό ψηφιακό/.test(dlgText) && /Ψηφιακό υψηλής ποιότητας/.test(dlgText) && (await dlg.locator("select").inputValue()) === "el", "the export dialog is in Greek: page count, both qualities, the detected language (Greek)", dlgText.slice(0, 300));
  check(!/[Ss]addle|πολλαπλάσιο/.test(dlgText), "no saddle-stitch page-count rule in the digital export");
  await dlg.getByRole("button", { name: L("Cancel", "el"), exact: true }).click();
  await c2.close();
  const { ctx: c3, p: m } = await context("el", { width: 390, height: 844 });
  await m.goto(`${APP}/studio/editor?book=${BOOK_EL}`);
  await m.waitForTimeout(6000);
  const overflow = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await shot(m, "editor-mobile-390-el.png");
  const btn = m.getByRole("button", { name: L("Book design", "el") });
  if (await btn.count()) {
    await btn.click().catch(() => {});
    await m.waitForTimeout(1500);
    await shot(m, "panel-mobile-390-el.png");
    const box = await m.locator(`aside[aria-label="${L("Book design", "el")}"]`).boundingBox();
    check(Boolean(box) && box!.x >= 0 && box!.x + box!.width <= 390 + 0.5, "on a 390 px phone the panel fits the screen", JSON.stringify(box));
    await btn.click().catch(() => {});
    await m.waitForTimeout(600);
  }
  const ex = m.getByRole("button", { name: L("Export", "el"), exact: true }).first();
  await ex.scrollIntoViewIfNeeded().catch(() => {});
  await ex.click().catch(() => {});
  const mdlg = m.getByRole("dialog", { name: L("Export digital PDF", "el") });
  if (await mdlg.isVisible().catch(() => false)) {
    await m.waitForTimeout(500);
    await shot(m, "export-dialog-mobile-390-el.png");
    const box = await mdlg.boundingBox();
    check(Boolean(box) && box!.x >= 0 && box!.x + box!.width <= 390 + 0.5, "on a 390 px phone the export dialog fits the screen", JSON.stringify(box));
    await mdlg.getByRole("button", { name: L("Cancel", "el"), exact: true }).click();
  } else check(false, "the export dialog opens on a 390 px phone");
  check(overflow <= 0, "the editor has no sideways scroll on a 390 px phone", `${overflow}px wider than the screen`);
  await m.goto(`${APP}/studio`);
  await m.waitForTimeout(4000);
  const studioOverflow = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await shot(m, "studio-mobile-390-el.png");
  check(studioOverflow <= 0, "the studio library has no sideways scroll on a 390 px phone (was 416+ px)", `${studioOverflow}px wider than the screen`);
  await c3.close();
}

// ============================================================================
// 3. Modern Editorial (English) and a Coloring Book page, from existing fixtures only
let renderEn: Buffer[] = [];
{
  const { ctx: c4, p: q } = await context("en");
  await q.goto(`${APP}/studio/editor?book=${BOOK_EN}`);
  await q.waitForTimeout(6000);
  await q.getByRole("button", { name: "Book design", exact: true }).click();
  const pn = q.locator('aside[aria-label="Book design"]');
  await pn.waitFor({ timeout: 15000 });
  await pn.getByText("Loading the book's fonts…").waitFor({ state: "detached", timeout: 30000 }).catch(() => {});
  await pn.getByRole("tab", { name: "Style", exact: true }).click();
  await pn.getByRole("radio", { name: /^Modern Editorial/ }).click();
  await q.waitForTimeout(400);
  await shot(q, "theme-picker-modern-en-light.png");
  const go = async (n: number) => { await pn.getByRole("tab", { name: "Pages", exact: true }).click(); await pn.locator("div.grid > button").nth(n - 1).click(); await pn.getByRole("tab", { name: "Layout", exact: true }).click(); await q.waitForTimeout(500); };
  const apply = async (n: number) => { const c = pn.getByLabel("I've looked at the crop and approve it"); if (await c.count()) await c.check(); const b = pn.getByRole("button", { name: "Apply to this page" }); const ok = await b.isEnabled(); check(ok, `English page ${n}: the layout can be applied`); if (ok) await b.click(); await q.waitForTimeout(900); };
  const lay = async (n: number, kind: string, fam: RegExp, fields: Record<string, string> = {}, tabs: string[] = [], shotName?: string) => {
    await go(n); await pn.getByLabel("Kind of page").selectOption(kind); await pn.getByRole("radio", { name: fam }).click();
    for (const t of tabs) await pn.getByRole("tab", { name: t, exact: true }).click();
    for (const [k, v] of Object.entries(fields)) await pn.getByLabel(k, { exact: true }).fill(v);
    await q.waitForTimeout(500); if (shotName) await shot(q, shotName); await apply(n);
  };
  await lay(1, "cover", /title band/i, { Title: LONG_EN });
  await lay(2, "picture-book", /Image above/);
  await lay(3, "picture-book", /panorama/, {}, ["Words below", "One page"]);
  await lay(4, "picture-book", /Illustration and text spread/, {}, ["Picture left"]);
  await lay(6, "coloring", /^Coloring page with a title/, { Title: "Color the little animal" }, [], "panel-coloring-en-light.png");
  await lay(7, "matter", /Closing page/, { Heading: ENB.end });
  for (let n = 1; n <= 7; n++) { await go(n); await q.waitForTimeout(500); await q.locator(".konvajs-content").first().screenshot({ path: path.join(OUT, "editor", `editor-modern-${String(n).padStart(2, "0")}.png`) }); }
  await q.getByRole("button", { name: "Book design", exact: true }).click();
  const en7 = await exportRenders("en-modern-coloring-standard", 7, [1, 6], { page: q, texts: [LONG_EN, ENB.texts.N2, ENB.texts.N4, ENB.texts.N6, "Color the little animal", ENB.end], words: ["Glow Lantern", "Pebble Creek", "Color the little animal"] });
  renderEn = en7.renders;
  check(en7.facts.flate >= 1 && en7.facts.jpeg >= 3, "photographs as JPEG, the coloring outline as lossless PNG (its lines are never blurred by compression)", JSON.stringify(en7.facts));
  await q.waitForTimeout(3000);
  await c4.close();
  const { data } = await A.from("books").select("pages, design").eq("id", BOOK_EN).single();
  const en = (data as { pages: P[] }).pages;
  check((data as { design: { preset: string } | null }).design?.preset === "modern-clean", "the English book is saved with the Modern Editorial theme");
  const ct = en[0].objects.find((o) => o.slot === "title");
  check(ct?.text === LONG_EN && ct.x >= 0 && ct.x + ct.width <= S && ct.y + ct.height <= S, "a long English title fits the cover band", JSON.stringify(ct && { size: ct.fontSize, y: ct.y, h: ct.height }));
  const col = en[5];
  const art = col.objects.find((o) => o.slot === "art");
  const words = col.objects.filter((o) => o.kind === "text");
  check(col.editorial?.layout === "coloring.titled" && Boolean(art) && words.length === 1 && words[0].text === "Color the little animal", "the coloring page keeps one plain title and the outline picture", JSON.stringify(words.map((w) => w.text)));
  check(Boolean(art) && R(art!).l >= 43 - 0.5 && R(art!).r <= S - 43 + 0.5 && Math.abs(art!.width - art!.height) < 0.5, "the coloring outline keeps its wide white margins and its proportions");
  if (renderEn[5]) {
    const { data: px, info } = await sharp(renderEn[5]).raw().toBuffer({ resolveWithObject: true });
    let tinted = 0;
    for (let i = 0; i < px.length; i += info.channels) if (Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2]) > 40) tinted++;
    check(tinted / (info.width * info.height) < 0.002, "the exported coloring page is black lines on white only (no theme colour leaks onto it)", `${(100 * tinted / (info.width * info.height)).toFixed(3)}% coloured pixels`);
  }
}

// ---- contact sheets (from the exported PDF pages) and the before / after sheet
async function sheet(files: string[], out: string, labels?: string[]) {
  const tile = 300, gap = 16, cols = 4, lab = labels ? 26 : 0;
  const rows = Math.ceil(files.length / cols);
  const comps = (await Promise.all(files.map(async (f, i) => {
    const left = gap + (i % cols) * (tile + gap), top = gap + Math.floor(i / cols) * (tile + gap + lab);
    const c: { input: Buffer; left: number; top: number }[] = [{ input: await sharp(f).resize(tile, tile, { fit: "contain", background: "#ffffff" }).png().toBuffer(), left, top: top + lab }];
    if (labels) c.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${tile}" height="${lab}"><text x="0" y="18" font-family="Helvetica" font-size="15" fill="#333">${labels[i]}</text></svg>`), left, top });
    return c;
  }))).flat();
  await sharp({ create: { width: gap + cols * (tile + gap), height: gap + rows * (tile + gap + lab), channels: 3, background: "#d9d4cc" } }).composite(comps).png().toFile(path.join(OUT, out));
}
const pagesOf = (re: RegExp) => fs.readdirSync(path.join(OUT, "pages")).filter((f) => re.test(f)).sort().map((f) => path.join(OUT, "pages", f));
for (const [i, r] of legacyRenders.entries()) fs.writeFileSync(path.join(OUT, "pages", `pdf-legacy-${String(i + 1).padStart(2, "0")}.png`), await sharp(r).resize(1200).png().toBuffer());
await sheet(pagesOf(/^pdf-el-classic-standard-\d+\.png$/), "contact-sheet-classic.png");
await sheet(pagesOf(/^pdf-el-immersive-standard-\d+\.png$/), "contact-sheet-immersive.png");
await sheet(pagesOf(/^pdf-en-modern-coloring-standard-\d+\.png$/), "contact-sheet-modern-coloring.png");
await sheet(pagesOf(/^pdf-legacy-\d+\.png$/), "contact-sheet-legacy-free-pages.png");
/** Two columns, a row per page: left and right pictures with their labels. */
async function pairSheet(rows: [string, string, string][], left: string, right: string, out: string): Promise<number> {
  const tile = 420, gap = 16, lab = 26;
  const ok2 = rows.filter(([, a, b]) => fs.existsSync(a) && fs.existsSync(b));
  const label = (t: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${tile}" height="${lab}"><text x="0" y="18" font-family="Helvetica" font-size="15" fill="#333">${t.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</text></svg>`);
  const comps = (await Promise.all(ok2.map(async ([name, a, b], r) => {
    const top = gap + r * (tile + gap + lab);
    return [
      { input: label(`${name} — ${left}`), left: gap, top },
      { input: await sharp(a).resize(tile, tile, { fit: "contain", background: "#ffffff" }).png().toBuffer(), left: gap, top: top + lab },
      { input: label(`${name} — ${right}`), left: 2 * gap + tile, top },
      { input: await sharp(b).resize(tile, tile, { fit: "contain", background: "#ffffff" }).png().toBuffer(), left: 2 * gap + tile, top: top + lab },
    ];
  }))).flat();
  await sharp({ create: { width: 3 * gap + 2 * tile, height: gap + ok2.length * (tile + gap + lab), channels: 3, background: "#d9d4cc" } }).composite(comps).png().toFile(path.join(OUT, out));
  return ok2.length;
}
const nn = (n: number) => String(n).padStart(2, "0");
const P21 = (f: string) => path.join(PHASE21, "pages", f);
const P3 = (f: string) => path.join(OUT, "pages", f);
const classicRows: [string, number][] = [["cover", 1], ["title page", 2], ["dedication", 3], ["N1 full art", 4], ["N2", 5], ["N3 framed", 6], ["N4 panorama", 7], ["N5", 8], ["N6 picture", 10], ["closing", 12]];
const baClassic = await pairSheet(classicRows.map(([name, n]) => [name, P21(`pdf-el-classic-${nn(n)}.png`), P3(`pdf-el-classic-standard-${nn(n)}.png`)]), "Phase 2.1", "Phase 3 (Standard)", "before-after-classic.png");
// The immersive copy left out its interlude (page 9): later pages are one earlier in phase 3.
const baImm = await pairSheet(classicRows.map(([name, n]) => [name, P21(`pdf-el-immersive-${nn(n)}.png`), P3(`pdf-el-immersive-standard-${nn(n <= 8 ? n : n - 1)}.png`)]), "Phase 2.1", "Phase 3 (Standard)", "before-after-immersive.png");
const baModern = await pairSheet([["cover", P21("pdf-modern-01.png"), P3("pdf-en-modern-coloring-standard-01.png")], ["N2", P21("pdf-modern-03.png"), P3("pdf-en-modern-coloring-standard-02.png")], ["N4", P21("pdf-modern-04.png"), P3("pdf-en-modern-coloring-standard-03.png")], ["coloring", P21("pdf-modern-07.png"), P3("pdf-en-modern-coloring-standard-06.png")], ["closing", P21("pdf-modern-08.png"), P3("pdf-en-modern-coloring-standard-07.png")]], "Phase 2.1", "Phase 3 (Standard)", "before-after-modern-coloring.png");
const fid = await pairSheet([1, 3, 4, 5, 8, 12].map((n) => [`page ${n}`, path.join(OUT, "editor", `editor-el-classic-${nn(n)}.png`), P3(`pdf-el-classic-standard-${nn(n)}.png`)]), "editor canvas", "exported PDF (reader)", "fidelity-editor-vs-pdf-classic.png");
check(baClassic === 10 && baImm === 10 && baModern === 5 && fid === 6, "before / after sheets against phase 2.1's exported pages, and editor-vs-PDF", JSON.stringify({ baClassic, baImm, baModern, fid }));
const before21 = JSON.parse(fs.readFileSync(path.join(PHASE21, "run.json"), "utf8")).exports as Record<string, { pages: number; bytes: number }>;
const sizes = {
  "Storybook Classic, 12 pp": { phase21: before21["el-classic"]?.bytes, standard: renderInfo["el-classic-standard"]?.bytes, high: renderInfo["el-classic-high"]?.bytes },
  "Immersive, 11 pp (2.1: 12 pp)": { phase21: before21["el-immersive"]?.bytes, standard: renderInfo["el-immersive-standard"]?.bytes },
  "Modern + Coloring, 7 pp (2.1: 8 pp)": { phase21: before21["modern"]?.bytes, standard: renderInfo["en-modern-coloring-standard"]?.bytes },
  "Legacy free pages, 11 pp": { standard: legacyPdf?.length ?? 0 },
};
const classicStdBytes = Number(renderInfo["el-classic-standard"]?.bytes ?? 0);
check(classicStdBytes > 0 && classicStdBytes < 15 * 1024 * 1024 && classicStdBytes < (before21["el-classic"]?.bytes ?? 0) / 4, "the 12-page Standard PDF is well under 15 MB (phase 2.1: ~57 MB)", `${(classicStdBytes / 1048576).toFixed(2)} MB`);

await browser.close();
const mockAfter = (await call(`${MOCK}/__mock/calls`)).body as unknown as Record<string, number>;
const counters = (m: Record<string, unknown>) => JSON.stringify(Object.fromEntries(Object.entries(m).filter(([, v]) => typeof v === "number")));
check(counters(mockAfter) === counters(mockBefore), "no AI provider was called (mock counters unchanged)", counters(mockAfter));
check(blocked.length === 0, "nothing tried to reach any other outside host", blocked.slice(0, 5).join(" "));
check(errors.filter((e) => !/ResizeObserver/.test(e)).length === 0, "no page errors", errors.join(" | ").slice(0, 600));
console.log(`font requests allowed (book faces, GET only): ${fontRequests.length} (${[...new Set(fontRequests)].join(", ")})`);
fs.writeFileSync(path.join(OUT, "run.json"), JSON.stringify({ run: RUN, books: { classic: BOOK_EL, immersive: BOOK_IMM, legacyCopy: BOOK_LEGACY, modernAndColoring: BOOK_EN }, pictures: Object.fromEntries(Object.entries(PIC).map(([k, v]) => [k, { sha: v.sha, size: `${v.w}x${v.h}`, file: FILES[k] ?? "stampLibrary.ts ANIMAL_SVG (rasterised)" }])), themes: { classic: "classic-storybook", immersive: "immersive", modern: "modern-clean" }, exports: renderInfo, sizes, fidelity, legacy: { pages: legacyRead.info.pageCount, bytes: legacyPdf?.length ?? 0, summary: legacyExport.summary }, fontRequests: fontRequests.length, blocked: blocked.length, at: new Date().toISOString() }, null, 2));
// The books are evidence only while the test runs (the renders and screenshots above are kept); other suites count alice's books.
if (!process.env.PW_KEEP_EDITORIAL_BOOKS) await cleanUp(RUN);
const leftover = ((await A.from("books").select("title")).data ?? []).filter((b: { title: string }) => b.title.startsWith(`${RUN} `)).length;
check(process.env.PW_KEEP_EDITORIAL_BOOKS ? true : leftover === 0, "the test's books and review rows are removed afterwards", `${leftover} left`);
fs.rmSync(TOOLS, { recursive: true, force: true });
finish("browser-editorial");
