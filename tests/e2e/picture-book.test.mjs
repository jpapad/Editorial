// The picture-book studio: idea + look → story (writing help, page kinds) →
// character sheets → drafts drawn from the sheets (check) → finals → the book
// laid out (front matter, a spread, words in color, {name} for a personalised
// book, the cover, bleed, pictures in storage). AI endpoints are mocked.
// Production reliability (phase 1A): the picture route answers with a storage
// reference and measured metadata; references go back by id, matched to the
// cast; every request has a job key (a retry reuses it); the session is saved
// and resumed; a page without a picture blocks the book; the label says what
// size really arrived.
import { createHash } from "node:crypto";
import { BASE, launch, newPage, check, shot, noPageErrors } from "./harness.mjs";
import { mockSupabase, bookRow, TEST_USER, SUPABASE_BASE } from "./mockSupabase.mjs";

const b = await launch();
const p = await newPage(b, { viewport: { width: 1440, height: 1000 } });
const db = await mockSupabase(p, { books: [bookRow()] });
db.usage = { used: 0, limit: 60, extra: 0, plan: "pro" };
db.storage = {};
db.series = [];
db.sessions = [];

const plan = {
  title: "Η Λένα και το φεγγάρι",
  ageGroup: "3-5",
  cast: [
    { id: "lena", name: "Λένα", look: "a 5-year-old girl with curly brown hair and a yellow raincoat" },
    { id: "cat", name: "Μίμης", look: "a small grey cat with a red collar" },
  ],
  pages: [
    { text: "Η Λένα κοιτάζει το *φεγγάρι*.", scene: "a girl at a window at night", cast: ["lena"], shot: "medium", layout: "full", textPlace: "top", bubble: { who: "lena", text: "Γεια σου, φεγγάρι!" } },
    { text: "Ο Μίμης νιαουρίζει.", scene: "a cat on a windowsill", cast: ["cat"], shot: "close", layout: "spot", textPlace: "top" },
    { text: "Πετάνε πάνω από την πόλη!", scene: "girl and cat flying over rooftops", cast: ["lena", "cat"], shot: "wide", layout: "spread", textPlace: "left" },
    { text: "Καληνύχτα, Λένα.", scene: "the girl asleep with the cat", cast: ["lena", "cat"], shot: "medium", layout: "framed", textPlace: "bottom" },
  ],
  blurb: "Μια νύχτα, η Λένα και ο Μίμης πετούν ως το φεγγάρι.",
  dedication: "Για τη Λένα",
};

await p.goto(`${BASE}/studio`);
await p.waitForTimeout(2000);
// Pictures the mocks hand back: a light sky over a busy bottom (square) and a wide one.
const pictures = await p.evaluate(() => {
  const make = (w, h) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const x = c.getContext("2d");
    x.fillStyle = "#cfe6ff";
    x.fillRect(0, 0, w, h);
    for (let i = 0; i < 400; i++) {
      x.fillStyle = `hsl(${(i * 37) % 360} 60% 40%)`;
      x.fillRect((i * 53) % w, h * 0.55 + ((i * 29) % (h * 0.45)), 9, 9);
    }
    return c.toDataURL("image/png");
  };
  return { square: make(320, 320), wide: make(560, 320), sheet: make(480, 320) };
});

