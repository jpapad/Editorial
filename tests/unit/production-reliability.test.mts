// Pagewright 2.0, phase 1A — production reliability: what a picture really
// is (measured, never assumed), the job ledger that keeps a picture from
// being paid for twice, sessions that survive closing the studio, the check
// that a book has every picture of its plan, character sheets matched by id,
// and server-side storage with references read only from the user's own
// folder. No network: storage, the database and fetch are fakes.
import { assetIdFromUrl, imageDimensions, meetsRequest, parseImageMeta, printDpi, qualityLabel, sizeTier, PICTURE_BOOK_PROMPT_VERSION } from "../../src/lib/imageAsset";
import { claimJob, jobDecision, parseJobResult, STALE_RUNNING_MS, validJobKey, type JobsDb } from "../../src/lib/imageJobs";
import { attemptName, checkBook, COVER, jobKey, parseSession, serializeSession, sessionProgress, type SessionState } from "../../src/utils/pictureBookSession";
import { loadReference, ownAssetPath, storePicture, type StorageLike } from "../../src/lib/serverAssets";
import { buildFinalPrompt, buildPagePrompt } from "../../src/services/pictureBook";
import { measureDataUri, pictureBookArtWithFallback } from "../../src/services/aiGenerator";
let fails = 0; const ok = (c: boolean, m: string, detail = "") => { console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : "")); if (!c) fails++; };

// ---- fake pictures: just enough header for each format
function png(w: number, h: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}
function jpeg(w: number, h: number): Buffer {
  // SOI, an APP0 segment to skip, then SOF0 with the size.
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
}
function webpVp8x(w: number, h: number): Buffer {
  const b = Buffer.alloc(30);
  b.write("RIFF", 0, "latin1");
  b.write("WEBP", 8, "latin1");
  b.write("VP8X", 12, "latin1");
  b.writeUIntLE(w - 1, 24, 3);
  b.writeUIntLE(h - 1, 27, 3);
  return b;
}
const dataUri = (b: Buffer, mime = "image/png") => `data:${mime};base64,${b.toString("base64")}`;

// ---- measuring, never assuming
ok(JSON.stringify(imageDimensions(png(4096, 4096))) === '{"width":4096,"height":4096,"mime":"image/png"}', "a PNG's size is read from its header");
ok(JSON.stringify(imageDimensions(jpeg(3584, 4800))) === '{"width":3584,"height":4800,"mime":"image/jpeg"}', "a JPEG's size is read from its frame header (no made-up 1024×1024)");
ok(JSON.stringify(imageDimensions(webpVp8x(2048, 1536))) === '{"width":2048,"height":1536,"mime":"image/webp"}', "a WebP's size too");
ok(imageDimensions(Buffer.from("not a picture at all, really, honestly")) === null, "anything else is unreadable, not guessed");
ok(sizeTier(4096, 4096) === "4K" && sizeTier(3584, 4800) === "4K" && sizeTier(2048, 2048) === "2K" && sizeTier(1536, 1024) === "1K" && sizeTier(512, 512) === "small", "the tier comes from the real pixels");
ok(meetsRequest({ requestedSize: "4K", deliveredSize: "4K" }) && !meetsRequest({ requestedSize: "4K", deliveredSize: "1K" }) && meetsRequest({ deliveredSize: "1K" }), "4K asked but 1K delivered does not meet the request");
const short = qualityLabel({ width: 1536, height: 1024, requestedSize: "4K", deliveredSize: "1K" });
ok(short.short && short.text === "1K · 1536×1024 (4K asked)" && qualityLabel({ width: 4096, height: 4096, requestedSize: "4K", deliveredSize: "4K" }).text === "4K · 4096×4096", "the label shows what arrived, and notes when less than asked", short.text);
ok(printDpi(2550, 2550, 8.5, 8.5) === 300 && printDpi(1024, 1024, 8.5, 8.5) === 120, "print resolution at the trim size");
const spoofed = parseImageMeta({ provider: "openai", model: "gpt-image-2.5-flare", width: 1024, height: 1024, deliveredSize: "4K", requestedSize: "4K", costUsd: -1, referenceIds: ["a", 3] });
ok(spoofed?.deliveredSize === "1K" && spoofed.costUsd === null && spoofed.referenceIds.join() === "a", "stored metadata is re-measured: a claim of 4K on 1024 px is not believed; an unknown cost stays null, never 0");
ok(parseImageMeta({ provider: "midjourney", model: "x", width: 1, height: 1 }) === null && parseImageMeta({ provider: "google", model: "m", width: 0, height: 5 }) === null, "unknown providers and sizeless metadata are dropped");
ok(PICTURE_BOOK_PROMPT_VERSION.startsWith("pb-"), "pictures carry the prompt version");
ok(assetIdFromUrl(`https://x.supabase.co/storage/v1/object/public/book-images/11111111-1111-4111-8111-111111111111/${"a".repeat(64)}.png`) === `book-images/11111111-1111-4111-8111-111111111111/${"a".repeat(64)}.png` && assetIdFromUrl(`https://x.supabase.co/storage/v1/object/sign/book-private/11111111-1111-4111-8111-111111111111/${"b".repeat(64)}.jpg?token=t`)?.startsWith("book-private/") === true && assetIdFromUrl("https://evil.example/x.png") === null, "an older link (a series' sheet) still gives its storage id");

