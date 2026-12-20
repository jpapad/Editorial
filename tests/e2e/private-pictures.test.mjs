// Private pictures (a child drawn from a photo) seen by someone who isn't the
// book's owner — here through a share link. The private file is never
// requested; in its place, at its size, a card says why it isn't shown, and
// the page carries a short note (Greek and English). A page without one has
// no note.
import { BASE, launch, newPage, check, shot, noPageErrors } from "./harness.mjs";
import { mockSupabase, bookRow, TEST_USER } from "./mockSupabase.mjs";

const b = await launch();
const token = `pw-private:book-private/${TEST_USER.id}/${"b".repeat(64)}.png`;
const hero = { kind: "stamp", id: "hero", src: token, x: 106, y: 180, width: 400, height: 300, rotation: 0, scaleX: 1, scaleY: 1 };
const circle = { kind: "shape", id: "c1", shapeKind: "circle", x: 150, y: 250, width: 300, height: 300, rotation: 0, scaleX: 1, scaleY: 1, fill: "#ffffff", stroke: "#111827", strokeWidth: 6 };
const db = { books: [bookRow({ pages: [
  { id: "p1", pageNumber: 1, space: { width: 612, height: 792, bleed: 0 }, lines: [], objects: [hero] },
  { id: "p2", pageNumber: 2, space: { width: 612, height: 792, bleed: 0 }, lines: [], objects: [circle] },
] })], shares: [] };
db.shares.push({ token: "55555555-5555-4555-8555-555555555555", book_id: db.books[0].id, revoked_at: null });

for (const lang of ["en", "el"]) {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 900 } });
  const p = await newPage(ctx, { lang });
  await mockSupabase(p, { signedIn: false, db });
  const asked = [];
  p.on("request", (r) => { if (/book-private|pw-private/.test(r.url())) asked.push(r.url()); });
  await p.goto(`${BASE}/share/55555555-5555-4555-8555-555555555555`);
  await p.waitForSelector("canvas", { timeout: 30000 });
  await p.waitForTimeout(1500);
  const note = lang === "en" ? "A picture on this page is private (a child drawn from a photo). Only the book's owner can see it." : "Μια εικόνα σε αυτή τη σελίδα είναι ιδιωτική (παιδί σχεδιασμένο από φωτογραφία). Τη βλέπει μόνο ο κάτοχος του βιβλίου.";
  check(await p.getByRole("note").filter({ hasText: note }).isVisible(), `${lang}: the page says a picture is private, and why`);
  const stand = await p.evaluate(() => {
    const img = window.Konva.stages[0].find("Image").find((n) => n.width() === 400 && n.height() === 300);
    const el = img?.image();
    return el ? { src: el.src.slice(0, 22), w: el.width, h: el.height } : null;
  });
  check(stand !== null && stand.src.startsWith("data:image/png") && Math.abs(stand.w / stand.h - 4 / 3) < 0.01, `${lang}: the picture's place shows a stand-in of its own shape, not an empty gap`, JSON.stringify(stand));
  check(asked.length === 0, `${lang}: the private file is never requested`, asked.join(" "));
  await p.screenshot({ path: shot(`private-picture-share-${lang}.png`) });
  // Swipe to the next page (how the coloring board turns pages).
  const cb = await p.locator("canvas").first().boundingBox();
  await p.mouse.move(cb.x + cb.width * 0.8, cb.y + cb.height * 0.9);
  await p.mouse.down();
  await p.mouse.move(cb.x + cb.width * 0.1, cb.y + cb.height * 0.9, { steps: 8 });
  await p.mouse.up();
  await p.waitForTimeout(600);
  const where = (await p.getByText(lang === "en" ? /page \d of 2/i : /σελίδα \d από 2/i).first().textContent()) ?? "";
  check(/(page|σελίδα) 2 (of|από) 2/i.test(where), `${lang}: swiped to page 2`, where);
  await p.waitForTimeout(800);
  check((await p.getByRole("note").count()) === 0, `${lang}: a page without a private picture has no note`);
  noPageErrors(p);
  await ctx.close();
}
await b.close();
