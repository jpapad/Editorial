// The Visual Style Library (Pagewright 2.0, phase 1B): the gallery in the
// picture-book studio (cards, placeholders labelled as such, search, book
// type and family filters, recommended badges, details, palettes, favorites,
// a style of one's own created / duplicated / edited with a new version each
// save), the device-only fallback before sql/18 runs, and the drawing-style
// choice of the coloring flows (line-art styles only, sent with each page).
// Screenshots: light and dark, desktop and mobile. AI endpoints are mocked.
import { BASE, launch, newPage, check, shot, noPageErrors } from "./harness.mjs";
import { mockSupabase, bookRow } from "./mockSupabase.mjs";

const b = await launch();

/** Load every real preview in `scope` and wait until each is decoded and labelled ready — screenshots never show a half-loaded gallery. */
async function previewsReady(scope) {
  await scope.locator("img[src^='/style-previews/']").evaluateAll((imgs) => imgs.forEach((i) => (i.loading = "eager")));
  await scope.page().waitForFunction((el) => [...el.querySelectorAll("[data-preview-state]")].every((s) => s.getAttribute("data-preview-state") === "ready"), await scope.elementHandle(), { timeout: 15000 });
}

async function studio({ theme = "light", viewport = { width: 1440, height: 1000 }, tables = true } = {}) {
  const p = await newPage(b, { viewport });
  await p.addInitScript((t) => localStorage.setItem("pagewright-theme", t), theme);
  const db = await mockSupabase(p, { books: [bookRow()] });
  db.usage = { used: 0, limit: 60, extra: 0, plan: "pro" };
  db.series = [];
  db.sessions = [];
  if (tables) {
    db.styles = [];
    db.favorites = [];
  }
  await p.goto(`${BASE}/studio`);
  await p.waitForTimeout(1500);
  await p.getByRole("button", { name: /Picture book studio/ }).click();
  const dialog = p.getByRole("dialog", { name: "Picture book studio" });
  const gallery = dialog.getByTestId("style-gallery");
  await gallery.waitFor();
  return { p, db, dialog, gallery };
}

// ---- desktop, light
const { p, db, dialog, gallery } = await studio();
const cards = gallery.getByRole("radiogroup", { name: "Illustration style" }).getByRole("radio");
check((await cards.count()) === 18, "the studio shows the 10 color library styles and the 8 classic ones (no line-art styles)", String(await cards.count()));
const cardGroup = gallery.getByRole("radiogroup", { name: "Illustration style" });
await previewsReady(gallery);
check((await cardGroup.getByText("Placeholder", { exact: true }).count()) === 16 && (await cardGroup.getByText("AI preview", { exact: true }).count()) === 2, "the two generated color previews are labelled 'AI preview'; the 16 other cards stay 'Placeholder'", `${await cardGroup.getByText("Placeholder", { exact: true }).count()} / ${await cardGroup.getByText("AI preview", { exact: true }).count()}`);
// Generated previews: the real files, whole (object-contain), never stretched.
const shown = await gallery.locator("img[src^='/style-previews/']").evaluateAll(async (imgs) => (await Promise.all(imgs.map((i) => { i.loading = "eager"; return i.decode().then(() => i); }))).map((i) => ({ src: i.getAttribute("src"), nw: i.naturalWidth, nh: i.naturalHeight, fit: getComputedStyle(i).objectFit, box: i.getBoundingClientRect().width / i.getBoundingClientRect().height })));
check(shown.length === 2 && shown.every((x) => x.nw === 1184 && x.nh === 864 && x.fit === "contain" && Math.abs(x.box - 1184 / 864) < 0.02), "the previews load at their real 1184×864 and are shown whole, in their own shape", JSON.stringify(shown));
check((await gallery.getByRole("radio", { name: "Bold & Easy Coloring" }).count()) === 0, "coloring styles aren't offered for a color picture book");
check((await gallery.getByRole("radio", { name: "Watercolor", exact: true }).getAttribute("aria-checked")) === "true", "the old default style is still selected at first");
check(await dialog.getByRole("radiogroup", { name: "Colors" }).isVisible(), "a classic style keeps the shared color choices");
check((await gallery.getByText("Recommended").count()) > 0, "styles made for picture books are marked Recommended");
await previewsReady(gallery);
await p.screenshot({ path: shot("style-gallery-desktop-light.png") });

