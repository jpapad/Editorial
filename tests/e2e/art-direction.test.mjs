// Phase 1D — the Art Director in the picture-book studio: a storyboard view
// next to the pages; a free deterministic proposal for a Visual Bible book;
// scenes edited, approved or rejected; pages reordered only before any
// picture exists; "Suggest with AI" only on a click, with invented ids
// dropped; the storyboard approved as immutable versions; story pages drawn
// with the approved version (never the cover), keyed by it; a resumed book
// keeps it; "change in words" warns before altering an approved look and
// keeps the identities; legacy books unchanged; Greek, dark and a phone.
// Every AI endpoint is mocked — nothing here is paid.
import { createHash } from "node:crypto";
import { BASE, launch, newPage, check, shot, noPageErrors } from "./harness.mjs";
import { mockSupabase, bookRow, TEST_USER, SUPABASE_BASE } from "./mockSupabase.mjs";

const BID = "5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a";
const ref = (name) => `book-images/${TEST_USER.id}/${createHash("sha256").update(name).digest("hex")}.png`;
const bibleContent = {
  schema: 1,
  name: "Pip's Woodland",
  identity: { style: null, medium: "soft gouache", palette: "", colorRules: [], lighting: "", texture: "", composition: [], atmosphere: "cosy", lineWeight: "", detailLevel: "", must: [], avoid: ["scary shadows"], negativeSpace: "", typography: "" },
  characters: [
    { id: "pip", name: "Pip", role: "hero", kind: "small red fox", age: "", proportions: "", face: "", surface: "orange-red fur", clothing: "a teal knitted scarf with three cream stripes", accessories: "", colors: ["orange-red", "teal", "cream"], personality: "", expressions: "", fixed: ["the striped teal scarf"], mayVary: [], references: [{ asset: ref("pip"), label: "front", approved: true }] },
    { id: "moss", name: "Moss", role: "friend", kind: "round hedgehog", age: "", proportions: "", face: "round spectacles", surface: "", clothing: "a yellow raincoat", accessories: "", colors: ["brown", "yellow"], personality: "", expressions: "", fixed: [], mayVary: [], references: [] },
    { id: "wren", name: "Wren", role: "", kind: "small brown bird", age: "", proportions: "", face: "", surface: "", clothing: "", accessories: "", colors: [], personality: "", expressions: "", fixed: [], mayVary: [], references: [] },
  ],
  locations: [
    { id: "cottage", name: "Bramble Cottage", description: "a woodland cottage in the roots of an oak", architecture: "", landscape: "", landmarks: [], colors: [], details: [], mayVary: [], tags: ["cottage"], references: [{ asset: ref("cottage"), label: "front", approved: true }] },
    { id: "creek", name: "Pebble Creek", description: "a shallow creek with stepping stones", architecture: "", landscape: "", landmarks: [], colors: [], details: [], mayVary: [], tags: ["creek"], references: [] },
    { id: "meadow", name: "Buttercup Meadow", description: "a meadow of buttercups", architecture: "", landscape: "", landmarks: [], colors: [], details: [], mayVary: [], tags: ["meadow"], references: [] },
  ],
  props: [{ id: "lantern", name: "Glow Lantern", kind: "magical", description: "a small brass lantern", colors: ["brass"], mayVary: [], tags: ["lantern"], references: [{ asset: ref("lantern"), label: "unlit", approved: true }] }],
  continuity: { identity: true, proportions: true, costume: true, style: true, environment: true, rules: [], exceptions: [], states: [] },
};
const plan = {
  title: "Pip and the Glow Lantern",
  ageGroup: "3-5",
  cast: [
    { id: "pip", name: "Pip", look: "a fox" },
    { id: "moss", name: "Moss", look: "a hedgehog" },
    { id: "wren", name: "Wren", look: "a bird" },
  ],
  pages: [
    { text: "Every morning Pip opened the round green door.", scene: "Morning at Bramble Cottage: Pip steps out of the round green door into the ferns", cast: ["pip"], shot: "wide", layout: "full", textPlace: "top" },
    { text: "But today the Glow Lantern would not shine.", scene: "Pip's eyes fill with tears as Pip holds the Glow Lantern, its glass dark", cast: ["pip"], shot: "close", layout: "full", textPlace: "bottom" },
    { text: "Moss knew just what to do.", scene: "Beside Bramble Cottage Moss hands Pip a box of matches and they share a warm hug", cast: ["moss", "pip"], shot: "medium", layout: "full", textPlace: "top" },
    { text: "Hop! Skip! Over the creek went Pip.", scene: "Pip leaps across the stepping stones of Pebble Creek, the Glow Lantern swinging", cast: ["pip"], shot: "medium", layout: "spread", textPlace: "left" },
    { text: "Up on the hill, the lantern blazed!", scene: "At dusk above Buttercup Meadow, Pip lifts the Glow Lantern high and fireflies follow its light", cast: ["pip"], shot: "wide", layout: "full", textPlace: "top" },
    { text: "And everyone came home for soup.", scene: "At night inside Bramble Cottage, Pip and Moss and Wren share soup by the Glow Lantern", cast: ["pip", "moss", "wren"], shot: "wide", layout: "full", textPlace: "top" },
  ],
  blurb: "b",
  dedication: "d",
};
const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

