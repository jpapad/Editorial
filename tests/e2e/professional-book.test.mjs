// The professional default, end to end through the real UI and the real digital PDF exporter:
// a Greek picture book made in the picture-book studio from the clean benchmark illustrations
// (docs/pagewright-2/benchmark/final/live/originals — nothing is drawn: the picture route is mocked
// and answers with those files), laid out automatically in its editorial theme, checked by the
// quality control and exported as a digital PDF. Then the same book as a PRINT book (unchanged
// print path), and its digital edition made as a copy — the print book left as it was.
// Every AI and Supabase request is mocked; any other /api request is refused and fails the test.
// Artifacts (PDFs and screenshots): docs/pagewright-2/benchmark/pro-default/.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { BASE, launch, newPage, check, noPageErrors } from "./harness.mjs";
import { mockSupabase, bookRow, TEST_USER, SUPABASE_BASE } from "./mockSupabase.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ORIG = path.join(root, "docs/pagewright-2/benchmark/final/live/originals");
const OUT = path.join(root, "docs/pagewright-2/benchmark/pro-default");
fs.mkdirSync(path.join(OUT, "pdfs"), { recursive: true });
fs.mkdirSync(path.join(OUT, "screenshots"), { recursive: true });
const shotPath = (name) => path.join(OUT, "screenshots", name);

const plan = {
  title: "Ο Πιπ και το μικρό φανάρι",
  ageGroup: "3-5",
  cast: [
    { id: "pip", name: "Πιπ", look: "a small orange fox with a teal scarf" },
    { id: "moss", name: "Μος", look: "a small hedgehog in a yellow raincoat" },
  ],
  pages: [
    { text: "Στην άκρη του δάσους, ο μικρός *Πιπ* βγαίνει από τη στρογγυλή πράσινη πόρτα του.", scene: "fox at the round door in the forest", cast: ["pip"], shot: "wide", layout: "full", textPlace: "top" },
    { text: "Η φωλιά του είναι κρυμμένη κάτω από μια μεγάλη, γέρικη βελανιδιά.", scene: "the tree house under the old oak", cast: ["pip"], shot: "wide", layout: "full", textPlace: "top" },
    { text: "Εκεί τον περιμένει η καλύτερή του φίλη, η Μος, με το κίτρινο αδιάβροχό της.", scene: "fox and hedgehog hugging", cast: ["pip", "moss"], shot: "medium", layout: "framed", textPlace: "bottom", bubble: { who: "moss", text: "Καλημέρα, Πιπ!" } },
    { text: "Μαζί πηδούν από πέτρα σε πέτρα πάνω από το *ρυάκι*.", scene: "fox jumping across the stream", cast: ["pip"], shot: "wide", layout: "spread", textPlace: "top" },
    { text: "Ο Πιπ κρατά ψηλά το μικρό του φανάρι. «Δεν φοβάμαι το σκοτάδι!»", scene: "fox holding up the lantern", cast: ["pip"], shot: "close", layout: "spot", textPlace: "top" },
    { text: "Το βράδυ γυρίζουν στο σπιτάκι με την αχυρένια σκεπή, κουρασμένοι και *χαρούμενοι*.", scene: "the two friends at the thatched cottage", cast: ["pip", "moss"], shot: "wide", layout: "full", textPlace: "bottom" },
  ],
  blurb: "Ένας μικρός αλεπουδάκος, μια φίλη και ένα φανάρι για τον δρόμο της επιστροφής.",
  dedication: "Για όσους κρατούν ένα φανάρι για τους φίλους τους.",
};
// The clean benchmark illustrations, by scene (the cover first; a run may give its own cover picture).
const FILES = {
  cover: "N2-directed.png",
  "fox at the round door in the forest": "L1-legacy.png",
  "the tree house under the old oak": "N1-directed.png",
  "fox and hedgehog hugging": "L3-legacy.png",
  "fox jumping across the stream": "N4-directed.png",
  "fox holding up the lantern": "L2-legacy.png",
  "the two friends at the thatched cottage": "N3-directed.png",
  sheet: "L2-legacy.png",
};
const pngSize = (buf) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];

const b = await launch();
const p = await newPage(b, { viewport: { width: 1440, height: 1000 }, acceptDialogs: true });
// Registered first, so every specific mock below takes precedence: any other /api call is refused (and fails the test).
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

