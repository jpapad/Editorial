// Phase 1E.6 — a book with a PRIVATE picture (a synthetic stand-in for a
// child's personalised page, in alice's private bucket) against the STAGING
// stack: the owner's editor and PDF export, a collaborator (carol, editor),
// a viewer (dave), another user (bob), and the public share link — through
// a real browser session and the real API. What must hold: only the owner
// ever receives the private picture; nobody else's PDF contains it; no
// private storage path, owner id or signed link leaks through the share
// link's data or the PDF; a collaborator's save keeps the private token.
// Every non-loopback request is aborted. No AI is involved.
//
//   source ~/pagewright-staging-native/bin/sb-env.sh && \
//   node node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.json tests/staging/browser-private-export.test.mts
import fs from "node:fs";
import { decodePng } from "../../src/lib/pngDecode";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { chromium, type BrowserContext } from "playwright";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { API, ANON, call, check, finish, sql, users } from "./lib.mjs";

const APP = process.env.PW_STAGING_APP ?? "http://127.0.0.1:3001";
const MOCK = process.env.PW_MOCK_ORIGIN ?? "http://127.0.0.1:4599";
if (![APP, MOCK, API].every((u) => /^http:\/\/127\.0\.0\.1:\d+$/.test(u))) process.exit(2);
const watchdog = setTimeout(() => { console.log("FAIL watchdog: browser-private-export exceeded 480 s"); process.exit(1); }, 480_000);
watchdog.unref();

type U = { id: string; email: string; password: string };
const U = users() as Record<string, U>;
const RUN = `priv${Date.now().toString(36)}`;
const client = async (name: string): Promise<SupabaseClient> => {
  const c = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email: U[name].email, password: U[name].password });
  if (error) throw new Error(`${name}: ${error.message}`);
  return c;
};
const A = await client("alice"), B = await client("bob"), C = await client("carol");
const anon = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
const mockBefore = (await call(`${MOCK}/__mock/calls`)).body as unknown as { generateImage: number; generateText: number };

