// Professional books: picture quality + one style across the book + the AI
// check with a redraw (new book from a description); changing a picture in
// words and the whole-book check (editor); AI store photos from the real
// cover (mockups). Every AI route is stubbed.
import { BASE, launch, newPage, check, shot, noPageErrors } from "./harness.mjs";
import { mockSupabase, bookRow } from "./mockSupabase.mjs";

const svg = (w, h, mark = "") => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><desc>${mark}</desc><circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 3}" fill="none" stroke="#000" stroke-width="12"/></svg>`;
const svgUrl = (w, h, mark) => `data:image/svg+xml;utf8,${encodeURIComponent(svg(w, h, mark))}`;
/** Width × height of a PNG data URL (its IHDR). */
const pngSize = (dataUrl) => {
  const bytes = Buffer.from(dataUrl.split(",")[1], "base64");
  return { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) };
};

const b = await launch();
const p = await newPage(b, { viewport: { width: 1440, height: 1000 } });
// New AI pictures stay as drawn (no tracing), so the stubs' marks survive into the book.
await p.addInitScript(() => localStorage.setItem("pagewright-auto-vectorize", "off"));
const db = await mockSupabase(p, { books: [bookRow()] });
db.usage = { used: 0, limit: 50 };

await p.route(`${BASE}/api/plan-book`, (route) =>
  route.fulfill({ json: { plan: { title: "Farm friends", ageGroup: "3-5", theme: "farm", captions: false, pages: [{ label: "Cow", subject: "a friendly cow" }, { label: "Pig", subject: "a happy pig" }, { label: "Hen", subject: "a hen" }] } } })
);
const drawn = [];
await p.route(`${BASE}/api/generate-line-art`, (route) => {
  const req = route.request().postDataJSON();
  drawn.push(req);
  return route.fulfill({ json: { results: [{ ok: true, svgMarkup: svg(600, 800, `${req.subject} #${drawn.length}`) }], refunded: 0 } });
});
// The check: the pig's first drawing has gray shading; in the editor, answers come from `checkAnswer`.
const checks = [];
let checkAnswer = null;
await p.route(`${BASE}/api/check-page`, (route) => {
  const req = route.request().postDataJSON();
  checks.push(req);
  if (checkAnswer) return route.fulfill({ json: { problems: checkAnswer(req, checks.length) } });
  const pigChecks = checks.filter((c) => c.subject === "a happy pig").length;
  return route.fulfill({ json: { problems: req.subject === "a happy pig" && pigChecks === 1 ? [{ code: "shading", note: "gray belly" }] : [] } });
});
const edits = [];
await p.route(`${BASE}/api/edit-picture`, (route) => {
  edits.push(route.request().postDataJSON());
  return route.fulfill({ json: { src: svgUrl(600, 400, `edited #${edits.length}`), width: 600, height: 400, provider: "google" } });
});
const photos = [];
await p.route(`${BASE}/api/store-photo`, (route) => {
  photos.push(route.request().postDataJSON());
  return route.fulfill({ json: { src: `data:image/svg+xml;utf8,${encodeURIComponent(svg(1024, 1024, "photo"))}`, width: 1024, height: 1024, provider: "google" } });
});

// ---- 3 · 1 · 4: a new book — professional quality, one style, the AI check
await p.goto(`${BASE}/studio`);
await p.waitForTimeout(2000);
await p.getByPlaceholder("A 20-page book of farm animals for 4-year-olds").fill("3 farm animals");
await p.getByRole("button", { name: "Plan the book" }).click();
const dialog = p.getByRole("dialog", { name: "New book from a description" });
await dialog.getByRole("textbox", { name: "Title" }).waitFor();
const quality = dialog.getByRole("radiogroup", { name: "Picture quality" });
check((await quality.getByRole("radio", { name: /Fast/ }).getAttribute("aria-checked")) === "true", "fast pictures by default");
check((await dialog.getByRole("switch").nth(1).getAttribute("aria-checked")) === "true" && (await dialog.getByRole("switch").nth(2).getAttribute("aria-checked")) === "true", "same style and the AI check are on by default");
await quality.getByRole("radio", { name: /Professional/ }).click();
await p.screenshot({ path: shot("pro-book-options.png") });
await dialog.getByRole("button", { name: "Create 3 pages" }).click();
await p.waitForURL(/\/studio\/editor\?book=/, { timeout: 30000 });
await p.waitForSelector("canvas", { timeout: 30000 });
await p.waitForTimeout(1500);