// ---- the job ledger: never pay twice for the same picture
const meta = { provider: "google", model: "gemini-3-pro-image", width: 4096, height: 4096, requestedQuality: "print", requestedSize: "4K", deliveredSize: "4K", costUsd: 0.24, promptVersion: "pb-x", referenceIds: [], createdAt: "2026-12-18T00:00:00Z" };
const done = { asset: { id: `book-images/u/${"c".repeat(64)}.png`, url: "https://x/y.png", private: false }, meta };
const now = Date.parse("2026-12-18T12:00:00Z");
ok(jobDecision(null, now).action === "run", "a new key is drawn");
ok(jobDecision({ status: "done", result: done, updated_at: "2026-12-18T11:00:00Z" }, now).action === "replay", "a finished key hands back its picture (no new charge)");
ok(jobDecision({ status: "done", result: { asset: { id: "inline", url: "data:" }, meta }, updated_at: "x" }, now).action === "run", "a result that can't be replayed (kept inline) is drawn again rather than handed back broken");
ok(jobDecision({ status: "running", result: null, updated_at: new Date(now - 60_000).toISOString() }, now).action === "busy", "a key still running answers 'busy' — a double click doesn't draw (and charge) twice");
// (Phase 1E.1: a long-dead job may have been drawn — and billed — by the provider: drawn again only with the user's authorization.)
ok(jobDecision({ status: "running", result: null, updated_at: new Date(now - STALE_RUNNING_MS - 1).toISOString() }, now, undefined, { retryAuthorized: true }).action === "run" && jobDecision({ status: "failed", result: null, updated_at: "x" }, now).action === "run", "a failed job can be drawn again; a long-dead one with the user's authorization");
ok(jobDecision({ status: "running", result: null, updated_at: new Date(now - STALE_RUNNING_MS - 1).toISOString() }, now).action === "authorize", "a long-dead job is not drawn again by itself");
ok(parseJobResult(done)?.meta.deliveredSize === "4K" && parseJobResult({ asset: done.asset }) === null, "a stored result is checked before it is trusted");
const k0 = jobKey("6f1c2b3a-0000-4000-8000-000000000000", "page", 3, 0);
ok(k0 === "6f1c2b3a000040008000000000000000:page:p3:0" && validJobKey(k0) && validJobKey(jobKey("s", "final", COVER, 2)) && jobKey("s", "final", COVER, 2).includes(":cover:"), "job keys: session, kind, picture, attempt", k0);
ok(jobKey("s", "page", 3, 1) !== k0 && !validJobKey("x:page:p3") && !validJobKey("x:hack:p3:0") && !validJobKey(`${"x".repeat(70)}:page:p3:0`), "a deliberate redraw is a new key; malformed keys are refused");
ok(attemptName("sheet", "lena") === "sheet:lena", "redraws are counted per picture");

