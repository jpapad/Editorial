// Phase 1C — the Visual Style Bible in the picture-book studio: optional;
// created and edited in its own editor (identity, characters, places,
// objects, continuity, references by storage id), previewed without any AI
// call, approved as version 1; a new book freezes that version, sends it with
// every picture and gives the planner the Bible's characters by id; a resumed
// book keeps its version, and a newer one is applied only on purpose. Also:
// keyboard tabs, Greek, dark theme and a phone. AI endpoints are mocked.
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
db.bibles = [];
db.bibleVersions = [];

const plan = {
  title: "Pip's lantern",
  ageGroup: "3-5",
  cast: [
    { id: "pip", name: "Pip", look: "planner text that must be replaced" },
    { id: "moss", name: "Moss", look: "planner text that must be replaced" },
  ],
  pages: [
    { text: "Pip waves.", scene: "Pip waves at the door of the cottage", cast: ["pip"], shot: "medium", layout: "full", textPlace: "top" },
    { text: "Moss brings the lantern.", scene: "Moss hands Pip the lantern at dusk", cast: ["moss", "pip"], shot: "medium", layout: "full", textPlace: "bottom" },
  ],
  blurb: "b",
  dedication: "d",
};
const requests = { plan: [], art: [] };
await p.route(`${BASE}/api/plan-picture-book`, (route) => {
  requests.plan.push(route.request().postDataJSON());
  return route.fulfill({ json: { plan } });
});
await p.route(`${BASE}/api/check-page`, (route) => route.fulfill({ json: { problems: [] } }));
const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
await p.route(`${BASE}/api/picture-book-art`, (route) => {
  const body = route.request().postDataJSON();
  requests.art.push(body);
  const id = `book-images/${TEST_USER.id}/${createHash("sha256").update(JSON.stringify([body.kind, body.member?.id, body.page?.scene, requests.art.length])).digest("hex")}.png`;
  db.storage[id] = { type: "image/png", body: tinyPng };
  const url = `${SUPABASE_BASE}/storage/v1/object/public/${id}`;
  const meta = { provider: "google", model: "gemini-2.5-flash-image", width: 320, height: 320, requestedQuality: "draft", deliveredSize: "small", costUsd: 0.04, promptVersion: body.bible ? "pb-bible-2026.12.2" : "pb-2026.12.1", referenceIds: [], createdAt: new Date().toISOString(), ...(body.bible ? { bible: { id: body.bible.bibleId, version: body.bible.version, fingerprint: body.bible.fingerprint } } : {}) };
  return route.fulfill({ json: { asset: { id, url, private: false }, meta, src: url, width: 320, height: 320, provider: "google" } });
});

await p.goto(`${BASE}/studio`);
await p.waitForTimeout(1500);
await p.getByRole("button", { name: /Picture book studio/ }).click();
const dialog = p.getByRole("dialog", { name: "Picture book studio" });
const bibleSelect = dialog.getByLabel("Visual Bible (optional)");
await bibleSelect.waitFor();
check((await bibleSelect.inputValue()) === "", "the Visual Bible is optional: none by default");

// ---- the editor
await dialog.getByRole("button", { name: "New Visual Bible" }).click();
const editor = p.getByRole("dialog", { name: "Visual Bible", exact: true });
await editor.waitFor();
const tabs = editor.getByRole("tab");
check((await tabs.count()) === 6, "six sections: identity, characters, places, objects, continuity, references");
await p.keyboard.press("ArrowRight");
check((await editor.getByRole("tab", { name: /Characters/ }).getAttribute("aria-selected")) === "true", "arrow keys move between the sections");
await editor.getByRole("tab", { name: "Identity" }).click();
await editor.getByLabel("Medium").fill("soft gouache");
await editor.getByLabel("Never (one per line)").fill("scary shadows");
await editor.getByLabel("Never (one per line)").blur();