check(drawn.length === 4 && drawn.map((d) => d.subject).join() === "a friendly cow,a happy pig,a happy pig,a hen", "the pig is drawn twice (its first drawing failed the check)", drawn.map((d) => d.subject).join());
check(drawn.every((d) => d.quality === "print" && d.age === "3-5"), "every picture at professional quality, for the book's age group");
check(!drawn[0].styleRef && drawn.slice(1).every((d) => typeof d.styleRef === "string" && d.styleRef.startsWith("data:image/png;base64,")), "page 1 sets the style; every later page is sent with it");
check(drawn[1].avoid === undefined && drawn[2].avoid?.length === 1 && /no gray/.test(drawn[2].avoid[0]) && /gray belly/.test(drawn[2].avoid[0]), "the redraw is told what went wrong", JSON.stringify(drawn[2].avoid));
check(checks.length === 4 && checks.every((c) => c.image.startsWith("data:image/png;base64,") && c.style === "lineart" && c.age === "3-5"), "each drawing is checked (as a PNG, with its age group)");
const made = db.books.find((x) => x.title === "Farm friends");
const pageMarks = made?.pages.map((pg) => decodeURIComponent(pg.objects.find((o) => o.kind === "stamp")?.src ?? "").match(/<desc>(.*?)<\/desc>/)?.[1]);
check(JSON.stringify(pageMarks) === JSON.stringify(["a friendly cow #1", "a happy pig #3", "a hen #4"]), "the book keeps the redrawn pig", JSON.stringify(pageMarks));
check((await p.evaluate(() => localStorage.getItem("pagewright-art-options"))).includes('"print"'), "the choice is remembered for the next book");

// ---- 2: change the selected picture in words
await p.getByRole("button", { name: "AI", exact: true }).click().catch(async () => p.locator('[aria-label*="AI"]').first().click());
const change = p.getByRole("region", { name: "Change the picture with words" });
await change.waitFor();
check(await change.getByText("Select a picture on the page").isVisible(), "with nothing selected, it says what to do");
const picture = async () =>
  p.evaluate(() => {
    const stage = window.Konva.stages[0];
    const img = stage.findOne(".ink-layer").find("Image").filter((n) => n.name() !== "paint" && n.width() > 50)[0];
    const r = img.getClientRect();
    const c = stage.container().getBoundingClientRect();
    return { x: c.left + r.x + r.width / 2, y: c.top + r.y + r.height / 2, w: img.width(), h: img.height(), cy: img.y() + img.height() / 2 };
  });
const before = await picture();
await p.mouse.click(before.x, before.y);
await change.getByRole("textbox", { name: "What to change" }).waitFor();
await change.getByRole("textbox", { name: "What to change" }).fill("put a party hat on the cow");
await change.getByRole("button", { name: "Change it" }).click();
await change.getByText("Changed. Ctrl+Z brings the old picture back.").waitFor({ timeout: 15000 });
check(edits[0]?.instruction === "put a party hat on the cow" && edits[0].style === "lineart" && edits[0].ratio === "3:4" && edits[0].image.startsWith("data:image/png;base64,"), "the picture (as PNG, its 3:4 shape) and the words go to the AI", JSON.stringify({ ...edits[0], image: edits[0]?.image.slice(0, 30) }));
const after = await picture();
check(Math.abs(after.w - before.w) < 0.5 && Math.abs(after.h - before.w * (400 / 600)) < 1 && Math.abs(after.cy - before.cy) < 1, "the new picture takes the old one's place: same width and centre, its own shape", JSON.stringify({ before, after }));
await p.screenshot({ path: shot("pro-change-picture.png") });
await p.keyboard.press("ControlOrMeta+z");
await p.waitForTimeout(400);
check(Math.abs((await picture()).h - before.h) < 0.5, "Ctrl+Z brings the old picture back");

// The check on the selected picture, and "Fix it" from what it found.
checkAnswer = () => [{ code: "shading", note: "gray hooves" }, { code: "broken", note: "five legs" }];
await p.mouse.click(before.x, before.y);
await change.getByRole("button", { name: "Check", exact: true }).click();
await change.getByText("Found: Gray shading, Drawing mistakes").waitFor({ timeout: 10000 });
check(await change.getByText("five legs").isVisible(), "the checker's own words are shown");
await change.getByRole("button", { name: "Fix it" }).click();
await change.getByText("Changed. Ctrl+Z brings the old picture back.").waitFor({ timeout: 15000 });
check(edits.length === 2 && /Remove all gray shading/.test(edits[1].instruction) && !/legs/.test(edits[1].instruction), "“Fix it” asks for what an edit can mend", edits[1]?.instruction);