function fakeJobs(row: unknown, opts: { missing?: boolean; duplicate?: boolean } = {}) {
  const calls: string[] = [];
  const result = (data: unknown, error: { message: string; code?: string } | null = null) => Promise.resolve({ data, error });
  const query = (data: unknown, error: { message: string } | null) => {
    const q = { eq: () => q, in: () => q, maybeSingle: () => result(data, error), then: (f: (v: unknown) => unknown) => result(data, error).then(f) };
    return q;
  };
  const db = {
    from: () => ({
      select: () => { calls.push("select"); return query(row, opts.missing ? { message: 'relation "public.ai_image_jobs" does not exist' } : null); },
      insert: () => { calls.push("insert"); return result(null, opts.duplicate ? { message: "duplicate key value violates unique constraint", code: "23505" } : null); },
      update: () => { calls.push("update"); return query(null, null); },
    }),
  };
  return { db: db as unknown as JobsDb, calls };
}
const noTable = fakeJobs(null, { missing: true });
const c1 = await claimJob(noTable.db, k0);
ok(c1.action === "run" && c1.ledger === false && noTable.calls.join() === "select", "before sql/17 runs, pictures are drawn as before (no ledger)");
const racing = fakeJobs(null, { duplicate: true });
ok((await claimJob(racing.db, k0)).action === "busy", "two requests racing for one key: only one draws");
const replay = fakeJobs({ status: "done", result: done, updated_at: "2026-12-18T11:00:00Z" });
const c3 = await claimJob(replay.db, k0);
ok(c3.action === "replay" && replay.calls.join() === "select", "a finished key is answered from the ledger without claiming anything");

// ---- the whole approved plan, or no book
const plan4 = { pages: [{}, {}, {}, {}] } as Parameters<typeof checkBook>[0];
const art = { src: "https://x/a.png", width: 10, height: 10 };
const partial = checkBook(plan4, { [COVER]: art, 0: art, 2: art, 3: art }, {});
ok(!partial.ok && partial.missing.join() === "1", "a story page without a picture is reported, not silently dropped", partial.missing.join());
ok(checkBook(plan4, { 0: art, 1: art, 2: art, 3: art }, {}).missing.join() === String(COVER), "the cover is required too");
const mixed = checkBook(plan4, { [COVER]: art, 0: art, 1: art, 2: art, 3: art }, { [COVER]: art, 0: art });
ok(mixed.ok && mixed.draftsOnly.join() === "1,2,3", "pages kept as drafts beside finished ones are listed");

// ---- sessions survive closing the studio
const cast = [{ id: "lena", name: "Λένα", look: "a girl in a yellow raincoat" }, { id: "cat", name: "Μίμης", look: "a grey cat" }];
const state: SessionState = {
  v: 1,
  step: "drafts",
  setup: { source: "own", idea: "a girl and a cat", taleId: null, storyLang: "el", age: "3-5", pageCount: 12, styleId: "gouache", paletteId: "night", trimId: "8.5x8.5", storyFont: "Comfortaa", titleFont: "Baloo", emphasisColor: "#c2410c", author: "", lang2: "", heroOn: true, heroName: "Λένα", heroLook: "", seriesId: null, narrate: true, styleSnapshot: null, styleOverrides: {}, bible: null, bibleOverrides: null },
  plan: { title: "Η Λένα", ageGroup: "3-5", cast, pages: [{ text: "Μια φορά", scene: "a window", cast: ["lena"], shot: "wide", layout: "full", textPlace: "top", bubble: { who: "lena", text: "Γεια!" } }, { text: "", scene: "a cat", cast: ["cat"], shot: "close", layout: "spot", textPlace: "top" }], blurb: "b", dedication: "d" },
  sheets: { lena: { ...art, asset: { id: "book-private/u/x.png", private: true }, meta: parseImageMeta(meta)! }, cat: { src: "data:image/png;base64,AAAA", width: 1, height: 1 }, ghost: art },
  drafts: { [COVER]: art, 0: art, 1: { src: "data:image/png;base64,BBBB", width: 1, height: 1 } },
  finals: {},
  jobs: { "draft:1": { status: "running" }, "draft:0": { status: "done" }, "final:0": { status: "failed", error: "Google failed" } },
  attempts: { "page:0": 2 },
};
const kept = serializeSession(state);
const text = JSON.stringify(kept);
ok(!text.includes("data:image") && !("photo" in kept.setup), "the stored session holds no inline pictures and never a photo");
ok(kept.jobs["draft:1"].status === "queued" && kept.jobs["final:0"].error === "Google failed", "a job that was running comes back queued (picked up again under its key)");
const back = parseSession(JSON.parse(text))!;
ok(back.plan?.pages.length === 2 && back.plan.pages[0].bubble?.text === "Γεια!" && back.plan.pages[1].text === "…", "the plan comes back whole: bubbles kept, an emptied page keeps its place", JSON.stringify(back.plan?.pages.map((p) => p.text)));
ok(Object.keys(back.sheets).join() === "lena" && back.sheets.lena.asset?.private === true && back.sheets.lena.meta?.deliveredSize === "4K", "sheets come back by reference with their metadata; unknown characters are dropped");
ok(Object.keys(back.drafts).sort().join() === "-1,0" && back.attempts["page:0"] === 2 && back.step === "drafts", "drafts, redraw counts and the step come back");
ok(sessionProgress(back).done === 2 && sessionProgress(back).total === 3, "progress: pictures drawn of those the book needs");
ok(parseSession("nope") === null && parseSession({ plan: { pages: "x" }, jobs: { "evil:key with spaces": { status: "done" } } })?.plan === null, "malformed sessions are cleaned, not trusted");
ok(parseSession({ setup: { emphasisColor: "red;}", idea: 5 }, sheets: { a: { src: "javascript:alert(1)", width: 1, height: 1 } } })?.setup.emphasisColor === "#c2410c", "bad values fall back to defaults");