await gallery.getByRole("radio", { name: "Paper Craft" }).click();
const details = gallery.getByRole("region", { name: "Style details" });
check(await details.getByText("Not generated yet — the colors are a placeholder, not a result of the model.").isVisible(), "details say plainly when a preview is a placeholder");
await gallery.getByRole("radio", { name: "Magical Watercolor" }).click();
check((await gallery.getByRole("radio", { name: "Magical Watercolor" }).getAttribute("aria-checked")) === "true", "a library style is selected by clicking its card");
check(await details.getByText("An example drawn by gemini-2.5-flash-image (1184×864) — one picture, not a promise of every page.").isVisible(), "a generated preview names its model and size, as an example only");
const big = await details.getByRole("img", { name: "Preview of Magical Watercolor" }).evaluate(async (i) => (i.loading = "eager", await i.decode(), { w: i.getBoundingClientRect().width, h: i.getBoundingClientRect().height, nw: i.naturalWidth, nh: i.naturalHeight }));
check(big.nw === 1184 && Math.abs(big.w / big.h - 1184 / 864) < 0.02, "the detail view shows the whole preview, uncropped", JSON.stringify(big));
check((await details.getByRole("radiogroup", { name: "Palette" }).getByRole("radio").count()) >= 2 && !(await dialog.getByRole("radiogroup", { name: "Colors" }).isVisible()), "a library style offers its own palettes instead of the shared colors");
await details.getByRole("radiogroup", { name: "Palette" }).getByRole("radio").nth(1).click();
check((await details.getByRole("radiogroup", { name: "Palette" }).getByRole("radio").nth(1).getAttribute("aria-checked")) === "true", "a palette of the style can be chosen");
await previewsReady(gallery);
await details.screenshot({ path: shot("style-gallery-details.png") });
const col = await details.evaluate((d) => { const art = d.firstElementChild.getBoundingClientRect(); const img = d.querySelector("img").getBoundingClientRect(); return { box: art.height, img: img.height }; });
check(Math.abs(col.box - col.img) <= 3, "the detail picture's frame hugs the picture (no tall empty column beside long text)", JSON.stringify(col));

// search and filters
const search = gallery.getByPlaceholder("Search styles");
await search.fill("paper");
check((await cards.count()) >= 1 && (await gallery.getByRole("radio", { name: "Paper Craft" }).isVisible()), "search finds a style");
await search.fill("zzzz");
check(await gallery.getByText("No style matches.").isVisible(), "an empty search says so");
await search.fill("");
await gallery.getByLabel("Book type").selectOption("history");
check((await gallery.getByRole("radio", { name: "Historical Illustration" }).isVisible()) && !(await gallery.getByRole("radio", { name: "Paper Craft" }).isVisible()), "the book-type filter");
await gallery.getByLabel("Book type").selectOption("all");
await gallery.getByRole("button", { name: "Culinary", exact: true }).click();
check((await cards.count()) === 1 && (await gallery.getByRole("radio", { name: "Culinary Editorial" }).isVisible()), "the family filter");
await gallery.getByRole("button", { name: "All", exact: true }).click();

