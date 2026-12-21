// The professional edition, end to end through the real UI: a new digital picture book starts as the
// professional edition (Premium Watercolor, the Immersive theme with adaptive composition, a closing page
// with the title and ornament only). From an idea alone, the studio guides the person to a Visual Bible
// prepared from the book's own cast and sheets, then to the approved storyboard, before any page is drawn.
// Every picture request then carries the Bible and the art direction (the cover the Bible, never the
// storyboard, and never the title as something to draw). The paid high-quality finals wait for the
// person's quality review; once every draft is approved they are drawn (mocked: Lina's stored 4K Pro
// pictures) with the same look. The book is made and exported as a high-quality digital PDF whose
// Greek text is real, extractable Unicode.
// Pictures: the Gold Standard drafts of "Lina" (PW_LINA_DIR, default ~/pagewright-staging-native/gold-standard)
// or, where they aren't on this machine, the clean benchmark illustrations in docs/. Every AI and Supabase
// request is mocked; any other /api request is refused and fails the test. Nothing here is paid.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { BASE, launch, newPage, check, noPageErrors } from "./harness.mjs";
import { mockSupabase, bookRow, TEST_USER, SUPABASE_BASE } from "./mockSupabase.mjs";
import { pdfPagesText } from "./pdfText.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const LINA = process.env.PW_LINA_DIR ?? path.join(os.homedir(), "pagewright-staging-native/gold-standard");
const lina = fs.existsSync(path.join(LINA, "drafts/originals/draft-1-cover.png"));
const DOCS = path.join(root, "docs/pagewright-2/benchmark/final/live/originals");
const FILES = lina
  ? { cover: "drafts/originals/draft-1-cover.png", close: "drafts/originals/draft-2-closeup.png", stream: "drafts/originals/draft-3-stream.png", climax: "drafts/originals/draft-4-climax.png", "sheet-lina": "sheets/originals/sheet-lina.png", "sheet-hh": "sheets/originals/sheet-hedgehog.png" }
  : { cover: "N2-directed.png", close: "L2-legacy.png", stream: "N4-directed.png", climax: "N3-directed.png", "sheet-lina": "L2-legacy.png", "sheet-hh": "L3-legacy.png" };
const fileOf = (k) => path.join(lina ? LINA : DOCS, FILES[k]);
// The stored 4K Pro pictures of the benchmark (no new call); without them the drafts stand in.
const FINALS = { cover: "finals/gate/originals/final-1-cover.png", close: "finals/gate/originals/final-2-closeup.png", stream: "finals/gate/originals/final-3-stream.png", climax: "finals/gate-climax/originals/final-4-climax-b.png" };
const finalOf = (k) => (lina && fs.existsSync(path.join(LINA, FINALS[k])) ? path.join(LINA, FINALS[k]) : fileOf(k));
// Required fixtures (not in git): without them the test stops here, naming what is missing.
const missing = Object.keys(FILES).map(fileOf).filter((f) => !fs.existsSync(f));
if (missing.length) {
  console.error(`professional-publisher needs its picture fixtures: set PW_LINA_DIR to the Lina Gold Standard folder (drafts/, sheets/, finals/) or provide ${DOCS}. Missing: ${missing.join(", ")}`);
  process.exit(1);
}
console.log(`pictures: ${lina ? "the Gold Standard Lina drafts" : "the docs benchmark illustrations (Lina's files are not on this machine)"}`);