/** A studio page with the AI endpoints mocked; `bible`: seed an approved Bible (sql/19) and storyboards (sql/20). */
async function studio(b, { lang = "en", viewport = { width: 1440, height: 1000 }, dark = false, bible = true } = {}) {
  const p = await newPage(b, { lang, viewport });
  if (dark) await p.addInitScript(() => localStorage.setItem("pagewright-theme", "dark"));
  const db = await mockSupabase(p, { books: [bookRow()] });
  db.usage = { used: 0, limit: 60, extra: 0, plan: "pro" };
  db.storage = {};
  db.series = [];
  db.sessions = [];
  if (bible) {
    db.bibles = [{ id: BID, user_id: TEST_USER.id, series_id: null, name: bibleContent.name, draft: bibleContent, latest_version: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }];
    db.bibleVersions = [{ bible_id: BID, version: 1, content: bibleContent, fingerprint: "0000000000000001", approved_at: new Date().toISOString() }];
    db.directions = [];
  }
  const calls = { art: [], suggest: [], edit: [], plan: 0 };
  await p.route(`${BASE}/api/plan-picture-book`, (route) => {
    calls.plan++;
    return route.fulfill({ json: { plan } });
  });
  await p.route(`${BASE}/api/check-page`, (route) => route.fulfill({ json: { problems: [] } }));
  const stored = (seed) => {
    const id = `book-images/${TEST_USER.id}/${createHash("sha256").update(seed).digest("hex")}.png`;
    db.storage[id] = { type: "image/png", body: tinyPng };
    return { id, url: `${SUPABASE_BASE}/storage/v1/object/public/${id}` };
  };
  await p.route(`${BASE}/api/picture-book-art`, (route) => {
    const body = route.request().postDataJSON();
    calls.art.push(body);
    const { id, url } = stored(`${calls.art.length}`);
    const meta = { provider: "google", model: "gemini-2.5-flash-image", width: 320, height: 320, requestedQuality: "draft", deliveredSize: "small", costUsd: 0.04, promptVersion: "x", referenceIds: [], createdAt: new Date().toISOString(), ...(body.bible ? { bible: { id: body.bible.bibleId, version: body.bible.version, fingerprint: body.bible.fingerprint } } : {}), ...(body.direction ? { direction: { id: body.direction.sessionId, version: body.direction.version, fingerprint: "abcdefabcdefabcd" } } : {}) };
    return route.fulfill({ json: { asset: { id, url, private: false }, meta, src: url, width: 320, height: 320, provider: "google" } });
  });
  await p.route(`${BASE}/api/art-direction`, (route) => {
    const body = route.request().postDataJSON();
    calls.suggest.push(body);
    const scenes = body.targets.map((n) => ({ page: n, purpose: "setup", kind: "portrait", summary: `AI staging of page ${n}`, tone: "tender", characters: [{ id: "pip", pose: "hugging the lantern", expression: "tearful" }], interaction: "", location: null, props: ["lantern"], variations: [], time: "", weather: "", camera: "eye-level", composition: "thirds", focal: "Pip's face", foreground: "", middleground: "", background: "", lighting: "soft", depth: "shallow", restrictions: [], repeatOk: false, status: "draft", frame: { shot: "close", layout: "full", textPlace: "bottom" } }));
    return route.fulfill({ json: { scenes, rejected: ['page 2: character "dragon" is not in this page\'s cast'] } });
  });
  await p.route(`${BASE}/api/edit-picture`, (route) => {
    const body = route.request().postDataJSON();
    calls.edit.push(body);
    const { id, url } = stored(`edit-${calls.edit.length}`);
    return route.fulfill({ json: { asset: { id, url, private: false }, meta: { provider: "google", model: "m", width: 320, height: 320, requestedQuality: "draft", deliveredSize: "small", costUsd: 0.04, promptVersion: "x", referenceIds: [], createdAt: new Date().toISOString() }, src: url, width: 320, height: 320 } });
  });
  await p.goto(`${BASE}/studio`);
  await p.waitForTimeout(1500);
  await p.getByRole("button", { name: /Picture book studio|Στούντιο εικονογραφημένου βιβλίου/ }).first().click();
  const dialog = p.getByRole("dialog").first();
  return { p, db, calls, dialog };
}