const requests = { plan: [], art: [] };
await p.route(`${BASE}/api/plan-picture-book`, (route) => {
  requests.plan.push(route.request().postDataJSON());
  return route.fulfill({ json: { plan } });
});
await p.route(`${BASE}/api/picture-book-art`, (route) => {
  const body = route.request().postDataJSON();
  requests.art.push(body);
  const file = body.kind === "sheet" ? FILES.sheet : /front cover/.test(body.page?.scene ?? "") ? coverFile : FILES[body.page?.scene] ?? FILES.cover;
  const bytes = fs.readFileSync(path.join(ORIG, file));
  const [w, h] = pngSize(bytes);
  const id = `book-images/${TEST_USER.id}/${createHash("sha256").update(bytes).digest("hex")}.png`;
  db.storage[id] = { type: "image/png", body: bytes };
  const meta = { provider: "google", model: "gemini-2.5-flash-image", width: w, height: h, requestedQuality: "draft", deliveredSize: "1K", costUsd: 0, promptVersion: "benchmark-fixture", referenceIds: [], createdAt: new Date().toISOString() };
  const url = `${SUPABASE_BASE}/storage/v1/object/public/${id}`;
  return route.fulfill({ json: { asset: { id, url, private: false }, meta, src: url, width: w, height: h, provider: "google" } });
});
await p.route(`${BASE}/api/check-page`, (route) => route.fulfill({ json: { problems: [] } }));

/** The studio, from the idea to the book in the editor. Returns the saved book row. */
let coverFile = "N2-directed.png";
async function makeBook(edition, theme, frontMatter = "full") {
  await p.goto(`${BASE}/studio`);
  await p.waitForTimeout(1500);
  await p.getByRole("button", { name: /Picture book studio/ }).click();
  const dialog = p.getByRole("dialog", { name: "Picture book studio" });
  await dialog.getByLabel("What's the story about?").fill("A little fox, his friend the hedgehog and a lantern for the way home");
  await dialog.getByLabel("Language of the story").selectOption("el");
  check((await dialog.getByLabel("Creation").inputValue()) === "pro", "a new digital book is made as the professional edition by default");
  // This test follows quick creation (its earlier defaults); the professional edition has its own test (professional-publisher).
  await dialog.getByLabel("Creation").selectOption("quick");
  await dialog.getByRole("radio", { name: "Gouache", exact: true }).click();
  await dialog.getByLabel("Author").fill("Εργαστήρι Pagewright");
  check((await dialog.getByLabel("Edition").inputValue()) === "digital", "a new book starts as a digital book (the default)");
  if (edition === "print") await dialog.getByLabel("Edition").selectOption("print");
  else {
    check((await dialog.getByLabel("Page design").inputValue()) === "classic-storybook", "…in the approved theme by default (Storybook Classic)");
    if (theme !== "classic-storybook") await dialog.getByLabel("Page design").selectOption(theme);
    check((await dialog.getByLabel("Opening pages").inputValue()) === "full" && (await dialog.getByLabel("Closing page").inputValue()) === "art", "…with the full opening pages and an illustrated closing page by default");
    if (frontMatter !== "full") await dialog.getByLabel("Opening pages").selectOption(frontMatter);
  }
  await p.screenshot({ path: shotPath(`studio-setup-${edition}-${theme}.png`) });
  await dialog.getByRole("button", { name: "Write the story" }).click();
  await dialog.getByRole("textbox", { name: "Page 1 text" }).waitFor({ timeout: 30000 });
  await dialog.getByRole("button", { name: "Draw the characters" }).click();
  await dialog.getByRole("button", { name: "Draw the pages" }).waitFor({ timeout: 30000 });
  await p.waitForFunction(() => !document.querySelector('[role="dialog"] .animate-spin'), null, { timeout: 30000 });
  await dialog.getByRole("button", { name: "Draw the pages" }).click();
  await dialog.getByRole("button", { name: /Make the book/ }).first().waitFor({ timeout: 60000 });
  await p.waitForFunction(() => document.querySelectorAll('[role="dialog"] li img').length >= 7, null, { timeout: 60000 });
  const narration = dialog.getByRole("switch", { name: /Narration/ });
  if ((await narration.count()) && (await narration.getAttribute("aria-checked")) === "true") await narration.click();
  const before = new Set(db.books.map((x) => x.id));
  await dialog.getByRole("button", { name: /Make the book/ }).last().click();
  await p.waitForURL(/\/studio\/editor\?book=/, { timeout: 60000 });
  const book = db.books.find((x) => !before.has(x.id) && x.title === plan.title);
  await p.waitForSelector("canvas", { timeout: 30000 });
  await p.waitForTimeout(2500);
  return book;
}