// The review the server would store (lib/qualityReviewRun.ts), with the app's own engine version: an older one reads as stale.
const ENGINE = /REVIEW_ENGINE_VERSION = "([^"]+)"/.exec(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../src/lib/qualityReview.ts"), "utf8"))[1];
const title = "Η Λίνα και το μικρό φεγγάρι";
const plan = {
  title,
  ageGroup: "3-5",
  cast: [
    { id: "lina", name: "Λίνα", look: "a small cream rabbit with one upright ear and one soft folded ear, blue overalls" },
    { id: "hh", name: "Αγκαθούλης", look: "a round hedgehog with warm brown spines" },
  ],
  pages: [
    { text: "Η Λίνα κράτησε το μικρό φεγγάρι κοντά στην καρδιά της.", scene: "Emotional close-up: Lina cradles the tiny glowing moon", cast: ["lina"], shot: "close", layout: "full", textPlace: "top" },
    { text: "Δίπλα στο ρυάκι, ο Αγκαθούλης της έδειξε τον δρόμο.", scene: "A rich forest stream: Lina and the hedgehog on stepping stones", cast: ["lina", "hh"], shot: "wide", layout: "full", textPlace: "top" },
    { text: "«Καλό ταξίδι, μικρό φεγγάρι!»", scene: "Climax at night on a hilltop: Lina releases the moon", cast: ["lina"], shot: "medium", layout: "full", textPlace: "bottom" },
  ],
  blurb: "Μια μικρή λαγουδίτσα και ένα φεγγάρι που πρέπει να γυρίσει στον ουρανό.",
  dedication: "Για όσους κοιτούν τον ουρανό.",
};
const pngSize = (buf) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];

const b = await launch();
const p = await newPage(b, { viewport: { width: 1440, height: 1000 }, acceptDialogs: true });
const refused = [];
await p.route(`${BASE}/api/**`, (route) => {
  refused.push(route.request().url());
  return route.abort("blockedbyclient");
});
const db = await mockSupabase(p, { books: [bookRow()] });
db.usage = { used: 0, limit: 60, extra: 0, plan: "pro" };
db.storage = {};
db.series = [];
db.sessions = [];
db.bibles = [];
db.bibleVersions = [];
db.directions = [];
db.reviews = { rows: [], decisions: [] };

const art = [];
await p.route(`${BASE}/api/plan-picture-book`, (route) => route.fulfill({ json: { plan } }));
await p.route(`${BASE}/api/check-page`, (route) => route.fulfill({ json: { problems: [] } }));
// The quality review's inspection (the real route measures the stored picture, no AI): a clean review to be decided by a person.
await p.route(`${BASE}/api/quality-review`, (route) => {
  const q = route.request().postDataJSON();
  const now = new Date().toISOString();
  const row = { id: crypto.randomUUID(), asset_id: q.assetId, image_sha256: /([0-9a-f]{64})/.exec(q.assetId)?.[1] ?? "", subject: q.subject, category: q.category, engine_version: ENGINE, bible: q.bible ? { id: q.bible.bibleId, version: q.bible.version, fingerprint: q.bible.fingerprint } : null, storyboard: q.storyboardVersion && q.sessionId ? { id: q.sessionId, version: q.storyboardVersion, fingerprint: "fixture" } : null, state: "needs_review", findings: [], provenance: { computedBy: "server" }, previous_review_id: null, session_id: q.sessionId ?? null, created_at: now, updated_at: now };
  db.reviews.rows = db.reviews.rows.filter((r) => !(r.subject === row.subject && r.session_id === row.session_id)).concat(row);
  const review = { id: row.id, assetId: row.asset_id, imageSha256: row.image_sha256, subject: row.subject, category: row.category, engineVersion: row.engine_version, bible: row.bible, storyboard: row.storyboard, state: row.state, findings: [], provenance: row.provenance, previousReviewId: null };
  return route.fulfill({ json: { persisted: true, review } });
});
await p.route(`${BASE}/api/picture-book-art`, (route) => {
  const body = route.request().postDataJSON();
  art.push(body);
  const s = body.page?.scene ?? "";
  const key = body.kind === "sheet" ? (body.member?.id === "hh" ? "sheet-hh" : "sheet-lina") : /front cover/.test(s) ? "cover" : /close-up/.test(s) ? "close" : /stream/.test(s) ? "stream" : "climax";
  const final = body.kind === "final";
  const bytes = fs.readFileSync(final ? finalOf(key) : fileOf(key));
  const [w, h] = pngSize(bytes);
  const id = `book-images/${TEST_USER.id}/${createHash("sha256").update(bytes).digest("hex")}.png`;
  db.storage[id] = { type: "image/png", body: bytes };
  const url = `${SUPABASE_BASE}/storage/v1/object/public/${id}`;
  const meta = final
    ? { provider: "google", model: "gemini-3-pro-image", width: w, height: h, requestedQuality: "print", requestedSize: "4K", deliveredSize: w >= 3500 ? "4K" : "1K", costUsd: 0, promptVersion: "fixture", referenceIds: [], createdAt: new Date().toISOString() }
    : { provider: "google", model: "gemini-2.5-flash-image", width: w, height: h, requestedQuality: "draft", deliveredSize: "1K", costUsd: 0, promptVersion: "fixture", referenceIds: [], createdAt: new Date().toISOString() };
  return route.fulfill({ json: { asset: { id, url, private: false }, meta, src: url, width: w, height: h, provider: "google" } });
});