// ---- a synthetic private picture: a bold, recognisable pattern
function png(w: number, h: number): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc(h * (1 + w * 3));
  const salt = Date.now() & 255;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(((x >> 5) + (y >> 5)) % 2 ? [220, 30, (salt + x) & 255] : [20, 40, 200], y * (1 + w * 3) + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const bytes = png(640, 640);
const sha = createHash("sha256").update(bytes).digest("hex");
const privPath = `${U.alice.id}/${sha}.png`;
const { error: upErr } = await A.storage.from("book-private").upload(privPath, bytes, { contentType: "image/png" });
check(!upErr, "alice stores a synthetic private picture", upErr?.message);
const TOKEN = `pw-private:book-private/${privPath}`;

// ---- leftovers of an earlier run that stopped before its clean-up (they would break integration-api's book counts)
{
  const { data: stale } = await A.from("books").select("id, title").like("title", "priv% Private");
  for (const b of (stale ?? []) as { id: string; title: string }[]) if (/^priv[a-z0-9]+ Private$/.test(b.title)) await A.from("books").delete().eq("id", b.id);
}

// ---- alice's book: page 1 shows the private picture, page 2 is plain
const pages = [
  { id: "p1", pageNumber: 1, lines: [], objects: [], background: { image: TOKEN } },
  { id: "p2", pageNumber: 2, lines: [], objects: [], background: { color: "#ffffff" } },
];
const { data: book, error: bookErr } = await A.from("books").insert({ user_id: U.alice.id, title: `${RUN} Private`, pages, status: "draft", trim_size: "8.5x11", collection: null }).select("id").single();
check(!bookErr && Boolean(book), "alice's book with a private picture is created (stored as a token, never a link)", bookErr?.message);
const BOOK = (book as { id: string }).id;
sql(`insert into public.book_members (book_id, user_id, role, email) values ('${BOOK}', '${U.carol.id}', 'editor', '${U.carol.email}'), ('${BOOK}', '${U.dave.id}', 'viewer', '${U.dave.email}')`);
const { data: share, error: shareErr } = await A.from("book_shares").insert({ book_id: BOOK }).select("token").single();
check(!shareErr, "alice makes a share link", shareErr?.message);
const SHARE = (share as { token: string }).token;

// ---- API level
check(((await B.from("books").select("id").eq("id", BOOK)).data ?? []).length === 0, "bob can't read alice's book");
const carolSign = await C.storage.from("book-private").createSignedUrls([privPath], 60);
check(Boolean(carolSign.error) || !(carolSign.data ?? []).some((d) => d.signedUrl), "carol (editor) can't sign alice's private picture");
const anonSign = await anon.storage.from("book-private").createSignedUrl(privPath, 60);
check(Boolean(anonSign.error) || !anonSign.data?.signedUrl, "the share's anonymous visitor can't sign it either");
const shared = await anon.rpc("get_shared_book", { share_token: SHARE });
const sharedText = JSON.stringify(shared.data ?? null);
check(!shared.error && Array.isArray((shared.data as { pages?: unknown[] })?.pages), "the share link returns the book's pages", shared.error?.message);
check(!sharedText.includes(U.alice.id) && !sharedText.includes(sha), "the share link's data names neither alice's id nor the private picture's path", sharedText.slice(0, 300));
check(!/\/object\/sign\//.test(sharedText) && !/token=/.test(sharedText), "…and carries no signed link");

// ---- browser level
const browser = await chromium.launch();
const blocked: string[] = [];
interface Visit { ctx: BrowserContext; privateOk: number; privateTried: number; pdf: Buffer | null; errors: string[] }
async function visit(name: string | null, url: string, exportPdf: boolean): Promise<Visit> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  await ctx.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    if (host === "127.0.0.1" || host === "localhost") return route.continue();
    blocked.push(route.request().url());
    return route.abort("blockedbyclient");
  });
  await ctx.addInitScript(() => localStorage.setItem("pagewright-lang", "en"));
  const v: Visit = { ctx, privateOk: 0, privateTried: 0, pdf: null, errors: [] };
  const p = await ctx.newPage();
  p.on("pageerror", (e) => v.errors.push(e.message));
  p.on("response", (r) => {
    if (r.url().includes(sha) && r.url().includes("/storage/v1/object/")) {
      v.privateTried++;
      if (r.status() === 200 && /\/object\/(sign|authenticated|public)\//.test(r.url())) v.privateOk++;
    }
  });
  if (name) {
    await p.goto(`${APP}/login`);
    await p.locator("#pw-email").fill(U[name].email);
    await p.locator("#pw-password").fill(U[name].password);
    await p.locator("form button[type=submit]").click();
    await p.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }).catch(() => {});
  }
  await p.goto(url);
  await p.waitForTimeout(6000);
  if (exportPdf) {
    // Phase 3: a book without bleed exports as a digital PDF (no page-count rule, no blank page added).
    const dl = p.waitForEvent("download", { timeout: 120000 }).catch(() => null);
    await p.getByRole("button", { name: "Export", exact: true }).first().click({ timeout: 20000 });
    const dialog = p.getByRole("dialog", { name: "Export digital PDF" });
    await dialog.waitFor({ timeout: 15000 }).catch(() => v.errors.push("the digital export dialog did not open"));
    await dialog.getByRole("button", { name: "Export PDF", exact: true }).click().catch(() => v.errors.push("no Export PDF button"));
    const d = await dl;
    if (d) v.pdf = fs.readFileSync((await d.path())!);
    const alert = await dialog.getByRole("alert").innerText().catch(() => "");
    if (alert) v.errors.push(`export: ${alert}`);
    await dialog.getByRole("button", { name: "Close", exact: true }).last().click().catch(() => {});
    // Let the autosave that follows the export (it captured fresh page snapshots) reach the database, as it would for a user.
    await p.waitForTimeout(4000);
  }
  return v;
}
/** The PDF's Info dictionary. PDFKit writes each value as an indirect object: "/Title 12 0 R" … "12 0 obj (…) endobj". */
function pdfInfo(b: Buffer | null): Record<string, string> {
  const s = b ? b.toString("latin1") : "";
  const decode = (v: string) => {
    if (v.startsWith("<")) {
      const buf = Buffer.from(v.slice(1, -1).replace(/\s/g, ""), "hex");
      return buf[0] === 0xfe && buf[1] === 0xff ? Buffer.from(buf.subarray(2)).swap16().toString("utf16le") : buf.toString("latin1");
    }
    return v.slice(1, -1);
  };
  const out: Record<string, string> = {};
  const trailerInfo = /\/Info (\d+) 0 R/.exec(s);
  const dict = trailerInfo ? new RegExp(`(?:^|\\n)${trailerInfo[1]} 0 obj\\s*<<([\\s\\S]*?)>>`).exec(s)?.[1] ?? "" : "";
  for (const m of dict.matchAll(/\/(\w+)\s+(?:(\d+) 0 R|(\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f\s]*>))/g)) {
    const raw = m[2] ? new RegExp(`(?:^|\\n)${m[2]} 0 obj\\s*(\\((?:\\\\.|[^\\\\)])*\\)|<[0-9A-Fa-f\\s]*>)`).exec(s)?.[1] ?? "" : m[3];
    out[m[1]] = decode(raw);
  }
  return out;
}
const pdfText = (b: Buffer | null) => (b ? b.toString("latin1") : "");
const noLeak = (b: Buffer | null) => { const s = pdfText(b); return Boolean(b) && !s.includes("pw-private") && !s.includes(U.alice.id) && !s.includes(sha) && !/object\/sign|token=/.test(s); };