/** The editor's Export → the digital PDF dialog (with its quality check) → the downloaded PDF. */
async function exportDigital(tag) {
  const dl = p.waitForEvent("download", { timeout: 240000 }).catch(() => null);
  await p.getByRole("button", { name: "Export", exact: true }).first().click({ timeout: 20000 });
  const dialog = p.getByRole("dialog", { name: "Export digital PDF" });
  await dialog.waitFor({ timeout: 15000 });
  await dialog.getByTestId("qc-summary").waitFor({ timeout: 120000 });
  const summary = await dialog.getByTestId("qc-summary").innerText();
  await p.screenshot({ path: shotPath(`qc-${tag}.png`) });
  const exportBtn = dialog.getByRole("button", { name: "Export PDF", exact: true });
  const held = await exportBtn.isDisabled();
  if (held) await dialog.getByRole("switch", { name: /Export anyway/ }).click();
  await exportBtn.click();
  const d = await dl;
  await dialog.getByText(/Downloaded /).waitFor({ timeout: 60000 }).catch(() => {});
  const done = (await dialog.getByRole("status").last().innerText().catch(() => "")).replace(/\n/g, " | ");
  await p.screenshot({ path: shotPath(`export-done-${tag}.png`) });
  const pdf = d ? fs.readFileSync(await d.path()) : null;
  if (pdf) fs.writeFileSync(path.join(OUT, "pdfs", `${tag}.pdf`), pdf);
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click().catch(() => {});
  return { pdf, summary, held, done };
}

const results = {};
// Classic: the full opening pages, a cover picture with soft white edges (the safe framed cover).
// Immersive: the compact opening. Its cover is full-page (title on a gradient) only when the picture has a calm part
// for the title; none of the clean benchmark pictures has one (each is a centred composition), so it stays framed.
for (const { theme, front, cover } of [
  { theme: "classic-storybook", front: "full", cover: "N2-directed.png" },
  { theme: "immersive", front: "compact", cover: "N2-directed.png" },
]) {
  coverFile = cover;
  const book = await makeBook("digital", theme, front);
  const pages = book?.pages ?? [];
  const layouts = pages.map((pg) => pg.editorial?.layout ?? "none");
  check(book && book.bleed === false && book.design?.preset === theme, `${theme}: saved as a digital book (no bleed) with its theme`, JSON.stringify({ bleed: book?.bleed, preset: book?.design?.preset }));
  const full = front === "full";
  const S = full ? 4 : 3;
  check(pages.length === S + 7 && !pages.some((pg) => pg.isBlankBack || !pg.objects.length), `${theme}: exactly ${S + 7} pages — cover, ${full ? "title, copyright, dedication" : "title, dedication with copyright"}, 6 story pages, closing — none blank`, layouts.join(" "));
  const opening = full ? layouts[2] === "matter.copyright" && layouts[3] === "matter.dedication" : layouts[2] === "matter.dedication-copyright";
  check(layouts[0]?.startsWith("cover.") && layouts[1] === "matter.title" && opening && layouts[S + 6] === "matter.closing", `${theme}: the professional front and back matter (${front} opening)`, layouts.join(" "));
  const allText = pages.flatMap((pg) => pg.objects).filter((o) => o.kind === "text").map((o) => o.text);
  check(allText.includes(`© ${new Date().getFullYear()} Εργαστήρι Pagewright`) && !allText.some((x) => /επιφύλαξη|εικονογράφηση:/i.test(x)), `${theme}: copyright only from what was given (the author's name and the year) — no legal wording or credits made up`);
  const closing = pages[S + 6];
  check(closing.objects.some((o) => o.kind === "stamp" && o.slot === "art" && o.width < closing.space.width * 0.5) && closing.objects.some((o) => o.kind === "text" && o.text === "Τέλος"), `${theme}: a composed closing page — the cover picture small above "Τέλος"`);
  check(!pages.some((pg) => pg.objects.some((o) => o.kind === "stamp" && o.label === "speech bubble")) && allText.some((x) => x.includes("«Καλημέρα, Πιπ!»")), `${theme}: the spoken line set as editable story words, not a speech bubble (classic storybook style)`);
  if (theme === "immersive") {
    const fullCover = layouts[0] === "cover.full-art" && pages[0].objects.some((o) => o.kind === "shape" && o.slot === "scrim" && (o.gradient?.length ?? 0) >= 3);
    check(fullCover || layouts[0] === "cover.framed", "immersive: a full-page cover on a real gradient when the title has a calm place, else the safe framed cover", layouts[0]);
    check(pages[S + 4].objects.some((o) => o.kind === "shape" && o.slot === "mat"), "immersive: the small picture sits on the theme's plate (no bare white square on the dark page)");
  } else check(layouts[0] === "cover.framed", "classic: a cover picture with soft white edges keeps the framed cover", layouts[0]);
  check(pages[0].objects.some((o) => o.kind === "stamp" && o.slot === "art") && pages[0].objects.some((o) => o.kind === "text" && o.text === plan.title), `${theme}: an illustrated cover with the real title`);
  check(layouts.slice(S, S + 6).every((l) => l.startsWith("pb.")) && layouts[S + 3] === "pb.panorama" && layouts[S + 4] === "pb.vignette", `${theme}: story pages laid out automatically (the double page as a panorama, the small picture as a vignette)`, layouts.slice(S, S + 6).join(" "));
  const params = pages.slice(S, S + 6).map((pg) => `${pg.editorial?.layout}${pg.editorial?.params?.artShare ? `@${pg.editorial.params.artShare}` : ""}${pg.editorial?.params?.textPlace ? `/${pg.editorial.params.textPlace}` : ""}`);
  check(params.every((x, i) => i === 0 || x !== params[i - 1]), `${theme}: a varied rhythm — no two story pages in a row with the same layout`, params.join(" "));
  check(pages.flatMap((pg) => pg.objects).filter((o) => o.kind === "stamp" && o.slot === "art").every((o) => !o.src.startsWith("data:")), `${theme}: pictures stay in storage (by link), not inside the book`);
  await p.screenshot({ path: shotPath(`editor-${theme}.png`) });
  const r = await exportDigital(`pip-digital-${theme}`);
  results[theme] = { pages: layouts, qc: r.summary, held: r.held, bytes: r.pdf?.length ?? 0, done: r.done };
  check(Boolean(r.pdf) && r.pdf.subarray(0, 5).toString() === "%PDF-", `${theme}: the existing digital exporter downloads a PDF`);
  check(r.pdf.length < 15 * 1024 * 1024, `${theme}: the file is small (${(r.pdf.length / 1024 / 1024).toFixed(2)} MB, under 15 MB)`);
  check(/0 error/.test(r.summary) && !r.held, `${theme}: the quality check finds no objective error`, r.summary);
}