// favorites
await gallery.getByRole("button", { name: "Favorite: Paper Craft" }).click();
await p.waitForTimeout(300);
check(db.favorites.some((f) => f.style_id === "paper-craft") && (await gallery.getByRole("button", { name: "Favorite: Paper Craft" }).getAttribute("aria-pressed")) === "true", "a style is starred and saved to the account");
await gallery.getByRole("button", { name: "Favorites", exact: true }).click();
check((await cards.count()) === 1, "Favorites shows just the starred styles");
await gallery.getByRole("button", { name: "Favorite: Paper Craft" }).click();
await p.waitForTimeout(300);
check(db.favorites.length === 0 && (await gallery.getByText("No favorites yet — tap the heart on a style to keep it here.").isVisible()), "un-starring removes it");
await gallery.getByRole("button", { name: "All", exact: true }).click();

// a style of one's own: duplicate, save, edit (a new version each time)
await gallery.getByRole("radio", { name: "Gouache Storybook" }).click();
await gallery.getByRole("button", { name: "Duplicate as my style" }).click();
const editor = gallery.getByRole("form", { name: "My style" });
await editor.getByLabel("Name", { exact: true }).fill("Sea light");
await editor.getByLabel("Light", { exact: true }).fill("silver morning light from the sea");
await editor.screenshot({ path: shot("style-gallery-editor.png") });
await editor.getByRole("button", { name: "Save style" }).click();
await p.waitForTimeout(400);
check(db.styles.length === 1 && db.styles[0].name === "Sea light" && db.styles[0].version === 1 && /^custom-[a-z0-9]{4,40}$/.test(db.styles[0].id) && db.styles[0].style.basedOn === "gouache-storybook", "a duplicated style is saved to the account as version 1", JSON.stringify(db.styles[0] ?? {}).slice(0, 200));
check((await gallery.getByRole("radio", { name: "Sea light" }).getAttribute("aria-checked")) === "true" && (await gallery.getByText("v1", { exact: true }).isVisible()), "the new style is selected and shows its version");
check(await gallery.getByRole("status").getByText(/Books already started keep the version/).isVisible(), "saving says books already started keep their version");
await gallery.getByRole("region", { name: "Style details" }).getByRole("button", { name: "Edit" }).click();
await editor.getByLabel("Texture", { exact: true }).fill("visible linen canvas");
await editor.getByRole("button", { name: "Save style" }).click();
await p.waitForTimeout(400);
check(db.styles.length === 1 && db.styles[0].version === 2 && db.styles[0].style.texture === "visible linen canvas", "editing saves version 2 of the same style");
check(await gallery.getByText("v2", { exact: true }).isVisible(), "…and the card shows it");
await gallery.getByRole("button", { name: "New style" }).click();
check(await editor.getByLabel("Name", { exact: true }).isVisible(), "'New style' opens the editor too (from the selected style)");
await editor.getByRole("button", { name: "Cancel" }).click();

// per-book adjustments
await dialog.getByText("Adjust this style for this book only").click();
check(await dialog.getByLabel("Art direction (what the AI is told, in English)").isVisible(), "a book can adjust its style without changing the saved one");

// keyboard: the cards are real radios with focus rings
await gallery.getByRole("radio", { name: "Cinematic 3D" }).focus();
await p.keyboard.press("Enter");
check((await gallery.getByRole("radio", { name: "Cinematic 3D" }).getAttribute("aria-checked")) === "true", "a card can be chosen with the keyboard");
noPageErrors(p);
await p.close();

// ---- desktop, dark
const dark = await studio({ theme: "dark" });
check((await dark.p.evaluate(() => document.documentElement.getAttribute("data-theme"))) === "dark", "dark theme on");
await dark.gallery.getByRole("radio", { name: "Cinematic 3D" }).click();
await previewsReady(dark.gallery);
await dark.p.waitForTimeout(400); // the 200 ms fade-in
const darkLabels = await dark.gallery.getByRole("radiogroup", { name: "Illustration style" }).getByText("AI preview", { exact: true }).count();
const darkImgs = await dark.gallery.locator("img[src^='/style-previews/']").evaluateAll((imgs) => imgs.map((i) => i.complete && i.naturalWidth > 0 && getComputedStyle(i).opacity === "1"));
check(darkLabels === 2 && darkImgs.length === 3 && darkImgs.every(Boolean), "dark: both approved previews are loaded, decoded and visible before the screenshot", JSON.stringify({ darkLabels, darkImgs }));
await dark.p.screenshot({ path: shot("style-gallery-desktop-dark.png") });
await dark.gallery.getByRole("region", { name: "Style details" }).screenshot({ path: shot("style-gallery-details-dark.png") });
noPageErrors(dark.p);
await dark.p.close();