const requests = { plan: [], rewrite: [], art: [] };
await p.route(`${BASE}/api/plan-picture-book`, (route) => {
  requests.plan.push(route.request().postDataJSON());
  return route.fulfill({ json: { plan } });
});
await p.route(`${BASE}/api/rewrite-page`, (route) => {
  requests.rewrite.push(route.request().postDataJSON());
  return route.fulfill({ json: { text: "Ο Μίμης κάνει «νιάου!» και χοροπηδά." } });
});
// Like the real route: the picture goes into the user's storage folder; the answer is its id, link and measured metadata.
let failNextPage2 = true;
let dropFirstFinal = true;
await p.route(`${BASE}/api/picture-book-art`, (route) => {
  const body = route.request().postDataJSON();
  requests.art.push(body);
  if (body.kind === "page" && body.page.scene === "a cat on a windowsill" && failNextPage2) {
    failNextPage2 = false;
    return route.fulfill({ status: 502, json: { error: "Google (gemini-2.5-flash-image) failed (HTTP 500): Google had a problem — try again.", refunded: 1 } });
  }
  if (body.kind === "final" && dropFirstFinal) {
    dropFirstFinal = false;
    return route.abort("connectionreset");
  }
  const dataUrl = body.kind === "sheet" ? pictures.sheet : body.ratio === "16:9" ? pictures.wide : pictures.square;
  const bytes = Buffer.from(dataUrl.split(",")[1], "base64");
  const id = `book-images/${TEST_USER.id}/${createHash("sha256").update(bytes).update(body.kind).digest("hex")}.png`;
  db.storage[id] = { type: "image/png", body: bytes };
  const [w, h] = body.kind === "sheet" ? [480, 320] : body.ratio === "16:9" ? [560, 320] : [320, 320];
  // Finals: 4K asked; the wide pictures (spot and spread) come back as a 1K fallback (OpenAI), the others at 4K.
  const k = body.kind !== "final" ? 1 : body.ratio === "16:9" ? 1536 / 560 : 4096 / 320;
  const meta = { provider: body.kind === "final" && body.ratio === "16:9" ? "openai" : "google", model: body.kind === "final" ? (body.ratio === "16:9" ? "gpt-image-2.5-flare" : "gemini-3-pro-image") : "gemini-2.5-flash-image", width: Math.round(w * k), height: Math.round(h * k), requestedQuality: body.kind === "final" ? "print" : "draft", requestedSize: body.kind === "final" ? "4K" : undefined, deliveredSize: "4K", costUsd: 0.04, promptVersion: "pb-test", referenceIds: (body.sheets ?? []).map((s) => s.asset ?? "inline"), createdAt: new Date().toISOString() };
  const url = `${SUPABASE_BASE}/storage/v1/object/public/${id}`;
  return route.fulfill({ json: { asset: { id, url, private: false }, meta, src: url, width: meta.width, height: meta.height, provider: meta.provider } });
});
const spoken = [];
await p.route(`${BASE}/api/tts`, (route) => {
  const { text, lang } = route.request().postDataJSON();
  spoken.push({ text, lang });
  return route.fulfill({ status: 200, contentType: "audio/mpeg", body: Buffer.from(`ID3 fake mp3 of ${text}`) });
});
const translated = [];
await p.route(`${BASE}/api/translate-texts`, (route) => {
  const { texts, target } = route.request().postDataJSON();
  translated.push({ texts, target });
  return route.fulfill({ json: { translations: texts.map((x) => `EN: ${x}`) } });
});
await p.route(`${BASE}/api/check-page`, (route) => route.fulfill({ json: { problems: [] } }));

await p.getByRole("button", { name: /Picture book studio/ }).click();
const dialog = p.getByRole("dialog", { name: "Picture book studio" });
await dialog.getByLabel("What's the story about?").fill("A girl and her cat fly to the moon");
await dialog.getByLabel(/^Pages/).selectOption("12");
await dialog.getByLabel("Language of the story").selectOption("el");
await dialog.getByRole("radio", { name: "Gouache", exact: true }).click();
await dialog.getByRole("radio", { name: "Night" }).click();
await dialog.getByLabel("Author").fill("Μαρία Π.");
// This test covers the print book (bleed, the print layout); the digital default is covered by professional-book.test.mjs.
await dialog.getByLabel("Edition").selectOption("print");
await dialog.getByLabel("Bilingual: also in").selectOption("en");
await dialog.getByRole("switch").click();
await dialog.getByLabel("Child's name").fill("Λένα");
await dialog.getByLabel(/How they look/).fill("curly brown hair, yellow raincoat");
await p.screenshot({ path: shot("picture-book-setup.png") });
await dialog.getByRole("button", { name: "Write the story" }).click();
await dialog.getByRole("textbox", { name: "Page 1 text" }).waitFor();
const asked = requests.plan[0];
check(asked?.pages === 12 && asked.lang === "el" && asked.age === "3-5" && asked.hero?.name === "Λένα" && asked.hero.look.includes("yellow raincoat"), "the plan asks for 12 pages, the age, and the child as the hero", JSON.stringify(asked));