const b = await launch();

// ---------------------------------------------------------------- a Bible book: propose, direct, approve, draw
{
  const { p, db, calls, dialog } = await studio(b);
  await dialog.getByLabel("Visual Bible (optional)").selectOption(BID);
  await dialog.getByLabel("What's the story about?").fill("Pip relights the lantern");
  await dialog.getByRole("button", { name: "Write the story" }).click();
  await dialog.getByRole("textbox", { name: "Page 1 text" }).waitFor();

  await dialog.getByRole("button", { name: "Storyboard", exact: true }).click();
  check((await dialog.getByRole("button", { name: "Storyboard", exact: true }).getAttribute("aria-pressed")) === "true", "the storyboard is a view of the story step (no new dialog)");
  const board = dialog.getByTestId("storyboard");
  check((await board.getByTestId("storyboard-status").textContent()).includes("No storyboard yet"), "a Bible book starts with no storyboard: optional");
  check((await board.getByText("Layout sketch — not a picture").count()) === 6, "before any picture, each page shows a labelled layout sketch (never a fake picture)");
  await board.getByRole("button", { name: "Propose a storyboard (free)" }).click();
  check(calls.suggest.length === 0 && calls.art.length === 0, "the proposal is free: no AI request, no picture");
  const kinds = [];
  for (let n = 1; n <= 6; n++) kinds.push(((await board.getByTestId(`scene-${n}`).textContent()) ?? "").match(/Establishing view|Emotional portrait|Characters together|Action|Climax|Closing scene/)?.[0]);
  check(kinds.join() === "Establishing view,Emotional portrait,Characters together,Action,Climax,Closing scene", "six pages, six kinds of picture: establishing, portrait, together, action, climax, closing", kinds.join());
  check((await board.getByTestId("scene-4").textContent()).includes("Pebble Creek") && (await board.getByTestId("scene-6").textContent()).includes("No approved picture"), "places come from the Bible, and an entity without an approved picture is reported");
  check((await board.getByTestId("storyboard-status").textContent()).includes("Not approved yet"), "until approved, pictures use the Visual Bible only");

  // Reordering: allowed while no story page has a picture; the scenes move with their pages.
  await board.getByRole("button", { name: "Move page 3 later" }).click();
  check((await dialog.getByTestId("scene-4").textContent()).includes("Characters together"), "moving a page moves its scene with it");
  await board.getByRole("button", { name: "Move page 4 earlier" }).click();
  check((await dialog.getByTestId("scene-3").textContent()).includes("Characters together"), "and back again");

  // Directing one page: the simple fields first, the advanced ones folded away.
  const s3 = board.getByTestId("scene-3");
  await s3.getByRole("button", { name: "Direct this page" }).click();
  check((await s3.getByRole("button", { name: "Direct this page" }).getAttribute("aria-expanded")) === "true", "the scene editor opens in place (aria-expanded)");
  await s3.getByLabel("Time of day").selectOption("afternoon");
  await s3.getByText("Advanced art direction").click();
  await s3.getByLabel("Camera").selectOption("low");
  await s3.getByLabel("Moss: pose").fill("holding out the matches");
  await p.screenshot({ path: shot("art-direction-storyboard.png") });

  await board.getByRole("button", { name: "Approve all clean scenes" }).click();
  await board.getByRole("button", { name: "Approve the storyboard" }).click();
  await board.getByText(/Storyboard version 1 approved/).waitFor();
  const v1 = db.directions[0];
  check(db.directions.length === 1 && v1.version === 1 && v1.session_id === db.sessions[0]?.id && /^[0-9a-f]{16}$/.test(v1.fingerprint), "approved as version 1 of this book's storyboard, with its fingerprint");
  check(v1.content.bible?.id === BID && v1.content.bible.version === 1 && v1.content.scenes.length === 6 && v1.content.scenes.every((s) => s.status === "approved"), "the version records its Visual Bible version and every scene approved");
  check(v1.content.scenes[2].camera === "low" && v1.content.scenes[2].time === "afternoon" && v1.content.scenes[2].characters.find((c) => c.id === "moss")?.pose === "holding out the matches", "the edits are in the approved version");
  check(!JSON.stringify(v1.content).includes("teal") && !JSON.stringify(v1.content).includes("http"), "no canonical look and no link copied into the storyboard");

  // AI only on a click; what it invents is left out; the result is a draft.
  await board.getByTestId("scene-2").getByRole("button", { name: "Suggest with AI" }).click();
  await board.getByText(/AI suggestion added as drafts/).waitFor();
  check(calls.suggest.length === 1 && calls.suggest[0].targets.join() === "2" && calls.suggest[0].bible?.version === 1, "one explicit request, for the one page asked for");
  check((await board.getByText(/Left out \(not in the Visual Bible or the page\): 1/).count()) === 1, "invented ids are reported, never added");
  check((await board.getByTestId("scene-2").textContent()).includes("Draft") && (await board.getByTestId("storyboard-status").textContent()).includes("changed since"), "the suggestion is a draft; version 1 stays in force until approved again");
  check(db.directions.length === 1, "suggesting changes no approved version");
  await board.getByRole("button", { name: "Approve all clean scenes" }).click();
  await board.getByRole("button", { name: "Approve the storyboard" }).click();
  await board.getByText(/Storyboard version 2 approved/).waitFor();
  check(db.directions.length === 2 && db.directions[0].content.scenes[1].summary !== "AI staging of page 2" && db.directions[1].content.scenes[1].summary === "AI staging of page 2", "version 2 holds the change; version 1 is untouched");
  noPageErrors(p);

  // Drawing: story pages carry the version (the cover never), keyed by it.
  await dialog.getByRole("button", { name: "Draw the characters" }).click();
  await dialog.getByRole("button", { name: "Draw the pages" }).waitFor();
  await p.waitForFunction(() => !document.querySelector('[role="dialog"] .animate-spin'));
  check(calls.art.filter((r) => r.kind === "sheet").every((r) => !("direction" in r)), "model sheets are never art-directed");
  await dialog.getByRole("button", { name: "Draw the pages" }).click();
  for (let i = 0; i < 80 && calls.art.filter((r) => r.kind === "page").length < 7; i++) await p.waitForTimeout(250);
  const pages = calls.art.filter((r) => r.kind === "page");
  const cover = pages.find((r) => r.page.pageNumber === 0);
  const story = pages.filter((r) => r.page.pageNumber > 0);
  check(pages.length === 7 && !("direction" in cover) && /:page:cover-b1:0$/.test(cover.jobKey), "the cover: no storyboard, keyed as in 1C", cover?.jobKey);
  check(story.length === 6 && story.every((r) => r.direction?.sessionId === db.sessions[0].id && r.direction.version === 2 && !("content" in r.direction)), "every story page sends only the approved version (the server reads the storyboard itself)");
  check(story.every((r) => /:page:p\d-b1-a2:0$/.test(r.jobKey)), "story pages are keyed by the Bible and storyboard versions", story.map((r) => r.jobKey).join(" "));
  for (let i = 0; i < 40 && db.sessions[0]?.state?.storyboard?.approved?.version !== 2; i++) await p.waitForTimeout(250);
  check(db.sessions[0].state.storyboard.approved.version === 2 && db.sessions[0].state.storyboard.draft.scenes.length === 6, "the session keeps the draft and the approved version");
  check((await dialog.getByTestId("direction-status").textContent()).includes("version 2"), "the studio shows which storyboard version the book follows");

  // Change in words: a change to an approved look is pointed out first; the identities go with the edit.
  const changeBox = dialog.getByRole("textbox", { name: "Change in words" }).nth(1);
  await changeBox.fill("give Pip a blue scarf");
  await changeBox.press("Enter");
  await dialog.getByRole("alert").filter({ hasText: "approved look of Pip" }).waitFor();
  check(calls.edit.length === 0, "the warning comes first: nothing is sent or charged");
  await changeBox.press("Enter");
  for (let i = 0; i < 40 && calls.edit.length === 0; i++) await p.waitForTimeout(250);
  const ed = calls.edit[0];
  check(ed?.guard?.bible?.version === 1 && ed.guard.pageNumber === 1 && ed.guard.cast.join() === "pip" && /:edit:p0:0$/.test(ed.jobKey), "pressing again sends it, with the Bible guard and the usual ledger key", JSON.stringify({ key: ed?.jobKey, g: ed?.guard?.pageNumber }));
  check((await dialog.getByRole("button", { name: /Move page/ }).count()) === 0, "with pictures drawn, pages can no longer be reordered");
  noPageErrors(p);

  // Resume: the book keeps its storyboard version.
  for (let i = 0; i < 20 && Object.keys(db.sessions[0]?.state?.drafts ?? {}).length < 7; i++) await p.waitForTimeout(250);
  await dialog.getByRole("button", { name: "Close" }).first().click();
  await p.getByRole("button", { name: /Picture book studio/ }).click();
  await dialog.getByRole("button", { name: new RegExp(`^${plan.title}`) }).click();
  await dialog.getByTestId("direction-status").waitFor();
  check((await dialog.getByTestId("direction-status").textContent()).includes("version 2"), "resumed: the book still follows storyboard version 2");
  check(calls.suggest.length === 1, "resuming never asks the AI for anything");
  await dialog.getByRole("button", { name: "Back" }).click();
  await dialog.getByRole("button", { name: "Back" }).click();
  await dialog.getByRole("button", { name: "Storyboard", exact: true }).click();
  const drawn = (await dialog.getByTestId("scene-4").textContent()) ?? "";
  check(drawn.includes("Drawn with storyboard v2") && drawn.includes("Visual Bible v1"), "each card shows its picture's storyboard and Bible versions", drawn.slice(0, 200));
  // A page changed after approval: pointed out on its card.
  await dialog.getByRole("button", { name: "Pages", exact: true }).click();
  await dialog.getByLabel("Where the words go").nth(3).selectOption("right");
  await dialog.getByRole("button", { name: "Storyboard", exact: true }).click();
  check((await dialog.getByTestId("scene-4").textContent()).includes("The page changed since the storyboard was approved"), "a page changed since approval is flagged before it is drawn again");
  noPageErrors(p);
  await p.close();
}