// ---- mobile, light and dark — and before sql/18: kept on this device only
for (const theme of ["light", "dark"]) {
  const m = await studio({ theme, viewport: { width: 390, height: 844 }, tables: false });
  // The gallery itself fits the phone (the studio's top bar overflows at 390 px on its own — not part of this change).
  const wider = await m.gallery.evaluate((g) => [g, ...g.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && e.getClientRects().length).length);
  check(wider === 0, `mobile ${theme}: everything in the gallery fits the screen`, String(wider));
  await m.gallery.getByRole("radio", { name: "Cinematic 3D" }).click();
  await m.gallery.getByRole("radio", { name: "Magical Watercolor" }).scrollIntoViewIfNeeded();
  await previewsReady(m.gallery);
  await m.p.screenshot({ path: shot(`style-gallery-mobile-${theme}.png`) });
  await m.gallery.getByRole("region", { name: "Style details" }).scrollIntoViewIfNeeded();
  await m.p.screenshot({ path: shot(`style-gallery-mobile-details-${theme}.png`) });
  if (theme === "light") {
    check(await m.gallery.getByText(/kept on this device only/).isVisible(), "before sql/18 runs, the gallery says styles stay on this device");
    await m.gallery.getByRole("button", { name: "Favorite: Clay Illustration" }).click();
    await m.p.waitForTimeout(200);
    check((await m.p.evaluate(() => localStorage.getItem("pagewright-style-favorites"))) === '["clay-illustration"]', "…and keeps favorites there");
  }
  noPageErrors(m.p);
  await m.p.close();
}