await editor.getByRole("tab", { name: /Characters/ }).click();
for (const [name, kind, clothing] of [["Pip", "small red fox", "a teal scarf with three cream stripes"], ["Moss", "round hedgehog", "a yellow raincoat"]]) {
  await editor.getByRole("button", { name: "Add a character" }).click();
  const entry = editor.locator("details").filter({ hasText: "New character" }).last();
  await entry.getByLabel("Name").fill(name);
  const named = editor.locator("details").filter({ hasText: `[${name.toLowerCase()}]` });
  await named.getByLabel("Species or type").fill(kind);
  await named.getByLabel("Clothing").fill(clothing);
}
check((await editor.getByText("[pip]").count()) > 0 && (await editor.getByText("[moss]").count()) > 0, "each character gets a stable id from its name");
await editor.getByRole("tab", { name: /Places/ }).click();
await editor.getByRole("button", { name: "Add a place" }).click();
await editor.getByLabel("Name").last().fill("Bramble Cottage");
await editor.getByLabel("Description").fill("a woodland cottage in the roots of an oak");
await editor.getByLabel("Words that mean this place (one per line)").fill("cottage");
await editor.getByLabel("Words that mean this place (one per line)").blur();
await editor.getByRole("tab", { name: /Objects/ }).click();
await editor.getByRole("button", { name: "Add an object" }).click();
await editor.getByLabel("Name").last().fill("Glow Lantern");
await editor.getByLabel("Kind").selectOption("magical");
await editor.getByLabel("Description").fill("a small brass lantern");
await editor.getByLabel("Words that mean this object (one per line)").fill("lantern");
await editor.getByLabel("Words that mean this object (one per line)").blur();
await editor.getByRole("tab", { name: "Continuity" }).click();
await editor.getByRole("button", { name: "Add a change from a page on" }).click();
await editor.getByLabel("Entry").first().selectOption("glow-lantern");
await editor.getByLabel("From page").fill("2");
await editor.getByLabel("Changes to").fill("lit, glowing warm amber");
await editor.getByLabel("Approved").first().check();

await editor.getByRole("tab", { name: "References" }).click();
const pipRefs = editor.getByRole("region", { name: "Pip" });
await pipRefs.locator('input[type="file"]').setInputFiles({ name: "pip-scarf.png", mimeType: "image/png", buffer: tinyPng });
await pipRefs.getByRole("checkbox", { name: "Approved" }).waitFor();
await pipRefs.getByRole("checkbox", { name: "Approved" }).check();
check((await editor.getByRole("region", { name: "Moss" }).getByText("No pictures — drawn from the description alone.").count()) === 1, "each entry shows its own pictures (Moss has none)");

await editor.getByText("Preview what a picture is told").click();
await editor.getByLabel("Sample scene").fill("Pip carries the lantern to the cottage");
await editor.getByRole("button", { name: "Preview", exact: true }).click();
const preview = (await editor.getByTestId("bible-preview").textContent()) ?? "";
check(preview.startsWith("1. Mandatory:") && preview.includes("[pip] Pip") && preview.includes("Bramble Cottage") && preview.includes("Glow Lantern") && !preview.includes("[moss]"), "the preview shows the exact prompt: Pip, the cottage and the lantern, not Moss", preview.slice(0, 120));
check(requests.art.length === 0, "previewing draws nothing and charges nothing");
await p.screenshot({ path: shot("visual-bible-editor.png") });

await editor.getByRole("button", { name: "Approve as version 1" }).click();
await editor.getByText(/Approved as version 1/).waitFor();
const v = db.bibleVersions[0];
check(db.bibleVersions.length === 1 && v.version === 1 && /^[0-9a-f]{16}$/.test(v.fingerprint), "approved as version 1, with its fingerprint");
check(v.content.characters.map((c) => c.id).join() === "pip,moss" && v.content.characters[0].references[0].asset.startsWith(`book-images/${TEST_USER.id}/`) && v.content.characters[0].references[0].approved === true, "stored by id: characters by stable id, the picture by its storage id (never a link)", JSON.stringify(v.content.characters[0].references));
check(!JSON.stringify(v.content).includes("http"), "no URL anywhere in the Bible");
await editor.getByRole("button", { name: "Close" }).last().click();
check((await bibleSelect.inputValue()) === db.bibles[0].id, "the approved Bible is chosen for the new book");