// ---------------------------------------------------------------- legacy: no Bible, nothing new is sent
{
  const { p, calls, dialog } = await studio(b, { bible: false });
  // A book without an approved storyboard: quick creation (the professional edition waits for one).
  await dialog.getByLabel("Creation").selectOption("quick");
  await dialog.getByLabel("What's the story about?").fill("A fox");
  await dialog.getByRole("button", { name: "Write the story" }).click();
  await dialog.getByRole("button", { name: "Storyboard", exact: true }).click();
  check((await dialog.getByText(/An overview of the pages/).count()) === 1 && (await dialog.getByRole("button", { name: "Propose a storyboard (free)" }).count()) === 0, "without a Bible the storyboard is an overview only");
  check((await dialog.getByTestId("scene-1").textContent()).includes("Wide"), "the overview shows each page's own shot");
  await dialog.getByRole("button", { name: "Draw the characters" }).click();
  await dialog.getByRole("button", { name: "Draw the pages" }).waitFor();
  await dialog.getByRole("button", { name: "Draw the pages" }).click();
  for (let i = 0; i < 80 && calls.art.filter((r) => r.kind === "page").length < 7; i++) await p.waitForTimeout(250);
  check(calls.art.length >= 9 && calls.art.every((r) => !("direction" in r) && !("bible" in r) && !/-[ab]\d+:/.test(r.jobKey)), "legacy book: requests and keys exactly as before");
  check((await dialog.getByTestId("direction-status").count()) === 0, "legacy book: nothing new shown");
  noPageErrors(p);
  await p.close();
}