// ---- the print path is unchanged, and an existing print book gets a digital edition as a copy
coverFile = "N2-directed.png";
const print = await makeBook("print", "classic-storybook");
check(print && print.bleed === true && !print.design, "a print book is still made the print way (bleed, the print layout, no theme)", JSON.stringify({ bleed: print?.bleed, design: Boolean(print?.design) }));
// The book's content (page snapshots the editor saves by itself are left out of the comparison).
const content = (pages) => JSON.stringify(pages.map(({ thumbnailDataUrl, ...pg }) => pg));
const printRow = () => db.books.find((x) => x.id === print.id);
const printPagesBefore = content(printRow().pages);
const thumbsBefore = printRow().pages.filter((pg) => pg.thumbnailDataUrl).length;
if (process.env.PRO_SKIP_EDITION !== "1") {
await p.getByRole("button", { name: "Make a digital edition (a copy)" }).click({ timeout: 20000 });
await p.waitForURL((u) => u.searchParams.get("book") && u.searchParams.get("book") !== print.id, { timeout: 60000 });
await p.waitForSelector("canvas", { timeout: 30000 });
await p.waitForTimeout(2500);
const edition = db.books.find((x) => x.id === new URL(p.url()).searchParams.get("book"));
const original = db.books.find((x) => x.id === print.id);
const changed = original.pages.map((pg, i) => (content([pg]) === content([JSON.parse(printPagesBefore)[i]]) ? null : i + 1)).filter(Boolean);
check(content(original.pages) === printPagesBefore && original.bleed === true && !original.design, "the print book is not changed by making its digital edition (pages, bleed, no theme)", JSON.stringify({ changed, thumbsBefore, thumbsAfter: original.pages.filter((pg) => pg.thumbnailDataUrl).length }));
const edLayouts = (edition?.pages ?? []).map((pg) => pg.editorial?.layout ?? "kept");
check(edition && edition.bleed === false && edition.design?.preset && edition.pages.every((pg) => !pg.isBlankBack && pg.objects.length), "the digital edition: a new book, no bleed, a theme, no blank pages", edLayouts.join(" "));
check(edLayouts[0]?.startsWith("cover.") && edLayouts.includes("matter.title") && edLayouts.at(-1) === "matter.closing", "…with an illustrated cover, the title page and the closing page", edLayouts.join(" "));
await p.screenshot({ path: shotPath("editor-digital-edition.png") });
const er = await exportDigital("pip-digital-edition-from-print");
results.edition = { pages: edLayouts, qc: er.summary, held: er.held, bytes: er.pdf?.length ?? 0, done: er.done };
check(Boolean(er.pdf) && er.pdf.length < 15 * 1024 * 1024, "the digital edition exports through the same exporter", String(er.pdf?.length));
}

check(refused.length === 0, "no request left the mocks (no AI, no real Supabase)", refused.join(" "));
check(requests.art.every((r) => r.kind === "sheet" || r.kind === "page"), "only the mocked picture route was asked for pictures (drafts and sheets — no finals)");
fs.writeFileSync(path.join(OUT, "run.json"), JSON.stringify(results, null, 2));
noPageErrors(p);
await b.close();