// ---- a book with the Bible, with one change of its own
await dialog.getByText("Changes for this book only").click();
await dialog.getByLabel("Extra rules for this book (one per line)").fill("autumn leaves drift through every scene");
await dialog.getByLabel("Extra rules for this book (one per line)").blur();
// A book without an approved storyboard: quick creation (the professional edition waits for one).
await dialog.getByLabel("Creation").selectOption("quick");
await dialog.getByLabel("What's the story about?").fill("A fox and a hedgehog light a lantern");
await dialog.getByRole("button", { name: "Write the story" }).click();
await dialog.getByRole("textbox", { name: "Page 1 text" }).waitFor();
const asked = requests.plan[0];
check(asked?.cast?.map((c) => c.id).join() === "pip,moss" && asked.cast[0].look.includes("small red fox"), "the planner gets the Bible's characters with their ids and looks", JSON.stringify(asked?.cast));
await dialog.getByTestId("bible-status").waitFor();
check((await dialog.getByTestId("bible-status").textContent()).includes("version 1"), "the book shows which Bible version it uses");
await dialog.getByRole("button", { name: "Draw the characters" }).click();
await dialog.getByRole("button", { name: "Draw the pages" }).waitFor();
await p.waitForFunction(() => !document.querySelector('[role="dialog"] .animate-spin'));
const sheets = requests.art.filter((r) => r.kind === "sheet");
check(sheets.length === 2 && sheets.every((r) => r.bible?.version === 1 && r.bible.fingerprint === v.fingerprint && r.bible.bibleId === db.bibles[0].id), "every sheet request carries the frozen Bible version");
check(sheets.every((r) => r.member.look.includes(r.member.id === "pip" ? "small red fox" : "round hedgehog")), "the cast's looks come from the Bible, not the planner's text");
check(sheets.every((r) => r.bibleOverrides?.extraRules?.[0] === "autumn leaves drift through every scene") && db.bibleVersions[0].content.continuity.rules.length === 0, "the book's own rule goes with its requests; the Bible itself is unchanged");
check(sheets.every((r) => /:sheet:[a-z]+-b1:0$/.test(r.jobKey)), "the job key includes the Bible version", sheets.map((r) => r.jobKey).join(" "));
await dialog.getByRole("button", { name: "Draw the pages" }).click();
for (let i = 0; i < 60 && requests.art.filter((r) => r.kind === "page").length < 3; i++) await p.waitForTimeout(250);
const pages = requests.art.filter((r) => r.kind === "page");
check(pages.length === 3 && pages.every((r) => r.bible?.version === 1 && Number.isInteger(r.page.pageNumber)), "every page carries the Bible version and its page number");
check(pages.map((r) => r.page.pageNumber).sort().join() === "0,1,2", "page numbers: the cover 0, then 1 and 2", pages.map((r) => r.page.pageNumber).join());
for (let i = 0; i < 40 && !db.sessions[0]?.state?.setup?.bible; i++) await p.waitForTimeout(250);
check(db.sessions[0]?.state?.setup?.bible?.version === 1, "the session keeps the frozen Bible");

// ---- a newer version appears; the book keeps its own until it is applied on purpose
const v2content = { ...v.content, characters: v.content.characters.map((c) => (c.id === "pip" ? { ...c, clothing: "a red bow tie" } : c)) };
db.bibles[0].latest_version = 2;
db.bibleVersions.push({ bible_id: db.bibles[0].id, version: 2, content: v2content, fingerprint: "0000000000000002", approved_at: new Date().toISOString() });
for (let i = 0; i < 20 && Object.keys(db.sessions[0]?.state?.drafts ?? {}).length < 3; i++) await p.waitForTimeout(250);
await dialog.getByRole("button", { name: "Close" }).first().click();
await p.getByRole("button", { name: /Picture book studio/ }).click();
await dialog.getByRole("button", { name: new RegExp(`^${plan.title}`) }).click();
await dialog.getByTestId("bible-status").waitFor();
const status = (await dialog.getByTestId("bible-status").textContent()) ?? "";
check(status.includes("version 1") && status.includes("Version 2 is available"), "resumed: still version 1, and version 2 is offered", status);
const before = requests.art.length;
await dialog.getByRole("button", { name: "Apply version 2" }).click();
await dialog.getByText(/Visual Bible version 2 applied/).waitFor();
check(requests.art.length === before, "applying a version draws nothing by itself");
await dialog.getByRole("button", { name: "Redraw" }).first().click().catch(() => {});
for (let i = 0; i < 40 && requests.art.length === before; i++) await p.waitForTimeout(250);
const redrawn = requests.art.slice(before);
check(redrawn.length > 0 && redrawn.every((r) => r.bible?.version === 2 && r.bible.content.characters[0].clothing === "a red bow tie"), "pictures drawn after applying use version 2", JSON.stringify(redrawn.map((r) => r.bible?.version)));
for (let i = 0; i < 20 && db.sessions[0]?.state?.setup?.bible?.version !== 2; i++) await p.waitForTimeout(250);
check(db.sessions[0].state.setup.bible.version === 2, "the session now records version 2");
noPageErrors(p);