// ---- characters by id, never by position
const missingSheet = buildPagePrompt({ scene: "both on a hill", shot: "wide", layout: "full", textPlace: "top", cast: [{ id: "lena", name: "Λένα", look: "girl", sheet: false }, { id: "cat", name: "Μίμης", look: "cat", sheet: true }] }, { style: "gouache", palette: "night" });
ok(missingSheet.includes("image 1 — Μίμης") && !missingSheet.includes("image 1 — Λένα") && /description alone.*Λένα: girl/.test(missingSheet), "with a sheet missing, image 1 is named for the character whose sheet it is; the other is drawn from words", missingSheet.split("\n")[0]);
const allSheets = buildPagePrompt({ scene: "s", shot: "wide", layout: "full", textPlace: "top", cast: [{ name: "A", look: "a" }, { name: "B", look: "b" }] }, { style: "gouache", palette: "night" });
ok(allSheets.includes("image 1 — A; image 2 — B") && !allSheets.includes("description alone"), "callers that attach every sheet see the same prompt as before");
const final = buildFinalPrompt({ scene: "s", shot: "wide", layout: "full", textPlace: "top", cast: [{ name: "A", look: "a", sheet: false }, { name: "B", look: "b" }] }, { style: "gouache", palette: "night" });
ok(final.includes("image 2 — B") && !final.includes("— A"), "the final numbers the sheets after the draft, only those attached");

// ---- server-side storage: the user's own folder only
const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const hash = "d".repeat(64);
ok(ownAssetPath(`book-images/${USER}/${hash}.png`, USER)?.path === `${USER}/${hash}.png` && ownAssetPath(`book-images/${OTHER}/${hash}.png`, USER) === null, "a reference by id must be in the user's own folder");
ok(ownAssetPath(`book-images/${USER}/../${OTHER}/${hash}.png`, USER) === null && ownAssetPath(`book-audio/${USER}/${hash}.png`, USER) === null && ownAssetPath(42, USER) === null, "no path tricks, no other buckets");