await p.goto(`${BASE}/studio`);
await p.waitForTimeout(1500);
await p.getByRole("button", { name: /Picture book studio/ }).click();
const dialog = p.getByRole("dialog", { name: "Picture book studio" });

console.log("── a new digital book is the professional edition, with no technical choices to make");
check((await dialog.getByLabel("Edition").inputValue()) === "digital" && (await dialog.getByLabel("Creation").inputValue()) === "pro", "a new digital picture book starts as the professional edition");
check((await dialog.getByLabel("Page design").inputValue()) === "immersive", "…laid out in the Immersive theme (adaptive full-page composition)");
check((await dialog.getByLabel("Closing page").inputValue()) === "plain", "…closing on the title and the theme's ornament (no repeat of the cover)");
await dialog.getByLabel("What's the story about?").fill("Μια μικρή λαγουδίτσα βρίσκει ένα πεσμένο φεγγαράκι και το βοηθά να γυρίσει στον ουρανό");
await dialog.getByLabel("Language of the story").selectOption("el");
await dialog.getByLabel("Author").fill("Εργαστήρι Pagewright");
await dialog.getByRole("button", { name: "Write the story" }).click();
await dialog.getByRole("textbox", { name: "Page 1 text" }).waitFor({ timeout: 30000 });

console.log("── guided: the Visual Bible from the book's own cast, then the storyboard, before any page");
await dialog.getByRole("button", { name: "Draw the characters" }).click();
await dialog.getByRole("button", { name: "Draw the pages" }).waitFor({ timeout: 30000 });
await p.waitForFunction(() => !document.querySelector('[role="dialog"] .animate-spin'), null, { timeout: 30000 });
const next = dialog.getByTestId("pro-next");
check((await next.innerText()).includes("Next: fix how the characters look") && (await dialog.getByRole("button", { name: "Draw the pages" }).isDisabled()), "no page is drawn before the Visual Bible: the next step is shown, with its button");
check(art.filter((r) => r.kind === "page").length === 0, "…and nothing was sent to be drawn");
await next.getByRole("button", { name: "Prepare the Visual Bible" }).click();
const approve = p.getByRole("button", { name: "Approve as version 1" });
await approve.waitFor({ timeout: 15000 });
await approve.click();
await p.getByText(/Approved as version 1/).waitFor({ timeout: 15000 });
const v1 = db.bibleVersions[0]?.content;
check(v1 && v1.characters.map((c) => c.id).join() === "lina,hh" && v1.characters.every((c) => c.references.length === 1 && c.references[0].asset.startsWith(`book-images/${TEST_USER.id}/`)) && /one upright ear/.test(v1.characters[0].fixed[0]), "the Bible was prepared from the cast and its model sheets (nothing typed by hand) and approved", v1?.characters?.map((c) => [c.id, c.references.length]));
await p.getByRole("dialog").filter({ hasText: /Approved as version 1/ }).getByRole("button", { name: "Close" }).last().click();
await next.getByText("Next: approve the storyboard").waitFor({ timeout: 10000 });
check(await dialog.getByRole("button", { name: "Draw the pages" }).isDisabled(), "with the Bible approved, the storyboard is next (pages still wait)");
await next.getByRole("button", { name: "Open the storyboard" }).click();
const board = dialog.getByTestId("storyboard");
await board.getByRole("button", { name: "Propose a storyboard (free)" }).click();
await board.getByRole("button", { name: "Approve all clean scenes" }).click();
await board.getByRole("button", { name: "Approve the storyboard" }).click();
await board.getByText(/Storyboard version 1 approved/).waitFor({ timeout: 15000 });
await dialog.getByRole("button", { name: "Draw the characters" }).click();
await dialog.getByRole("button", { name: "Draw the pages" }).waitFor({ timeout: 30000 });
check((await next.count()) === 0 && !(await dialog.getByRole("button", { name: "Draw the pages" }).isDisabled()), "with both approved, the pages can be drawn");