// Writing help on page 2.
await dialog.getByLabel("Writing help").nth(1).selectOption("funnier");
await p.waitForFunction(() => [...document.querySelectorAll("textarea")].some((t) => t.value.includes("χοροπηδά")));
check(requests.rewrite[0]?.action === "funnier" && requests.rewrite[0].text === "Ο Μίμης νιαουρίζει.", "writing help rewrites one page");
check((await dialog.getByLabel("Page kind").nth(2).inputValue()) === "spread", "each page shows its kind (a double page here)");
await p.screenshot({ path: shot("picture-book-story.png"), fullPage: true });

await dialog.getByRole("button", { name: "Draw the characters" }).click();
await dialog.getByRole("button", { name: "Draw the pages" }).waitFor();
await p.waitForFunction(() => !document.querySelector('[role="dialog"] .animate-spin'));
const sheetReqs = requests.art.filter((r) => r.kind === "sheet");
check(sheetReqs.length === 2 && sheetReqs.every((r) => r.style === "gouache" && r.palette === "night" && r.ratio === "3:2") && sheetReqs[0].member.name === "Λένα", "one model sheet per character, in the chosen style and colors");
check(sheetReqs.every((r) => r.styleSpec?.id === "gouache" && r.styleSpec.paletteId === "night" && r.styleSpec.source === "preset" && r.styleSpec.version === 1), "…with the style frozen into the book (id, version, palette)", JSON.stringify(sheetReqs[0]?.styleSpec ?? null).slice(0, 160));
await dialog.getByRole("button", { name: "Save as a series" }).click();
await dialog.getByText(/Saved as the series/).waitFor();
const saved = db.series[0];
check(saved?.name === plan.title && saved.look.style === "gouache" && saved.look.cast.length === 2 && saved.look.cast.every((c) => c.sheet && !c.sheet.src.startsWith("data:")), "the cast, their sheets (in storage) and the look are saved as a series", JSON.stringify(saved?.look).slice(0, 200));
check(saved?.look.styleSnapshot?.id === "gouache" && saved.look.styleSnapshot.paletteId === "night", "the series keeps the frozen style for its next books");
const session = () => db.sessions[0];
check(db.sessions.length === 1 && session().title === plan.title && session().state.plan?.pages.length === 4 && session().status === "active", "writing the story starts a saved session", JSON.stringify(db.sessions.map((x) => x.title)));
await dialog.getByRole("button", { name: "Draw the pages" }).click();
await dialog.getByRole("button", { name: /Make the book/ }).first().waitFor({ timeout: 30000 });
await p.waitForFunction(() => document.querySelectorAll('[role="dialog"] li img').length === 4, null, { timeout: 30000 });
// Page 2's picture failed: the book can't be made without it, and says which page is missing.
await dialog.getByText(/Still without a picture: Page 2/).waitFor();
check(await dialog.getByRole("button", { name: /Make the book/ }).first().isDisabled(), "a page without its picture blocks the book (nothing is silently left out)");
const failedReq = requests.art.find((r) => r.kind === "page" && r.page.scene === "a cat on a windowsill");
await dialog.getByRole("button", { name: "Draw the rest" }).click();
await p.waitForFunction(() => document.querySelectorAll('[role="dialog"] li img').length === 5, null, { timeout: 30000 });
const retried = requests.art.filter((r) => r.kind === "page" && r.page.scene === "a cat on a windowsill");
check(retried.length === 2 && retried[1].jobKey === failedReq.jobKey, "drawing a failed page again reuses its job key (a picture that did finish is never paid twice)", retried.map((r) => r.jobKey).join(" "));
const pageReqs = requests.art.filter((r) => r.kind === "page" && r !== failedReq);
const spreadReq = pageReqs.find((r) => r.page.layout === "spread");
check(pageReqs.length === 5 && pageReqs[0].page.cast.length === 2 && pageReqs[0].sheets.length === 2, "the cover and 4 pages drawn, each from its characters' sheets", String(pageReqs.length));
check(spreadReq?.ratio === "16:9" && spreadReq.sheets.length === 2 && pageReqs.find((r) => r.page.layout === "spot").sheets.map((x) => x.castId).join() === "cat", "a double page is drawn wide; a page sends only its own characters' sheets");
check(pageReqs.every((r) => r.sheets.every((x) => /^book-images\//.test(x.asset) && r.page.cast.some((c) => c.id === x.castId))), "sheets go along by storage id, each named with its character's id (not by position)", JSON.stringify(pageReqs[0].sheets));
const keys = requests.art.filter((r) => r !== retried[1]).map((r) => r.jobKey);
check(keys.every((k) => typeof k === "string" && k.startsWith(`${session().id.replace(/-/g, "")}:`)) && new Set(keys).size === keys.length, "every picture has its own job key in this session", keys.slice(0, 3).join(" "));

// Close the studio and come back: the session brings everything back, with no new pictures.
await p.waitForFunction(() => true);
for (let i = 0; i < 40 && Object.keys(session().state.drafts ?? {}).length < 5; i++) await p.waitForTimeout(250);
check(Object.keys(session().state.drafts).length === 5 && Object.keys(session().state.sheets).length === 2 && !JSON.stringify(session().state).includes("data:image"), "the session keeps the sheets and drafts by reference (no pictures inside it)");
await dialog.getByRole("button", { name: "Close" }).click();
const artBefore = requests.art.length;
await p.getByRole("button", { name: /Picture book studio/ }).click();
await dialog.getByText("Continue where you left off").waitFor();
check(await dialog.getByRole("button", { name: new RegExp(`${plan.title}.*5 / 5 pictures`) }).isVisible(), "the unfinished book is offered, with how far it got");
await dialog.getByRole("button", { name: new RegExp(`^${plan.title}`) }).click();
await p.waitForFunction(() => document.querySelectorAll('[role="dialog"] li img').length === 5, null, { timeout: 15000 });
check(requests.art.length === artBefore && (await dialog.getByRole("textbox", { name: "Page 1 text" }).count()) === 0, "resuming brings back the drafts step with every picture, drawing nothing again");

await dialog.getByRole("button", { name: "Check" }).first().click();
await dialog.getByText("Looks good").waitFor();
check(true, "the AI check looks at a picture");
await p.screenshot({ path: shot("picture-book-drafts.png") });

await dialog.getByRole("button", { name: /Finish in high quality \(5 AI images\)/ }).click();
for (let i = 0; i < 80 && (requests.art.filter((r) => r.kind === "final").length < 6 || (await dialog.locator(".animate-spin").count()) > 0); i++) await p.waitForTimeout(250);
const finals = requests.art.filter((r) => r.kind === "final");
check(finals.length === 6 && finals[0].jobKey === finals[1].jobKey && new Set(finals.map((r) => r.jobKey)).size === 5, "a final whose connection dropped is asked again under the same key", finals.map((r) => r.jobKey).join(" "));
check(finals.every((r) => /^book-images\//.test(r.draftAsset) && !r.draft), "each picture finished over its approved draft, sent by storage id");
check((await dialog.getByText("4K · 4096×4096").count()) === 3 && (await dialog.getByText("1536×878 (4K asked)").count()) === 2, "the label is what really arrived: 4K where it did, the real size and \"4K asked\" for the fallback");
await p.screenshot({ path: shot("picture-book-finals.png") });

await dialog.getByRole("button", { name: "Make the book", exact: true }).click();
await p.waitForURL(/\/studio\/editor\?book=/, { timeout: 30000 });
const book = db.books.find((x) => x.title === plan.title);
check(session().status === "done", "making the book closes its session");
check(book && book.trim_size === "8.5x8.5" && book.bleed === true && book.cover?.page?.isCover, "the book is saved square, with bleed and a cover", JSON.stringify({ trim: book?.trim_size, bleed: book?.bleed }));
check(book.pages.length === 10 && book.pages.every((pg, i) => pg.pageNumber === i + 1), "title, copyright, dedication, 4 story pages (one a double page = 2), The End and the narration page", String(book?.pages.length));
check(spoken.length === 4 && spoken[0].text === "Η Λένα κοιτάζει το φεγγάρι." && spoken.every((s) => s.lang === "el"), "each story page is read aloud in Greek (the words only, no stars)", JSON.stringify(spoken));
const audioKeys = Object.keys(db.storage).filter((k) => k.startsWith(`book-audio/${TEST_USER.id}/`));
check(audioKeys.filter((k) => k.endsWith(".mp3")).length === 4 && audioKeys.includes(`book-audio/${TEST_USER.id}/${book.id}.json`), "the MP3s and the page list are stored in the audio bucket", audioKeys.join(", "));
const qrPage = book.pages[9];
check(qrPage.objects.some((o) => o.kind === "stamp" && o.label === "qr" && o.src.startsWith("data:image/svg+xml")) && qrPage.objects[0].text === "Άκου την ιστορία!" && qrPage.objects[2].text.includes(`/listen/${TEST_USER.id}/${book.id}`), "the last page has the QR code, a heading and the link in the book's language", JSON.stringify(qrPage.objects.map((o) => o.text ?? o.label)));
const texts = book.pages.map((pg) => pg.objects.filter((o) => o.kind === "text").map((o) => o.text).join(" / "));
check(texts[0].startsWith(plan.title) && texts[0].includes("Μαρία Π.") && texts[1].includes("© ") && texts[2] === "Για τη Λένα" && texts[8] === "Τέλος" && first0(book), "front matter and the end page", texts.join(" | "));
function first0(bk) { return bk.pages[3].objects.find((o) => o.role === "storyText")?.lang === "el"; }
const first = book.pages[3].objects.find((o) => o.role === "storyText");
check(first?.text === "Η Λένα κοιτάζει το φεγγάρι." && first.emphasis?.[0] === "φεγγάρι" && first.template === "Η {name} κοιτάζει το φεγγάρι.", "stars become a colored word; the child's name becomes {name}", JSON.stringify(first));
check(texts[4].includes("χοροπηδά"), "the rewritten words are in the book");
check(translated.length === 1 && translated[0].target === "en" && translated[0].texts[0] === "Η Λένα κοιτάζει το φεγγάρι.", "bilingual: the story words are translated (without stars)", JSON.stringify(translated[0]).slice(0, 120));
const p4 = book.pages[3].objects;
const english = p4.find((o) => o.kind === "text" && o.lang === "en");
const bubble = p4.find((o) => o.kind === "stamp" && o.label === "speech bubble");
check(english?.text === "EN: Η Λένα κοιτάζει το φεγγάρι." && english.fontSize < first.fontSize, "the English words are printed under the Greek, smaller");
check(bubble && p4.some((o) => o.kind === "text" && o.text === "Γεια σου, φεγγάρι!" && o.groupId === bubble.groupId), "the speech bubble is on the page, grouped with its words");
const [left, right] = [book.pages[5], book.pages[6]];
check(left.objects[0].kind === "stamp" && right.objects[0].kind === "stamp" && left.objects[0].width === right.objects[0].width && left.objects[0].x !== right.objects[0].x, "a double page: one picture across two pages");
const stamps = book.pages.flatMap((pg) => pg.objects.filter((o) => o.kind === "stamp" && o.label !== "glow" && o.label !== "qr" && o.label !== "speech bubble"));
check(stamps.length > 0 && stamps.every((s) => !s.src.startsWith("data:")), "pictures are kept in storage, not inside the book", stamps.find((s) => s.src.startsWith("data:"))?.src.slice(0, 40));
check(book.cover.page.objects.some((o) => o.kind === "text" && o.text === plan.blurb), "the blurb is on the back cover");
await p.waitForSelector("canvas", { timeout: 30000 });
await p.waitForTimeout(2500);
await p.screenshot({ path: shot("picture-book-editor.png") });
for (const n of [4, 6, 7]) {
  await p.getByRole("button", { name: `Page ${n}`, exact: true }).click().catch(() => p.getByAltText(`Page ${n}`, { exact: true }).click());
  await p.waitForTimeout(1500);
  await p.screenshot({ path: shot(`picture-book-page-${n}.png`) });
}
const readiness = await p.getByText(/safe margin/).first().textContent();
// The video, recorded in the browser (the fake narration can't be decoded, so it's made silent).
const ttsBefore = spoken.length;
await p.getByRole("button", { name: "Video (read aloud)" }).click();
const vd = p.getByRole("dialog", { name: "Video (read aloud)" });
check(await vd.getByText(/^6 scenes from/).isVisible(), "the video has 6 scenes: title, 4 story scenes (the double page as one) and The End");
await vd.getByRole("button", { name: "Make the video" }).click();
await vd.getByRole("link", { name: "Download the video" }).waitFor({ timeout: 90000 });
const video = await vd.locator("video").evaluate((v) => new Promise((resolve) => { if (v.readyState >= 1) resolve(v.duration); else v.onloadedmetadata = () => resolve(v.duration); setTimeout(() => resolve(-1), 5000); }));
const file = await vd.getByRole("link", { name: "Download the video" }).getAttribute("download");
if (process.env.SAVE_VIDEO) {
  const b64 = await vd.locator("video").evaluate(async (v) => { const buf = new Uint8Array(await (await fetch(v.src)).arrayBuffer()); let s = ""; for (const x of buf) s += String.fromCharCode(x); return btoa(s); });
  (await import("node:fs")).writeFileSync(process.env.SAVE_VIDEO, Buffer.from(b64, "base64"));
}
check(spoken.length - ttsBefore === 6 && file.startsWith("Η-Λένα-και-το-φεγγάρι.") && /\.(mp4|webm)$/.test(file) && (video === Infinity || video > 10), "each scene is read, and a video file comes out", `${spoken.length - ttsBefore} ${file} ${video}`);
check(await vd.getByText(/Made without narration/).isVisible(), "says when the voices couldn't be used");
await p.screenshot({ path: shot("picture-book-video.png") });
await vd.getByRole("button", { name: "Close" }).click();
check(readiness === "Everything inside the safe margin", "full-bleed pictures and glows don't count as margin problems", readiness);

// The next book of the series: same look, same characters, no new sheets.
await p.goto(`${BASE}/studio`);
await p.waitForTimeout(1500);
await p.getByRole("button", { name: /Picture book studio/ }).click();
const d2 = p.getByRole("dialog", { name: "Picture book studio" });
await d2.getByLabel("Continue a series").selectOption({ label: /Η Λένα και το φεγγάρι/ }).catch(async () => d2.getByLabel("Continue a series").selectOption(saved.id));
check((await d2.getByRole("radio", { name: "Gouache", exact: true }).getAttribute("aria-checked")) === "true" && (await d2.getByLabel("Language of the story").inputValue()) === "el", "picking the series brings back its style and language");
await d2.getByLabel("What's the story about?").fill("Lena and Mimis at the sea");
const plansBefore = requests.plan.length, sheetsBefore = requests.art.filter((r) => r.kind === "sheet").length;
await d2.getByRole("button", { name: "Write the story" }).click();
await d2.getByRole("textbox", { name: "Page 1 text" }).waitFor();
check(requests.plan[plansBefore]?.cast?.map((c) => c.id).join(",") === "lena,cat", "the planner is given the series' characters", JSON.stringify(requests.plan[plansBefore]?.cast));
await d2.getByRole("button", { name: "Draw the characters" }).click();
await d2.getByRole("button", { name: "Update the series" }).waitFor();
check(requests.art.filter((r) => r.kind === "sheet").length === sheetsBefore && (await d2.locator("li img").count()) === 2, "the series' model sheets are reused — no new pictures, no credits");
await d2.getByRole("button", { name: "Close" }).click();

// The QR code's page: public, the story read aloud page by page.
const listener = await newPage(b, { viewport: { width: 420, height: 860 } });
await mockSupabase(listener, { books: [] }).then((d2) => (d2.storage = db.storage));
await listener.goto(`${BASE}/listen/${TEST_USER.id}/${book.id}`);
await listener.getByRole("heading", { name: plan.title }).waitFor({ timeout: 30000 });
check(await listener.getByText("Η Λένα κοιτάζει το φεγγάρι.").isVisible(), "the listen page shows the book and its first page's words");
await listener.getByRole("button", { name: "Next page" }).click();
check(await listener.getByText(/χοροπηδά/).isVisible() && (await listener.getByText("2 / 4").count()) === 1, "next page");
await listener.screenshot({ path: shot("picture-book-listen.png") });
await listener.goto(`${BASE}/listen/${TEST_USER.id}/33333333-3333-4333-8333-333333333333`);
await listener.getByText(/can't be found/).waitFor();
check(true, "a book with no narration says so");
noPageErrors(p);
await b.close();
