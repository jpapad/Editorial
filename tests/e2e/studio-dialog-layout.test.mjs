// The picture-book studio dialog at common screen sizes (Pagewright 2.0,
// phase 1B human review): the title and Close stay reachable at the top and
// the step's main action at the bottom however far it scrolls; nothing runs
// wider than the dialog; on phones only the dialog itself scrolls (no list
// scrolling inside it). Screenshots of each size. AI endpoints are mocked.
import { BASE, launch, newPage, check, shot, noPageErrors } from "./harness.mjs";
import { mockSupabase, bookRow } from "./mockSupabase.mjs";

const b = await launch();
const SIZES = [
  { name: "phone-360", width: 360, height: 640 },
  { name: "phone-390", width: 390, height: 844 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "desktop-1440", width: 1440, height: 1000 },
];

for (const size of SIZES) {
  const p = await newPage(b, { viewport: { width: size.width, height: size.height } });
  const db = await mockSupabase(p, { books: [bookRow()] });
  db.usage = { used: 0, limit: 60, extra: 0, plan: "pro" };
  db.series = [];
  db.sessions = [];
  db.styles = [];
  db.favorites = [];
  await p.goto(`${BASE}/studio`);
  await p.waitForTimeout(1500);
  await p.getByRole("button", { name: /Picture book studio/ }).click();
  const dialog = p.getByRole("dialog", { name: "Picture book studio" });
  await dialog.getByTestId("style-gallery").waitFor();
  await dialog.getByRole("textbox").first().fill("A shy little owl finds a firefly friend");

  const inView = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth && (el === top || el.contains(top)); });
  const close = dialog.getByRole("button", { name: "Close" });
  const title = dialog.locator("#picture-book-title");
  const primary = dialog.getByRole("button", { name: "Write the story" });

  check(await inView(close) && await inView(title), `${size.name}: the title and Close are visible at the top`);
  check(await inView(primary), `${size.name}: the main action is reachable without scrolling`);
  const box = await dialog.boundingBox();
  check(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width + 0.5 && box.y + box.height <= size.height + 0.5, `${size.name}: the dialog fits the screen`, JSON.stringify(box));

  // Nothing inside is wider than the dialog (no sideways scroll, no clipped controls).
  const wide = await dialog.evaluate((d) => { const r = d.getBoundingClientRect(); return [...d.querySelectorAll("*")].filter((e) => e.getClientRects().length && e.getBoundingClientRect().width > 0 && (e.getBoundingClientRect().right > r.right + 1 || e.getBoundingClientRect().left < r.left - 1)).map((e) => e.tagName + "." + String(e.className).slice(0, 40)).slice(0, 5); });
  check(wide.length === 0 && (await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)), `${size.name}: nothing runs wider than the dialog`, JSON.stringify(wide));

  // Scroll containers inside the dialog.
  const nested = await dialog.evaluate((d) => [...d.querySelectorAll("*")].filter((e) => { const s = getComputedStyle(e); return e.tagName !== "TEXTAREA" && /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1; }).map((e) => e.tagName + "." + String(e.className).slice(0, 50)));
  if (size.width < 640) check(nested.length === 0, `${size.name}: only the dialog scrolls — no list scrolling inside it`, JSON.stringify(nested));
  else console.log(`INFO ${size.name}: inner scroll areas: ${nested.length ? nested.join(" | ") : "none"}`);

  await p.screenshot({ path: shot(`studio-dialog-${size.name}-top.png`) });
  // Scroll to the very bottom: header and actions still there.
  await dialog.evaluate((d) => (d.scrollTop = d.scrollHeight));
  await p.waitForTimeout(150);
  check(await inView(close) && await inView(title), `${size.name}: after scrolling to the bottom, the title and Close are still visible`);
  check(await inView(primary), `${size.name}: …and so is the main action`);
  // Halfway: the sticky header and actions don't cover each other or leave a gap content shows through.
  await dialog.evaluate((d) => (d.scrollTop = d.scrollHeight / 2));
  await p.waitForTimeout(150);
  const edges = await dialog.evaluate((d) => { const r = d.getBoundingClientRect(); const head = d.querySelector("#picture-book-title").parentElement.getBoundingClientRect(); const act = [...d.querySelectorAll("button")].find((x) => x.textContent.includes("Write the story")).parentElement.getBoundingClientRect(); return { headTop: Math.round(head.top - r.top), actBottom: Math.round(r.bottom - act.bottom), between: Math.round(act.top - head.bottom) }; });
  check(edges.headTop <= 1 && edges.actBottom <= 1 && edges.between > 100, `${size.name}: mid-scroll, the header is pinned to the top edge and the actions to the bottom edge`, JSON.stringify(edges));
  await p.screenshot({ path: shot(`studio-dialog-${size.name}-scrolled.png`) });
  await close.click();
  check(!(await dialog.isVisible()), `${size.name}: Close works from the scrolled view`);
  noPageErrors(p);
  await p.close();
}

await b.close();