console.log("── every picture request carries the approved look");
await dialog.getByRole("button", { name: "Draw the pages" }).click();
await dialog.getByRole("button", { name: /Make the book/ }).first().waitFor({ timeout: 60000 });
await p.waitForFunction(() => !document.querySelector('[role="dialog"] .animate-spin'), null, { timeout: 60000 });
const pages = art.filter((r) => r.kind === "page");
const cover = pages.find((r) => /front cover/.test(r.page?.scene ?? ""));
const story = pages.filter((r) => r !== cover);
check(pages.length === 4 && cover && story.length === 3, "the cover and the three story pages were drawn", pages.length);
check(pages.every((r) => r.bible?.version === 1), "every page and the cover carry the approved Visual Bible (version 1)");
check(story.every((r) => r.direction?.version === 1) && !("direction" in cover), "story pages carry the approved storyboard; the cover never does");
check(pages.every((r) => JSON.stringify(r).includes("premium-watercolor")), "every request is drawn in Premium Watercolor");
check(!cover.page.scene.includes(title) && /do not draw|draw no letters/.test(cover.page.scene) && /title/.test(cover.page.scene), "the cover asks for a calm space for the title and never sends the title to be drawn", cover.page.scene);
check(refused.length === 0, "no request needed changing outside the app, and no other API was called", refused);

console.log("── the paid finals wait for the person's review");
const fin = dialog.getByRole("button", { name: /Finish in high quality/ });
check(await fin.isDisabled(), "high-quality finals are held until every draft has been reviewed");
await dialog.getByRole("button", { name: "Review the drafts first" }).click();
await dialog.getByRole("button", { name: "Check every page (free)" }).click();
const tabs = dialog.getByRole("tablist", { name: "Pages" }).getByRole("tab");
await p.waitForFunction(() => document.querySelectorAll('[role="dialog"] [role="tab"]').length >= 4, null, { timeout: 30000 });
const nTabs = await tabs.count();
for (let i = 0; i < nTabs; i++) {
  await tabs.nth(i).click();
  const approveBtn = dialog.getByRole("button", { name: "Approve", exact: true });
  await approveBtn.waitFor({ timeout: 20000 });
  await p.waitForFunction(() => [...document.querySelectorAll('[role="dialog"] button')].some((b) => b.textContent?.trim() === "Approve" && !b.disabled), null, { timeout: 20000 });
  await approveBtn.click();
  await p.waitForTimeout(400);
}
check(db.reviews.decisions.length === nTabs && db.reviews.decisions.every((d) => d.decision === "approve"), "a person approved every draft (the cover and the pages) in the quality review", db.reviews.decisions.length);
check(art.filter((r) => r.kind === "final").length === 0, "no final was requested before the review");
await p.waitForFunction(() => [...document.querySelectorAll('[role="dialog"] button')].some((b) => /Finish in high quality/.test(b.textContent ?? "") && !b.disabled), null, { timeout: 20000 });
// No narration in this book (its voice is a separate, paid service); the switch lives on the drafts step.
const narration = dialog.getByRole("switch", { name: /Narration/ });
if ((await narration.getAttribute("aria-checked")) === "true") await narration.click();
check((await narration.getAttribute("aria-checked")) === "false", "narration is off for this book");
await fin.click();
for (let i = 0; i < 240 && art.filter((r) => r.kind === "final").length < 4; i++) await p.waitForTimeout(250);
await p.waitForFunction(() => !document.querySelector('[role="dialog"] .animate-spin'), null, { timeout: 120000 });
const finals = art.filter((r) => r.kind === "final");
const finalCover = finals.find((r) => /front cover/.test(r.page?.scene ?? ""));
const draftOf = (r) => pages.find((d) => d.page?.scene === r.page?.scene);
check(finals.length === 4 && finalCover, "the cover and the three pages were finished once each", finals.length);
check(finals.every((r) => r.bible?.version === 1 && JSON.stringify(r).includes("premium-watercolor")), "every final keeps the approved Visual Bible and Premium Watercolor");
check(finals.filter((r) => r !== finalCover).every((r) => r.direction?.version === 1) && !("direction" in finalCover), "the finals keep the approved storyboard (never on the cover)");
check(finals.every((r) => draftOf(r) && r.page.layout === draftOf(r).page.layout && r.page.textPlace === draftOf(r).page.textPlace && r.page.shot === draftOf(r).page.shot && r.draftAsset), "each final repaints its own approved draft with the same composition (layout, words' place, shot)");
check(!finalCover.page.scene.includes(title), "the final cover still never sends the title to be drawn");

