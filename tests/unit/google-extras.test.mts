// Page library ideas, AI cover art, photo safety verdicts, read-aloud voices.
// No network: Google fails for lack of config, OpenAI answers from a stub.
import { buildLibraryIdeasPrompt, LIBRARY_IDEAS_MAX, parseLibraryIdeas } from "../../src/services/pageLibrary";
import { buildCoverPrompt, generateCoverArtWithFallback } from "../../src/services/aiGenerator";
import { applyCoverLayout, coverArtRatio } from "../../src/utils/coverTemplates";
import { coverLayout } from "../../src/utils/coverGeometry";
import { parsePhotoCheck, PHOTO_CHECK_PROMPT } from "../../src/services/photoSafety";
import { ttsVoice, TTS_LOCALES } from "../../src/services/googleTts";
import type { BookPage, StampData } from "../../src/types/editor";
let fails = 0; const ok = (c: boolean, m: string, detail = "") => { console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : "")); if (!c) fails++; };

// ---- page library ideas
const prompt = buildLibraryIdeasPrompt("Farm", 500, ["a cow"]);
ok(prompt.includes(`List ${LIBRARY_IDEAS_MAX} different`) && prompt.includes('"Farm"') && prompt.includes("a cow"), "the ideas prompt caps the count, names the category and lists what to avoid");
ok(!buildLibraryIdeasPrompt("Farm", 5).includes("Do not repeat"), "no avoid clause when nothing exists yet");
const parsed = parseLibraryIdeas({ subjects: [" a pig  in mud ", "A pig in mud", 7, "", "a horse", "a duck"] }, 2);
ok(JSON.stringify(parsed) === '["a pig in mud","a horse"]', "ideas are trimmed, de-duplicated, non-strings dropped, capped at the count", JSON.stringify(parsed));
ok(parseLibraryIdeas(["a bare", "list"], 5).length === 2, "a bare array is accepted too");
let threw = false; try { parseLibraryIdeas({ subjects: [] }, 3); } catch { threw = true; }
ok(threw, "no subjects at all: an error to show");

// ---- AI cover
const cover = buildCoverPrompt({ title: 'Ο "Μικρός" Δεινόσαυρος', subtitle: "Βιβλίο ζωγραφικής", author: "Γιάννης", description: "a baby dinosaur in a jungle" });
ok(cover.includes("Ο 'Μικρός' Δεινόσαυρος") && cover.includes("Βιβλίο ζωγραφικής") && cover.includes("Γιάννης") && cover.includes("baby dinosaur"), "the cover prompt spells out title, subtitle, author (quotes made safe) and the scene");
ok(!buildCoverPrompt({ title: "X" }).includes("subtitle text") && buildCoverPrompt({ title: "X" }).includes("friendly characters"), "no subtitle/author lines when empty; a default scene");
const layout85 = coverLayout("8.5x11", 40, "white");
ok(coverArtRatio(layout85) === "3:4", "8.5 × 11 in front panel → 3:4", coverArtRatio(layout85));
ok(coverArtRatio(coverLayout("6x9", 40, "white")) === "2:3", "6 × 9 in → 2:3", coverArtRatio(coverLayout("6x9", 40, "white")));
const page = { id: "c", objects: [{ kind: "text", id: "mine", role: undefined }] } as unknown as BookPage;
const withArt = applyCoverLayout(page, layout85, "ai", { title: "T", blurb: "40 pages", picture: { src: "data:image/png;base64,x", width: 1792, height: 2400 } });
const art = withArt.objects.find((o) => o.kind === "stamp") as StampData;
ok(Boolean(art) && art.x >= layout85.front.left - 0.01 && art.x + art.width <= layout85.space.width + 0.01 && art.height <= layout85.space.height + 0.01, "the AI art sits on the front panel (out to the bleed), never over the spine");
ok(!withArt.objects.some((o) => o.kind === "text" && o.x >= layout85.front.left && o.role === "coverLayout"), "no title printed over the art (it's lettered in)");
ok(withArt.objects.some((o) => o.id === "mine") && withArt.objects.some((o) => o.kind === "text" && o.x < layout85.spineRect.left), "hand-made objects stay; the back cover still gets its title and blurb");

for (const k of ["GOOGLE_CLOUD_PROJECT", "GOOGLE_SERVICE_ACCOUNT_KEY_B64", "FAL_KEY", "OPENAI_API_KEY"]) delete process.env[k];
process.env.FAL_KEY = "fal-real";
const noOpenAi = await generateCoverArtWithFallback({ title: "X" }, { googleReady: false }).then(() => "", (e: Error) => e.message);
ok(/No image provider/.test(noOpenAi), "cover art never goes to Fal (it can't letter a title)", noOpenAi);
process.env.OPENAI_API_KEY = "sk-test";
globalThis.fetch = (async () => new Response(JSON.stringify({ data: [{ b64_json: "iVBORw0KGgo=" }] }), { status: 200 })) as typeof fetch;
const viaOpenAi = await generateCoverArtWithFallback({ title: "X" }, { googleReady: true });
ok(viaOpenAi.provider === "openai" && viaOpenAi.dataUri.startsWith("data:image/png;base64,") && viaOpenAi.spend === undefined, "Google failing → OpenAI paints the cover");

// ---- photo safety
ok(parsePhotoCheck({ safe: false, reason: "gore" }).safe === false, "an explicit unsafe verdict blocks");
ok(parsePhotoCheck({ safe: true }).safe && parsePhotoCheck(null).safe && parsePhotoCheck({ safe: "no" }).safe, "anything but an explicit false passes (a garbled answer mustn't block ordinary photos)");
ok(/swimwear/.test(PHOTO_CHECK_PROMPT) && /pets/.test(PHOTO_CHECK_PROMPT), "the check spells out what ordinary photos look like");

// ---- read-aloud voices
ok(ttsVoice("el", {}).languageCode === "el-GR" && ttsVoice("el", {}).name === undefined, "Greek → el-GR with Google's default voice");
ok(ttsVoice("el", { GOOGLE_TTS_VOICE_EL: "el-GR-Wavenet-B" }).name === "el-GR-Wavenet-B", "a voice can be picked per language in .env.local");
ok(ttsVoice("xx", {}).languageCode === TTS_LOCALES.en, "an unknown language falls back to English");

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