// ---- legacy: a book without a Bible sends nothing new
{
  const q = await newPage(b, { viewport: { width: 1440, height: 1000 } });
  const qdb = await mockSupabase(q, { books: [bookRow()] });
  qdb.usage = { used: 0, limit: 60, extra: 0, plan: "pro" };
  qdb.storage = {};
  qdb.sessions = [];
  const art = [];
  await q.route(`${BASE}/api/plan-picture-book`, (route) => route.fulfill({ json: { plan } }));
  await q.route(`${BASE}/api/check-page`, (route) => route.fulfill({ json: { problems: [] } }));
  await q.route(`${BASE}/api/picture-book-art`, (route) => {
    const body = route.request().postDataJSON();
    art.push(body);
    const id = `book-images/${TEST_USER.id}/${createHash("sha256").update(String(art.length)).digest("hex")}.png`;
    qdb.storage[id] = { type: "image/png", body: tinyPng };
    const url = `${SUPABASE_BASE}/storage/v1/object/public/${id}`;
    return route.fulfill({ json: { asset: { id, url, private: false }, meta: { provider: "google", model: "m", width: 320, height: 320, requestedQuality: "draft", deliveredSize: "small", costUsd: 0.04, promptVersion: "pb-2026.12.1", referenceIds: [], createdAt: new Date().toISOString() }, src: url, width: 320, height: 320 } });
  });
  await q.goto(`${BASE}/studio`);
  await q.waitForTimeout(1500);
  await q.getByRole("button", { name: /Picture book studio/ }).click();
  const d = q.getByRole("dialog", { name: "Picture book studio" });
  check(await d.getByText("Visual Bibles aren't set up yet (sql/19_visual_bibles.sql).").isVisible(), "without sql/19 the studio says so and carries on");
  // A book without an approved storyboard: quick creation (the professional edition waits for one).
  await d.getByLabel("Creation").selectOption("quick");
  await d.getByLabel("What's the story about?").fill("A fox");
  await d.getByRole("button", { name: "Write the story" }).click();
  await d.getByRole("button", { name: "Draw the characters" }).click();
  await d.getByRole("button", { name: "Draw the pages" }).waitFor();
  await d.getByRole("button", { name: "Draw the pages" }).click();
  for (let i = 0; i < 60 && art.filter((r) => r.kind === "page").length < 3; i++) await q.waitForTimeout(250);
  check(art.length >= 5 && art.every((r) => !("bible" in r) && !("bibleOverrides" in r) && !("pageNumber" in (r.page ?? {})) && !/-b\d+:/.test(r.jobKey)), "no Bible: requests and job keys exactly as before", JSON.stringify(art.map((r) => Object.keys(r).join("|"))[0]));
  check((await d.getByTestId("bible-status").count()) === 0, "no Bible: nothing new is shown");
  noPageErrors(q);
  await q.close();
}