console.log("── the book and its digital PDF");
const before = new Set(db.books.map((x) => x.id));
await dialog.getByRole("button", { name: "Make the book", exact: true }).last().click();
await p.waitForURL(/\/studio\/editor\?book=/, { timeout: 60000 });
const book = db.books.find((x) => !before.has(x.id) && x.title === title);
check(book?.design?.preset === "immersive" || JSON.stringify(book?.design ?? {}).includes("immersive"), "the book is laid out in the Immersive theme");
const bookPages = book?.pages ?? [];
const layouts = bookPages.map((pg) => pg.editorial?.layout ?? "none");
check(layouts.some((l) => /full-art/.test(l)), "adaptive composition places at least one picture full-page", layouts);
const closing = bookPages.find((pg) => pg.editorial?.layout === "matter.closing");
check(closing && !closing.objects.some((o) => o.kind === "stamp" && o.src), "the closing page has the title and ornament only", closing?.objects?.map((o) => o.kind));
check(bookPages.filter((pg) => pg.objects?.some((o) => o.kind === "stamp" && o.src === bookPages[0]?.objects?.find((x) => x.kind === "stamp" && x.src)?.src)).length === 1, "the cover picture appears once in the book");
await p.waitForSelector("canvas", { timeout: 30000 });
await p.waitForTimeout(2500);
const dl = p.waitForEvent("download", { timeout: 240000 }).catch(() => null);
await p.getByRole("button", { name: "Export", exact: true }).first().click({ timeout: 20000 });
const exp = p.getByRole("dialog", { name: "Export digital PDF" });
await exp.getByTestId("qc-summary").waitFor({ timeout: 120000 });
const qc = await exp.innerText();
check(/check by eye|by eye/i.test(qc), "the quality check keeps the checks only a person can make separate from the measured ones");
await exp.getByRole("radio", { name: /High quality digital/ }).click();
check((await exp.getByRole("radio", { name: /High quality digital/ }).getAttribute("aria-checked")) === "true", "the high-quality digital export is chosen");
const exportBtn = exp.getByRole("button", { name: "Export PDF", exact: true });
if (await exportBtn.isDisabled()) await exp.getByRole("switch", { name: /Export anyway/ }).click();
await exportBtn.click();
const d = await dl;
const pdf = d ? fs.readFileSync(await d.path()) : null;
const text = pdf ? pdf.toString("latin1") : "";
check(pdf && /\/FontFile2/.test(text) && /\/ToUnicode/.test(text), "the digital PDF embeds its fonts with Unicode maps (real, selectable text)", pdf?.length);
const flat = (x) => x.replace(/\s+/g, "");
const pagesText = pdf ? pdfPagesText(pdf) : [];
const allText = flat(pagesText.join(""));
check(pagesText.length >= plan.pages.length + 2, "the PDF has the cover, the story pages and the closing page", pagesText.length);
check(allText.includes(flat(title)), "the Greek title reads back from the PDF as text", pagesText[0]?.replace(/\s+/g, " "));
for (const pg of plan.pages) check(allText.includes(flat(pg.text)), `the Greek page text reads back from the PDF: ${pg.text}`, pagesText.map((x) => x.replace(/\s+/g, " ").slice(0, 80)));
noPageErrors(p);
await b.close();