// ---- 4: the AI check of the whole book
checkAnswer = (req, n) => (n === 4 + 1 + 2 ? [{ code: "text", note: "a signature" }] : []);
const bookCheck = p.getByRole("region", { name: "AI check of the whole book" });
await bookCheck.scrollIntoViewIfNeeded();
await bookCheck.getByRole("button", { name: "Check the book" }).click();
const problemRow = bookCheck.getByRole("listitem").filter({ hasText: "Page 2: Letters or text" });
await problemRow.waitFor({ timeout: 15000 });
check(checks.length === 4 + 1 + 3 && checks.slice(-3).every((c) => c.age === "3-5"), "every page's picture is checked once", String(checks.length));
await problemRow.getByRole("button", { name: "Fix it" }).click();
await bookCheck.getByText("Page 2: fixed").waitFor({ timeout: 15000 });
check(/Remove all letters/.test(edits[2]?.instruction ?? ""), "fixing from the list mends that page's picture", edits[2]?.instruction);
await bookCheck.getByRole("button", { name: "Show" }).click();
await p.waitForTimeout(500);
check((await p.getByRole("button", { name: /^Page 2/ }).first().getAttribute("aria-current")) !== null || (await change.getByRole("textbox", { name: "What to change" }).isVisible()), "“Show” opens the page with the picture selected");
await p.screenshot({ path: shot("pro-book-check.png") });

// ---- 5: AI store photos from the designed cover
await p.getByRole("button", { name: "Close AI panel" }).click();
await p.getByRole("tab", { name: "Cover" }).click();
await p.waitForTimeout(800);
const layouts = p.getByRole("group", { name: "Ready-made layouts" });
await layouts.scrollIntoViewIfNeeded();
await layouts.getByRole("button", { name: "Classic" }).click();
await p.waitForTimeout(500);
await p.getByRole("tab", { name: "Draw" }).click();
await p.waitForTimeout(800);
const mock = p.getByRole("button", { name: "Listing mockups" });
await mock.scrollIntoViewIfNeeded();
await mock.click();
const mk = p.getByRole("dialog", { name: "Listing mockups" });
await mk.getByRole("button", { name: "Download PNG" }).and(p.locator(":not([disabled])")).waitFor({ timeout: 20000 });
const aiPhotos = mk.getByRole("radiogroup", { name: "AI photo" });
await aiPhotos.getByRole("radio", { name: "On a table" }).click();
check(await mk.getByText("AI makes a real-looking photo of your book from its cover.").isVisible(), "with a cover designed, the photo is made from it");
check(await mk.getByRole("button", { name: "Download PNG" }).isDisabled(), "nothing to download before the photo exists");
await mk.getByRole("button", { name: "Make this photo" }).click();
await mk.getByRole("img", { name: "AI photo: On a table" }).waitFor({ timeout: 15000 });
const coverSize = pngSize(photos[0].cover);
check(photos[0].scene === "table" && photos[0].page === null && Math.abs(coverSize.w / coverSize.h - 612 / 792) < 0.02, "the front cover alone (its 8.5 × 11 trim, not the whole wrap) goes to the AI", JSON.stringify(coverSize));
check(await mk.getByRole("button", { name: "Download PNG" }).isEnabled(), "the photo can be downloaded");
await aiPhotos.getByRole("radio", { name: "Being colored" }).click();
await mk.getByRole("button", { name: "Make this photo" }).click();
await mk.getByRole("img", { name: "AI photo: Being colored" }).waitFor({ timeout: 15000 });
check(photos[1]?.scene === "coloring" && photos[1].page?.startsWith("data:image/png;base64,"), "the “being colored” photo also gets a real page");
check((await aiPhotos.getByRole("radio", { name: /On a table/ }).textContent()).includes("✓"), "made photos are ticked");
await p.screenshot({ path: shot("pro-store-photo.png") });
await mk.getByRole("radio", { name: "Standing book" }).click();
check(await mk.locator('canvas[aria-label="Mockup preview"]').isVisible(), "the drawn mockups are still there");

noPageErrors(p);
await b.close();
