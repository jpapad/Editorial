// Privacy containment: a picture-book character can't be drawn from a photo
// of a child. The server refuses any request that carries a photo — before a
// credit, the safety check, an AI call or an upload — so older clients can't
// get around it; the dialog no longer offers a photo. No network: every
// fetch is stubbed and counted, and no credentials are loaded.
import fs from "node:fs";
for (const k of Object.keys(process.env)) if (/SUPABASE|GOOGLE|OPENAI|FAL_KEY|VERCEL/.test(k)) delete process.env[k];
// Even with the Pagewright photo-hero flag switched on, the containment guard must win.
process.env.NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO = "1";
let fetches = 0;
globalThis.fetch = (async () => {
  fetches++;
  throw new Error("network is off in this test");
}) as typeof fetch;

const { POST } = await import("../../src/app/api/picture-book-art/route");
let fails = 0; const ok = (c: boolean, m: string, detail = "") => { console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : "")); if (!c) fails++; };

// A synthetic 1×1 PNG: not a photo of anyone.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const call = (body: unknown) => POST(new Request("http://test.local/api/picture-book-art", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

for (const [label, body] of [
  ["a sheet from a photo (what older clients send)", { kind: "sheet", member: { name: "Hero", look: "" }, photo: PNG }],
  ["a sheet with words and a photo", { kind: "sheet", member: { name: "Hero", look: "curly hair" }, photo: PNG }],
  ["a page that carries a photo", { kind: "page", page: { scene: "a park" }, sheets: [], photo: PNG }],
  ["a malformed photo value", { kind: "sheet", member: { name: "Hero", look: "x" }, photo: 42 }],
  ["a null photo value", { kind: "sheet", member: { name: "Hero", look: "x" }, photo: null }],
  ["a request with no valid kind but a photo", { photo: PNG }],
] as const) {
  const before = fetches;
  const res = await call(body);
  const json = await res.json().catch(() => ({}));
  ok(res.status === 403 && json.photoDisabled === true && !("src" in json), `${label}: refused with 403`, `${res.status} ${JSON.stringify(json).slice(0, 120)}`);
  ok(fetches === before, `${label}: no network call (no credit, safety check, AI or storage)`);
}

// Words-only requests still get past the guard (they then need a signed-in user, which this test has none of).
const words = await call({ kind: "sheet", member: { name: "Hero", look: "curly brown hair, yellow raincoat" } }).catch((err: Error) => err);
const wordsJson = words instanceof Response ? await words.json().catch(() => ({})) : {};
ok(!(words instanceof Response && words.status === 403) && !(wordsJson as { photoDisabled?: boolean }).photoDisabled, "a words-only sheet is not refused by the photo guard");
const noKind = await call({ kind: "nope" });
ok(noKind.status === 400, "other validation is unchanged (bad kind → 400)");

const { FEATURES } = await import("../../src/lib/features");
ok(FEATURES.photoHero === true, "(the flag really was on for the checks above)");

// The dialog has no photo picker, and the client helper can't send a photo.
const dialog = fs.readFileSync(new URL("../../src/components/studio/screens/PictureBookDialog.tsx", import.meta.url), "utf8");
ok(!/type="file"/.test(dialog) && !/use a photo/i.test(dialog) && !/heroPhoto|pickPhoto/.test(dialog), "the picture-book dialog offers no photo");
ok(/A personalised book: a child is the hero/.test(dialog) && /How they look/.test(dialog), "a hero described in words is still offered");
const helper = fs.readFileSync(new URL("../../src/lib/pictureBookArt.ts", import.meta.url), "utf8");
ok(!/photo/.test(/export function drawSheet[^\n]*\n[^\n]*/.exec(helper)?.[0] ?? "photo"), "drawSheet no longer takes or sends a photo");

// Photo → coloring page is a separate feature with its own containment (tests/unit/photo-to-line-art-off.test.mts);
// its implementation is kept for a reviewed restore.
const lineArt = fs.readFileSync(new URL("../../src/app/api/photo-to-line-art/route.ts", import.meta.url), "utf8");
ok(/checkPhotoSafety/.test(lineArt) && /photoToLineArtWithFallback/.test(lineArt), "photo-to-line-art keeps its implementation (switched off separately)");

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