function fakeStorage(opts: { fail?: boolean; files?: Record<string, Buffer> } = {}) {
  const uploads: { bucket: string; path: string; type: string; bytes: number }[] = [];
  const client: StorageLike = {
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, body: Blob | Buffer, o: { contentType: string }) => {
          if (opts.fail) return { data: null, error: { message: "Bucket not found" } };
          uploads.push({ bucket, path, type: o.contentType, bytes: (body as Buffer).length });
          return { data: {}, error: null };
        },
        download: async (path: string) => {
          const f = opts.files?.[`${bucket}/${path}`];
          return f ? { data: new Blob([new Uint8Array(f)]), error: null } : { data: null, error: { message: "Object not found" } };
        },
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://x.supabase.co/storage/v1/object/public/${bucket}/${path}` } }),
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://x.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=t` }, error: null }),
      }),
    },
  };
  return { client, uploads };
}
const s1 = fakeStorage();
const stored = await storePicture(s1.client, USER, dataUri(png(4096, 4096)));
ok(!!stored?.id.startsWith(`book-images/${USER}/`) && /\.png$/.test(stored.id) && stored.url.includes("/object/public/") && !stored.private, "a picture is stored in the user's folder, named by its content; the answer is a link, not the bytes", stored?.id);
const priv = await storePicture(s1.client, USER, dataUri(png(1536, 1024)), { private: true });
ok(!!priv?.id.startsWith(`book-private/${USER}/`) && priv.url.includes("/object/sign/") && priv.private && s1.uploads[1].bucket === "book-private", "a sheet drawn from a child's photo goes to the private bucket, opened by a signed link");
ok((await storePicture(fakeStorage({ fail: true }).client, USER, dataUri(png(8, 8)))) === null && (await storePicture(s1.client, USER, "data:text/html;base64,PGI+")) === null, "no storage, or not a picture: null (the route decides)");
const privId = `book-private/${USER}/${hash}.png`;
const s2 = fakeStorage({ files: { [privId]: png(1536, 1024) } });
const ref = await loadReference(s2.client, USER, { asset: privId }, { maxBytes: 1_000_000, maxSide: 1024 });
ok(ref?.id === privId && ref.mimeType === "image/png", "a private reference is read back as its owner");
ok((await loadReference(s2.client, OTHER, { asset: privId }, { maxBytes: 1_000_000, maxSide: 1024 })) === null, "someone else's picture can't be used as a reference");
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string) => (String(url).includes(`/public/book-images/${USER}/`) ? new Response(new Uint8Array(jpeg(800, 600))) : new Response("no", { status: 404 }))) as typeof fetch;
const pub = await loadReference(s2.client, USER, { asset: `book-images/${USER}/${hash}.jpg` }, { maxBytes: 1_000_000, maxSide: 1024 });
ok(pub?.mimeType === "image/jpeg" && pub.id === `book-images/${USER}/${hash}.jpg`, "a public reference is read through its public link");
const inline = await loadReference(s2.client, USER, { src: dataUri(png(64, 64)) }, { maxBytes: 1_000_000, maxSide: 1024 });
ok(inline?.id === "inline" && (await loadReference(s2.client, USER, { src: "https://evil.example/x.png" }, { maxBytes: 1, maxSide: 1 })) === null, "a data URL still works for a project without storage; a foreign link doesn't");

// ---- the fallback says what really drew it
ok(JSON.stringify(measureDataUri(dataUri(png(1536, 1024)), "OpenAI")) === '{"width":1536,"height":1024}', "a fallback picture's size is measured from its bytes");
let threw = "";
try { measureDataUri("data:image/png;base64,AAAA", "OpenAI"); } catch (e) { threw = (e as Error).message; }
ok(/can't be read/.test(threw), "an unreadable answer is an error, not a 1024×1024 guess");
for (const k of ["GOOGLE_CLOUD_PROJECT", "GOOGLE_SERVICE_ACCOUNT_KEY_B64", "FAL_KEY"]) delete process.env[k];
process.env.OPENAI_API_KEY = "sk-test";
globalThis.fetch = (async () => new Response(JSON.stringify({ data: [{ b64_json: png(1536, 1024).toString("base64") }] }), { status: 200 })) as unknown as typeof fetch;
const fb = await pictureBookArtWithFallback("draw", [], { googleReady: false, ratio: "3:2", quality: "print" });
ok(fb.provider === "openai" && fb.model.startsWith("gpt-image") && fb.width === 1536 && fb.height === 1024 && fb.requestedSize === undefined && fb.spend === undefined, "a print picture from the OpenAI fallback reports its model, its real 1536×1024 and no invented cost");
globalThis.fetch = realFetch;

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
