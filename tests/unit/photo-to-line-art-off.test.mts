// Privacy containment: photo → coloring page is temporarily off. The server
// refuses every request with 403 before reading the body (no credit, safety
// check, AI call or upload), whatever an older client sends; the AI Studio
// hides the panel; no environment setting turns it back on; text-to-coloring
// keeps working. No network: every fetch is stubbed and counted, and no
// credentials are loaded.
import fs from "node:fs";
for (const k of Object.keys(process.env)) if (/SUPABASE|GOOGLE|OPENAI|FAL_KEY|VERCEL/.test(k)) delete process.env[k];
// Plausible switches someone might try: none of them may matter.
for (const k of ["NEXT_PUBLIC_PAGEWRIGHT_PHOTO_HERO", "NEXT_PUBLIC_PAGEWRIGHT_PHOTO_TO_LINE_ART", "NEXT_PUBLIC_PHOTO_TO_LINE_ART", "PHOTO_TO_LINE_ART"]) process.env[k] = "1";
let fetches = 0;
globalThis.fetch = (async () => {
  fetches++;
  throw new Error("network is off in this test");
}) as typeof fetch;

const { POST } = await import("../../src/app/api/photo-to-line-art/route");
const { PHOTO_TO_LINE_ART_ENABLED } = await import("../../src/lib/features");
let fails = 0; const ok = (c: boolean, m: string, detail = "") => { console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : "")); if (!c) fails++; };

ok(PHOTO_TO_LINE_ART_ENABLED === false, "the switch is off even with every plausible environment flag set");

// A synthetic 1×1 PNG: not a photo of anyone.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const req = (body: string) => new Request("http://test.local/api/photo-to-line-art", { method: "POST", headers: { "content-type": "application/json" }, body });

for (const [label, body] of [
  ["a photo with a note (what older clients send)", JSON.stringify({ photo: PNG, note: "make it simple" })],
  ["a photo alone", JSON.stringify({ photo: PNG })],
  ["a malformed photo", JSON.stringify({ photo: 42 })],
  ["an empty object", "{}"],
  ["a body that isn't JSON", "not json"],
] as const) {
  const before = fetches;
  const res = await POST(req(body));
  const json = await res.json().catch(() => ({}));
  ok(res.status === 403 && json.photoDisabled === true && !("dataUri" in json), `${label}: refused with 403`, `${res.status} ${JSON.stringify(json).slice(0, 120)}`);
  ok(fetches === before, `${label}: no network call (no credit, safety check, AI or storage)`);
}

// The guard is the first statement: nothing (body, credits, safety, provider) runs before it.
const route = fs.readFileSync(new URL("../../src/app/api/photo-to-line-art/route.ts", import.meta.url), "utf8");
const post = route.slice(route.indexOf("export async function POST"));
const guardAt = post.indexOf("if (!PHOTO_TO_LINE_ART_ENABLED)");
ok(guardAt > 0 && ["request.json", "reserveCredits", "checkPhotoSafety", "photoToLineArtWithFallback"].every((k) => post.indexOf(k) > guardAt), "the guard comes before the body, the credit, the safety check and the provider");
ok(/photoToLineArtWithFallback/.test(route) && /checkPhotoSafety/.test(route), "the implementation is kept (switched off, not deleted)");
const features = fs.readFileSync(new URL("../../src/lib/features.ts", import.meta.url), "utf8");
ok(/export const PHOTO_TO_LINE_ART_ENABLED: boolean = false;/.test(features) && !/PHOTO_TO_LINE_ART_ENABLED[^\n]*process\.env/.test(features), "the switch is a constant, not an environment flag");

// The AI Studio shows the panel only behind the switch; the other tools stay.
const panel = fs.readFileSync(new URL("../../src/components/studio/editor/AiStudioPanel.tsx", import.meta.url), "utf8");
ok(/\{PHOTO_TO_LINE_ART_ENABLED && \(\s*<div className="shrink-0">\s*<PhotoToPageSection /.test(panel), "the photo-to-coloring panel renders only behind the switch");
ok((panel.match(/<PhotoToPageSection /g) ?? []).length === 1, "no other place renders it");
ok(/<SketchCleanupSection /.test(panel) && /<ChangePictureSection /.test(panel) && /<SeriesSection /.test(panel) && /<AiGeneratePanel/.test(panel), "sketch cleanup, change picture, series and text generation are still offered");
ok(!/photo-to-line-art/.test(fs.readFileSync(new URL("../../src/lib/lineArt.ts", import.meta.url), "utf8")), "no other client helper calls the route");

// Text → coloring page is untouched: it still gets past validation to sign-in (no user here).
const gen = await import("../../src/app/api/generate-line-art/route");
const before = fetches;
const text = await gen.POST(new Request("http://test.local/api/generate-line-art", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: "a friendly dinosaur in a park" }) })).catch((err: Error) => err);
const textJson = text instanceof Response ? await text.json().catch(() => ({})) : {};
ok(!(text instanceof Response && text.status === 403) && !(textJson as { photoDisabled?: boolean }).photoDisabled, "text → coloring page is not refused by the photo switch");
ok(fetches === before, "and it made no network call here");

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