// ---- Greek, dark theme, a phone
{
  const g = await newPage(b, { lang: "el", viewport: { width: 390, height: 844 } });
  await g.addInitScript(() => localStorage.setItem("pagewright-theme", "dark"));
  const gdb = await mockSupabase(g, { books: [bookRow()] });
  gdb.usage = { used: 0, limit: 60, extra: 0, plan: "pro" };
  gdb.bibles = JSON.parse(JSON.stringify(db.bibles));
  gdb.bibleVersions = JSON.parse(JSON.stringify(db.bibleVersions));
  await g.goto(`${BASE}/studio`);
  await g.waitForTimeout(1500);
  // The library page itself (behind the studio) is measured before anything opens: not part of this phase.
  const pageWidth = await g.evaluate(() => document.documentElement.scrollWidth);
  console.log(`   note: the library page behind the studio is ${pageWidth}px wide on a 390px phone (before the studio opens)`);
  await g.getByRole("button", { name: /Στούντιο εικονογραφημένου βιβλίου|Picture book studio/ }).first().click();
  const gd = g.getByRole("dialog").first();
  await gd.getByText("Οπτική Βίβλος (προαιρετικά)").waitFor();
  check(true, "Greek: the Visual Bible field is translated");
  check((await g.evaluate(() => document.documentElement.getAttribute("data-theme"))) === "dark", "dark theme on");
  await g.screenshot({ path: shot("visual-bible-setup-el-dark-mobile.png") });
  await gd.getByLabel("Οπτική Βίβλος (προαιρετικά)").selectOption(gdb.bibles[0].id);
  await gd.getByRole("button", { name: "Επεξεργασία της Οπτικής Βίβλου" }).click();
  const ge = g.getByRole("dialog", { name: "Οπτική Βίβλος", exact: true });
  await ge.waitFor();
  await ge.getByRole("tab", { name: /Ήρωες/ }).click();
  const overflow = await g.evaluate(() => {
    const el = [...document.querySelectorAll('[role="dialog"]')].pop();
    const r = el.getBoundingClientRect();
    return { scroll: el.scrollWidth, client: el.clientWidth, left: Math.round(r.left), right: Math.round(r.right), vw: window.innerWidth };
  });
  check(overflow.scroll <= overflow.client + 1 && overflow.left >= 0 && overflow.right <= overflow.vw, "phone: the editor fits the screen (no sideways scrolling inside it)", JSON.stringify(overflow));
  const studio = await g.evaluate(() => { const r = document.querySelector('[role="dialog"][aria-labelledby="picture-book-title"]').getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), vw: window.innerWidth }; });
  check(studio.left >= 0 && studio.right <= studio.vw, "phone: the studio with its Visual Bible field fits the screen", JSON.stringify(studio));
  check((await ge.getByText("[pip]").count()) > 0, "phone: the saved Bible opens with its characters");
  await g.screenshot({ path: shot("visual-bible-editor-el-dark-mobile.png") });
  await g.keyboard.press("Escape");
  await ge.waitFor({ state: "detached" });
  check((await g.getByRole("dialog").count()) === 1, "Escape closes the editor only, the studio stays open");
  noPageErrors(g);
  await g.close();
}
{
  const dk = await newPage(b, { viewport: { width: 1280, height: 900 } });
  await dk.addInitScript(() => localStorage.setItem("pagewright-theme", "dark"));
  const ddb = await mockSupabase(dk, { books: [bookRow()] });
  ddb.bibles = JSON.parse(JSON.stringify(db.bibles));
  ddb.bibleVersions = JSON.parse(JSON.stringify(db.bibleVersions));
  await dk.goto(`${BASE}/studio`);
  await dk.waitForTimeout(1500);
  await dk.getByRole("button", { name: /Picture book studio/ }).click();
  const dd = dk.getByRole("dialog", { name: "Picture book studio" });
  await dd.getByLabel("Visual Bible (optional)").selectOption(ddb.bibles[0].id);
  await dd.getByRole("button", { name: "Edit the Visual Bible" }).click();
  const de = dk.getByRole("dialog", { name: "Visual Bible", exact: true });
  await de.getByRole("tab", { name: "References" }).click();
  await dk.screenshot({ path: shot("visual-bible-references-dark.png") });
  check(true, "dark theme: editor screenshot taken");
  noPageErrors(dk);
  await dk.close();
}

await b.close();