const owner = await visit("alice", `${APP}/studio/editor?book=${BOOK}`, true);
check(owner.privateOk >= 1, "the owner's editor opens the private picture through a signed link", `${owner.privateOk}/${owner.privateTried}`);
check(Boolean(owner.pdf) && pdfText(owner.pdf).startsWith("%PDF"), "the owner exports a PDF", `${owner.pdf?.length ?? 0} bytes`);
check(noLeak(owner.pdf), "the owner's PDF holds no token, storage path, owner id or signed link");
check((pdfText(owner.pdf).match(/\/Subtype \/Image/g) ?? []).length >= 1, "the owner's digital PDF embeds the private picture itself (its pixels, fetched through the signed link — the link is not written)");
const info = pdfInfo(owner.pdf);
check(info.Title === `${RUN.toLowerCase()}-private` || info.Title === `${RUN} Private`, "the PDF's title is the book's own name", JSON.stringify(info));
check(Object.keys(info).every((k) => ["Title", "Producer", "Creator", "CreationDate", "ModDate"].includes(k)), "the PDF carries no other metadata", Object.keys(info).join(","));
check(owner.errors.length === 0, "no page errors for the owner", owner.errors.join(" | "));
await owner.ctx.close();
// The owner's editor draws the private picture itself, so a page snapshot (thumbnailDataUrl) of that page IS the picture,
// at low resolution. The book row is read by every collaborator, so no such snapshot may be stored with it.
const privThumbs = sql(`select count(*) from public.books b, jsonb_array_elements(b.pages) p where b.id='${BOOK}' and p::text like '%pw-private:%' and coalesce(p->>'thumbnailDataUrl','') <> ''`);
const allThumbs = sql(`select count(*) from public.books b, jsonb_array_elements(b.pages) p where b.id='${BOOK}' and coalesce(p->>'thumbnailDataUrl','') <> ''`);
let thumbEvidence = "";
if (privThumbs !== "0") {
  // What such a snapshot holds: the share of its pixels in the private picture's own red/blue checker colours.
  const dataUrl = sql(`select p->>'thumbnailDataUrl' from public.books b, jsonb_array_elements(b.pages) p where b.id='${BOOK}' and p::text like '%pw-private:%' and coalesce(p->>'thumbnailDataUrl','') <> '' limit 1`);
  const dec = decodePng(new Uint8Array(Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64")));
  if (dec.ok) {
    const { data, width, height, channels } = dec.png;
    let hits = 0;
    for (let i = 0; i < width * height; i++) { const r = data[i * channels], g = data[i * channels + 1], b = data[i * channels + 2]; if ((r > 170 && g < 80) || (b > 150 && r < 70 && g < 90)) hits++; }
    thumbEvidence = ` — that snapshot is ${width}×${height} and ${Math.round((hits / (width * height)) * 100)}% of its pixels are the private picture's checker colours`;
  }
}
check(privThumbs === "0", "no snapshot of a page showing a private picture is stored with the book (collaborators read it)", `${privThumbs} private-page snapshots, ${allThumbs} snapshots in all${thumbEvidence}`);

const carol = await visit("carol", `${APP}/studio/editor?book=${BOOK}`, true);
check(carol.privateOk === 0, "carol (editor) never receives the private picture", `${carol.privateOk}/${carol.privateTried}`);
check(Boolean(carol.pdf) && noLeak(carol.pdf), "carol can export the book, and her PDF has no private path or link", `${carol.pdf?.length ?? 0} bytes`);
check(Boolean(owner.pdf && carol.pdf) && createHash("sha256").update(owner.pdf!).digest("hex") !== createHash("sha256").update(carol.pdf!).digest("hex"), "carol's PDF differs from the owner's (a placeholder where the private picture is)");
check(carol.errors.length === 0, "no page errors for carol", carol.errors.join(" | "));
await carol.ctx.close();
const stored = sql(`select pages->0->'background'->>'image' from public.books where id='${BOOK}'`);
check(stored === TOKEN, "after the collaborator's session the book still holds the private token (not a link, not lost)", stored);

const dave = await visit("dave", `${APP}/studio/editor?book=${BOOK}`, false);
check(dave.privateOk === 0, "dave (viewer) never receives the private picture", `${dave.privateOk}/${dave.privateTried}`);
await dave.ctx.close();
const bob = await visit("bob", `${APP}/studio/editor?book=${BOOK}`, false);
check(bob.privateOk === 0, "bob (not a member) never receives it", `${bob.privateOk}/${bob.privateTried}`);
await bob.ctx.close();
const visitor = await visit(null, `${APP}/share/${SHARE}`, false);
check(visitor.privateOk === 0, "the share link's visitor never receives it", `${visitor.privateOk}/${visitor.privateTried}`);
check(visitor.errors.length === 0, "the share page renders without errors", visitor.errors.join(" | "));
await visitor.ctx.close();
await browser.close();

const mockAfter = (await call(`${MOCK}/__mock/calls`)).body as unknown as { generateImage: number; generateText: number };
check(mockAfter.generateImage === mockBefore.generateImage && mockAfter.generateText === mockBefore.generateText, "no AI call");
// The editor asks Google Fonts for its kid fonts (pre-existing, src/components/editor/kidFonts) — aborted here. Nothing private may ride on any outbound attempt.
const outbound = [...new Set(blocked)];
check(outbound.every((u) => /^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u)), "the only outbound attempts are the editor's font requests (all aborted)", outbound.join(" "));
check(outbound.every((u) => !u.includes(U.alice.id) && !u.includes(sha) && !u.includes(BOOK) && !u.includes(SHARE)), "no outbound attempt carries a user id, a picture path, a book id or a share token", outbound.join(" "));

// ---- clean up
await A.from("books").delete().eq("id", BOOK);
await A.storage.from("book-private").remove([privPath]);
check(sql(`select count(*) from public.books where id='${BOOK}'`) === "0", "the test book is removed (its shares and members with it)");
finish("browser-private-export");
