// Ready-made page library (editor dialog + admin bulk maker) and AI cover art.
// The AI routes are stubbed; Supabase is the in-memory mock.
import { BASE, launch, newPage, openEditor, check, shot, noPageErrors } from "./harness.mjs";
import { mockSupabase } from "./mockSupabase.mjs";

const svg = (label) => `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800"><rect x="40" y="40" width="520" height="720" fill="none" stroke="#000" stroke-width="10"/><text x="300" y="420" font-size="60" text-anchor="middle">${label}</text></svg>`;
const libRow = (i, category, subject) => ({ id: `00000000-0000-4000-8000-00000000000${i}`, category, subject, src: `https://lib.example/${i}.svg`, width: 600, height: 800, created_by: null, created_at: `2026-12-1${i}T00:00:00Z` });

const b = await launch();

// ---- Editor: add pages from the library, then paint the cover with AI
{
  const p = await newPage(b, { viewport: { width: 1440, height: 1000 } });
  const writes = [];
  const db = await mockSupabase(p, { signedIn: false, onWrite: (k, v) => writes.push([k, v]) });
  db.library = [libRow(1, "Farm", "a cow"), libRow(2, "Farm", "a pig"), libRow(3, "Ocean", "a whale")];
  await p.route("https://lib.example/**", (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" }, body: svg(route.request().url().slice(-5, -4)) }));
  const coverCalls = [];
  await p.route(`${BASE}/api/generate-cover`, (route) => {
    coverCalls.push(JSON.parse(route.request().postData()));
    route.fulfill({ status: 200, json: { src: `data:image/svg+xml;utf8,${encodeURIComponent(svg("COVER"))}`, width: 600, height: 800 } });
  });

  await openEditor(p);
  await p.getByRole("button", { name: "Add page" }).click();
  await p.getByRole("button", { name: /Ready-made pages…/ }).click();
  const dialog = p.getByRole("dialog", { name: "Ready-made pages" });
  await dialog.getByRole("button", { name: "Farm · 2" }).waitFor();
  check((await dialog.getByRole("button", { name: "Ocean · 1" }).count()) === 1, "the library dialog lists categories with their page counts");
  await dialog.getByRole("button", { name: "a cow" }).click();
  await dialog.getByRole("button", { name: "a pig" }).click();
  check((await dialog.getByRole("button", { name: "a cow" }).getAttribute("aria-pressed")) === "true", "picked pages are marked");
  await dialog.getByRole("button", { name: "Ocean · 1" }).click();
  await dialog.getByRole("button", { name: "a whale" }).click();
  await p.screenshot({ path: shot("library-dialog.png") });
  await dialog.getByRole("button", { name: "Add 3 pages" }).click();
  await p.waitForTimeout(1200);
  check((await p.getByRole("button", { name: /^Page 4/ }).count()) === 1, "picks from several categories are added as pages (1 + 3)");
  const pictures = await p.evaluate(() => window.Konva.stages[0].find("Image").length);
  check(pictures >= 1, "the new page shows its library picture", String(pictures));

  await p.getByRole("tab", { name: "Cover" }).click(); await p.waitForTimeout(800);
  await p.getByRole("textbox", { name: "What should the cover show?" }).fill("happy farm animals");
  const before = await p.evaluate(() => window.Konva.stages[0].find("Image").length);
  const beforeIds = await p.evaluate(() => window.Konva.stages[0].find("Image").map((n) => n._id));
  await p.getByRole("button", { name: "Paint the front cover" }).click();
  await p.waitForTimeout(1500);
  const after = await p.evaluate(() => window.Konva.stages[0].find("Image").length);
  check(coverCalls.length === 1 && coverCalls[0].description === "happy farm animals" && coverCalls[0].ratio === "3:4" && coverCalls[0].title, "the cover request carries the book title, the scene and the front panel's shape", JSON.stringify(coverCalls[0]));
  check(after === before + 1, "the painted cover is placed on the cover", `${before} → ${after}`);
  const front = await p.evaluate((ids) => {
    const stage = window.Konva.stages[0];
    const img = stage.find("Image").find((n) => !ids.includes(n._id));
    const r = img.getClientRect({ relativeTo: stage });
    const all = stage.find("Image").map((n) => n.getClientRect({ relativeTo: stage }));
    const width = Math.max(...all.map((a) => a.x + a.width)) - Math.min(...all.map((a) => a.x));
    return { x: Math.round(r.x - Math.min(...all.map((a) => a.x))), w: Math.round(r.width), spread: Math.round(width) };
  }, beforeIds);
  check(front.x > front.spread * 0.45 && front.w < front.spread * 0.6, "the art sits on the front half (right of the spine)", JSON.stringify(front));
  await p.screenshot({ path: shot("ai-cover.png") });

  await p.unroute(`${BASE}/api/generate-cover`);
  await p.route(`${BASE}/api/generate-cover`, (route) => route.fulfill({ status: 502, json: { error: "Google (gemini-3-pro-image) failed: quota reached — try again later." } }));
  await p.getByRole("button", { name: "Paint the front cover" }).click();
  await p.waitForTimeout(800);
  check(await p.getByText(/quota reached/).isVisible(), "a failed cover shows why");
  noPageErrors(p);
  await p.close();
}

// ---- Admin: suggest subjects and make library pages in bulk
{
  const p = await newPage(b, { viewport: { width: 1280, height: 1400 }, acceptDialogs: true });
  const writes = [];
  const db = await mockSupabase(p, { isAdmin: true, onWrite: (k, v) => writes.push([k, v]) });
  db.library = [libRow(1, "Farm", "a cow")];
  db.storage = {};
  await p.route("https://lib.example/**", (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", body: svg("x") }));
  const ideaCalls = [];
  await p.route(`${BASE}/api/page-library-ideas`, (route) => {
    ideaCalls.push(JSON.parse(route.request().postData()));
    route.fulfill({ status: 200, json: { subjects: ["a pig in mud", "a horse"] } });
  });
  const drawn = [];
  await p.route(`${BASE}/api/generate-line-art`, (route) => {
    const req = JSON.parse(route.request().postData());
    drawn.push(req);
    if (req.subject === "a broken one") return route.fulfill({ status: 502, json: { results: [{ ok: false, error: "Google failed" }] } });
    route.fulfill({ status: 200, json: { results: [{ ok: true, svgMarkup: svg(req.subject) }] } });
  });

  await p.goto(`${BASE}/studio/admin`);
  const card = p.getByRole("region", { name: "Ready-made page library" });
  await card.waitFor({ timeout: 30000 });
  check((await card.getByText("Farm · 1").count()) === 1, "the admin card shows pages per category");
  await card.getByRole("button", { name: "Suggest subjects" }).click();
  await p.waitForTimeout(800);
  check(ideaCalls[0]?.category === "Animals" && ideaCalls[0]?.count === 12, "ideas are asked for the chosen category and count", JSON.stringify(ideaCalls[0]));
  const box = card.getByRole("textbox", { name: /Subjects, one per line/ });
  check((await box.inputValue()) === "a pig in mud\na horse", "suggested subjects fill the list");
  await box.fill("a pig in mud\na horse\na broken one");
  check(await card.getByText("about $0.12 from the Google credit").isVisible(), "the cost estimate follows the list (3 × ~$0.04)");
  await card.getByRole("button", { name: "Make 3 pages" }).click();
  await card.getByText("3 of 3 done · 1 failed").waitFor({ timeout: 30000 });
  const inserted = writes.filter((w) => w[0] === "page_library").map((w) => w[1]);
  check(inserted.length === 2 && inserted.every((r) => r.category === "Animals" && /^https?:\/\//.test(r.src) && r.width > 0), "each made page is uploaded and catalogued", JSON.stringify(inserted.map((r) => [r.subject, r.src.slice(0, 40)])));
  check(drawn.every((d) => d.theme === "Animals" && d.aspectRatio === "portrait"), "pages are drawn as full portrait pages in the category's theme");
  check((await box.inputValue()) === "a broken one", "what failed stays in the list to try again");
  check((await card.getByRole("img").count()) === 3, "the new pages appear under Latest pages");
  await card.getByRole("img", { name: "a cow" }).hover();
  await card.getByRole("button", { name: "Remove “a cow” from the library" }).click();
  await p.waitForTimeout(800);
  check(writes.some((w) => w[0] === "page_library_delete"), "a supervisor removes a page from the library");
  await p.screenshot({ path: shot("admin-library.png"), fullPage: true });
  noPageErrors(p);
}

await b.close();