// ---------------------------------------------------------------- Greek, dark, a phone
{
  const { p, dialog } = await studio(b, { lang: "el", viewport: { width: 390, height: 844 }, dark: true });
  await dialog.getByLabel("Οπτική Βίβλος (προαιρετικά)").selectOption(BID);
  await dialog.getByLabel("Τι λέει η ιστορία;").fill("Ο Πιπ ανάβει το φανάρι");
  await dialog.getByRole("button", { name: "Γράψε την ιστορία" }).click();
  await dialog.getByRole("button", { name: "Storyboard", exact: true }).click();
  await dialog.getByRole("button", { name: "Πρόταση storyboard (δωρεάν)" }).click();
  await dialog.getByTestId("scene-1").getByText("Γενική άποψη").waitFor();
  check(true, "Greek: the storyboard and its kinds of picture are translated");
  check((await p.evaluate(() => document.documentElement.getAttribute("data-theme"))) === "dark", "dark theme on");
  await dialog.getByTestId("scene-2").getByRole("button", { name: "Σκηνοθεσία της σελίδας" }).click();
  const fit = await p.evaluate(() => {
    const el = document.querySelector('[role="dialog"][aria-labelledby="picture-book-title"]');
    const r = el.getBoundingClientRect();
    return { scroll: el.scrollWidth, client: el.clientWidth, left: Math.round(r.left), right: Math.round(r.right), vw: window.innerWidth };
  });
  check(fit.scroll <= fit.client + 1 && fit.left >= 0 && fit.right <= fit.vw, "phone: the storyboard and its scene editor fit the screen", JSON.stringify(fit));
  await dialog.getByTestId("scene-2").scrollIntoViewIfNeeded();
  await p.screenshot({ path: shot("art-direction-storyboard-el-dark-mobile.png") });
  noPageErrors(p);
  await p.close();
}
{
  const { p, dialog } = await studio(b, { viewport: { width: 1280, height: 900 }, dark: true });
  await dialog.getByLabel("Visual Bible (optional)").selectOption(BID);
  await dialog.getByLabel("What's the story about?").fill("Pip relights the lantern");
  await dialog.getByRole("button", { name: "Write the story" }).click();
  await dialog.getByRole("button", { name: "Storyboard", exact: true }).click();
  await dialog.getByRole("button", { name: "Propose a storyboard (free)" }).click();
  await dialog.getByTestId("scene-4").getByRole("button", { name: "Direct this page" }).click();
  await dialog.getByTestId("scene-4").getByText("Advanced art direction").click();
  await dialog.getByTestId("scene-4").scrollIntoViewIfNeeded();
  await p.screenshot({ path: shot("art-direction-scene-editor-dark.png") });
  check(true, "dark theme: storyboard screenshot taken");
  noPageErrors(p);
  await p.close();
}

await b.close();