// ---- coloring flows: a line-art style, sent with every page
const c = await newPage(b, { viewport: { width: 1440, height: 1000 } });
const cdb = await mockSupabase(c, { books: [bookRow()] });
cdb.usage = { used: 0, limit: 20 };
await c.route(`${BASE}/api/plan-book`, (route) => route.fulfill({ json: { plan: { title: "Farm friends", ageGroup: "3-5", theme: "simple", captions: true, pages: [{ label: "Cow", subject: "a friendly cow" }, { label: "Pig", subject: "a happy pig" }] } } }));
const drawn = [];
await c.route(`${BASE}/api/generate-line-art`, (route) => {
  drawn.push(JSON.parse(route.request().postData()));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800"><circle cx="300" cy="400" r="200" fill="none" stroke="#000" stroke-width="12"/></svg>`;
  return route.fulfill({ json: { results: [{ ok: true, svgMarkup: svg }], refunded: 0 } });
});
await c.route(`${BASE}/api/check-page`, (route) => route.fulfill({ json: { problems: [] } }));
await c.goto(`${BASE}/studio`);
await c.waitForTimeout(1500);
await c.getByPlaceholder("A 20-page book of farm animals for 4-year-olds").fill("2 farm animals");
await c.getByRole("button", { name: "Plan the book" }).click();
const plan = c.getByRole("dialog", { name: "New book from a description" });
await plan.getByRole("textbox", { name: "Title" }).waitFor();
check((await plan.getByTestId("art-style-name").textContent()) === "Default", "a coloring book starts with the default drawing");
await plan.getByRole("button", { name: "Choose a style…" }).click();
const lineGallery = plan.getByTestId("style-gallery");
const lineCards = lineGallery.getByRole("radiogroup", { name: "Illustration style" }).getByRole("radio");
check((await lineCards.count()) === 2 && (await lineGallery.getByRole("radio", { name: "Magical Watercolor" }).count()) === 0, "a coloring flow offers only line-art styles", String(await lineCards.count()));
check(await plan.getByText("Coloring pages stay clean black outlines on white — the style only shapes the drawing.").isVisible(), "it says coloring pages stay black outlines on white");
check((await lineCards.getByText("AI preview", { exact: true }).count()) === 0 && (await lineCards.getByText("Placeholder", { exact: true }).count()) === 2, "Bold & Easy's preview was rejected (v1) and failed the coloring check (r2): neither is shown — both coloring styles show a placeholder");
check((await lineGallery.locator("img[src*='bold-easy']").count()) === 0, "no rejected or failed Bold & Easy picture is put in the gallery");
await lineGallery.getByRole("radio", { name: "Bold & Easy Coloring" }).click();
check(await lineGallery.getByRole("region", { name: "Style details" }).getByText("Not generated yet — the colors are a placeholder, not a result of the model.").isVisible(), "its details say there is no preview yet");
check((await plan.getByTestId("art-style-name").textContent()) === "Bold & Easy Coloring · v1", "the chosen style and its version are shown");
await c.screenshot({ path: shot("style-gallery-coloring.png") });
await lineGallery.getByRole("region", { name: "Style details" }).screenshot({ path: shot("style-gallery-details-coloring.png") });
await plan.getByRole("button", { name: "Create 2 pages" }).click();
await c.waitForURL(/\/studio\/editor\?book=/, { timeout: 20000 });
check(drawn.length >= 2 && drawn.every((d) => d.styleSpec?.id === "bold-easy-coloring" && d.styleSpec.version === 1 && d.styleSpec.output === "lineart" && d.style === "lineart"), "every page is drawn with the frozen line-art style", JSON.stringify(drawn.map((d) => d.styleSpec?.id)));
check((await c.evaluate(() => JSON.parse(localStorage.getItem("pagewright-art-options") ?? "{}").styleSpec?.id)) === "bold-easy-coloring", "the choice is remembered on this device");
noPageErrors(c);
await c.close();

// ---- a preview is labelled "AI preview" only once it has really loaded; a file that fails says so
const slow = await newPage(b, { viewport: { width: 1440, height: 1000 } });
let release;
const held = new Promise((r) => (release = r));
await slow.route("**/style-previews/magical-watercolor@v1.webp", async (route) => { await held; await route.continue(); });
await slow.route("**/style-previews/cinematic-3d@v1.webp", (route) => route.fulfill({ status: 404, body: "" }));
const sdb = await mockSupabase(slow, { books: [bookRow()] });
sdb.usage = { used: 0, limit: 60, extra: 0, plan: "pro" }; sdb.series = []; sdb.sessions = []; sdb.styles = []; sdb.favorites = [];
await slow.goto(`${BASE}/studio`);
await slow.waitForTimeout(1500);
await slow.getByRole("button", { name: /Picture book studio/ }).click();
const sg = slow.getByTestId("style-gallery");
await sg.waitFor();
const watercolor = sg.getByRole("radio", { name: "Magical Watercolor" });
const cinematic = sg.getByRole("radio", { name: "Cinematic 3D" });
await cinematic.getByText("Preview unavailable").waitFor({ timeout: 10000 });
check((await watercolor.getByText("Loading preview…").isVisible()) && (await watercolor.getByText("AI preview").count()) === 0, "while a preview is still loading it says so — no 'AI preview' label over an empty box");
check((await cinematic.getByText("AI preview").count()) === 0 && (await cinematic.locator("img").count()) === 0, "a preview file that fails shows 'Preview unavailable' with the palette stand-in, not an 'AI preview' label");
await slow.screenshot({ path: shot("style-gallery-loading-states.png") });
release();
await watercolor.getByText("AI preview").waitFor({ timeout: 10000 });
check(await watercolor.locator("img").evaluate((i) => i.complete && i.naturalWidth === 1184), "…and once it has loaded and decoded, it is labelled 'AI preview'");
await slow.close();

await b.close();
