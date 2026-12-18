// Nano Banana: cost estimates, model choice, provider order, and falling back
// from Google to Fal/OpenAI (no network: Google fails for lack of config, the
// others answer from a stubbed fetch).
import { daysLeft, estimateGoogleCost, formatUsd, googleAspectRatio, googleModelFor, imageProviderOrder, GOOGLE_IMAGE_MODELS } from "../../src/lib/googleCost";
import { generateLineArtWithFallback, photoToLineArtWithFallback } from "../../src/services/aiGenerator";
import { googleImageConfigured, pngSize } from "../../src/services/googleImage";
let fails = 0; const ok = (c: boolean, m: string, detail = "") => { console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : "")); if (!c) fails++; };
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

// ---- cost: the usage Google actually returned in the first live tests
const flash = estimateGoogleCost("gemini-2.5-flash-image", { promptTokenCount: 38, candidatesTokenCount: 1290, candidatesTokensDetails: [{ modality: "IMAGE", tokenCount: 1290 }] });
ok(near(flash.costUsd, 0.03871), "a Flash picture costs about $0.039", String(flash.costUsd));
ok(flash.inputTokens === 38 && flash.outputTokens === 1290, "tokens are kept for the counter");
const pro = estimateGoogleCost("gemini-3-pro-image", { promptTokenCount: 38, candidatesTokenCount: 1120, thoughtsTokenCount: 282, candidatesTokensDetails: [{ modality: "IMAGE", tokenCount: 1120 }] });
ok(near(pro.costUsd, 0.13786), "a 2K Pro picture costs about $0.138 (thinking billed as text)", String(pro.costUsd));
ok(pro.outputTokens === 1402, "thinking tokens count as output");
const noDetails = estimateGoogleCost("gemini-2.5-flash-image", { candidatesTokenCount: 1000 });
ok(near(noDetails.costUsd, 0.03), "without a breakdown, output is costed as picture tokens", String(noDetails.costUsd));
ok(estimateGoogleCost("some-future-image-model", { candidatesTokenCount: 1000 }).costUsd === estimateGoogleCost(GOOGLE_IMAGE_MODELS.print, { candidatesTokenCount: 1000 }).costUsd, "an unknown model is costed at the dearest picture rate (errs high)");
const carbon = estimateGoogleCost("gemini-4-carbon", { promptTokenCount: 2000, candidatesTokenCount: 1500, thoughtsTokenCount: 1500, candidatesTokensDetails: [{ modality: "TEXT", tokenCount: 1500 }] }, "text");
ok(near(carbon.costUsd, 0.068) && carbon.kind === "text", "a Carbon book plan (2k in, 1.5k out + 1.5k thinking) costs about $0.07", String(carbon.costUsd));
ok(near(estimateGoogleCost("gemini-3.5-flash", { promptTokenCount: 1000, candidatesTokenCount: 200 }, "text").costUsd, 0.0033), "text with no breakdown is costed as text, not pictures");
ok(estimateGoogleCost("gemini-2.5-flash-image", undefined).costUsd === 0, "no usage reported: zero, not NaN");

// ---- model and shape
ok(googleModelFor("draft", false) === GOOGLE_IMAGE_MODELS.draft && googleModelFor("print", false) === GOOGLE_IMAGE_MODELS.print, "draft → Flash, print → Pro");
ok(googleModelFor("draft", true) === GOOGLE_IMAGE_MODELS.print, "a character reference uses Pro");
ok(googleModelFor("draft", false, { GOOGLE_IMAGE_MODEL: "x-flash" }) === "x-flash" && googleModelFor("print", false, { GOOGLE_IMAGE_MODEL_PRINT: "x-pro" }) === "x-pro", "models can be swapped from .env.local");
ok(googleAspectRatio("portrait") === "3:4" && googleAspectRatio(undefined) === "3:4" && googleAspectRatio("square") === "1:1" && googleAspectRatio("landscape") === "4:3", "page shapes map to Google's ratios");

// ---- provider order
const all = { google: true, fal: true, openai: true };
ok(imageProviderOrder(all).join() === "google,fal,openai", "Google first, then Fal, then OpenAI");
ok(imageProviderOrder(all, { preferred: "openai" }).join() === "google,openai,fal", "the requested fallback comes second");
ok(imageProviderOrder({ google: false, fal: true, openai: true }).join() === "fal,openai", "out of credit: Google is skipped");
ok(imageProviderOrder(all, { photo: true }).join() === "google,openai", "photos never go to Fal (it can't redraw a picture)");
ok(imageProviderOrder({ google: false, fal: false, openai: false }).length === 0, "nothing set up: nothing to try");

// ---- days / money formatting
ok(daysLeft("2027-03-16", new Date("2026-12-16T12:00:00")) === 90, "90 days from 16 Dec to 16 Mar", String(daysLeft("2027-03-16", new Date("2026-12-16T12:00:00"))));
ok(daysLeft("2027-03-16", new Date("2027-03-16T10:00:00")) === 0 && (daysLeft("2027-03-16", new Date("2027-03-17T10:00:00")) ?? 0) < 0, "the last day still counts; the day after is past");
ok(daysLeft(null) === null && daysLeft("nonsense") === null, "no or bad date: null");
ok(formatUsd(299.827) === "$299.83" && formatUsd(0.0387) === "$0.039" && formatUsd(0) === "$0.00" && formatUsd("12.5") === "$12.50", "money reads as $ with cents (3 decimals under 10¢)");

// ---- PNG size
const png = Buffer.alloc(24); png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(1792, 16); png.writeUInt32BE(2400, 20);
ok(JSON.stringify(pngSize(png)) === '{"width":1792,"height":2400}' && pngSize(Buffer.from("not a png at all, really")) === null, "reads a PNG's size from its header");

// ---- fallback (Google unconfigured → fails without network; Fal/OpenAI stubbed)
for (const k of ["GOOGLE_CLOUD_PROJECT", "GOOGLE_SERVICE_ACCOUNT_KEY_B64", "FAL_KEY", "OPENAI_API_KEY"]) delete process.env[k];
ok(!googleImageConfigured(), "without the GOOGLE_* variables Google isn't configured");
const calls: string[] = [];
const tinyPng = "iVBORw0KGgo=";
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  calls.push(url);
  if (url.includes("fal.run")) return new Response(JSON.stringify({ images: [{ url: "https://cdn.example/x.png", width: 768, height: 1024 }] }), { status: 200 });
  if (url.includes("cdn.example")) return new Response(Buffer.from(tinyPng, "base64"), { status: 200, headers: { "content-type": "image/png" } });
  if (url.includes("api.openai.com")) return new Response(JSON.stringify({ data: [{ b64_json: tinyPng }] }), { status: 200 });
  return new Response("?", { status: 404 });
}) as typeof fetch;

const request = { subject: "a bear", aspectRatio: "portrait" as const };
const none = await generateLineArtWithFallback(request, { googleReady: false }).then(() => "", (e: Error) => e.message);
ok(/No image provider is set up/.test(none), "no provider at all: a clear message", none);

process.env.FAL_KEY = "test";
const viaFal = await generateLineArtWithFallback(request, { googleReady: true });
ok(viaFal.provider === "fal" && viaFal.spend === undefined && calls.some((u) => u.includes("fal.run")), "Google failing falls through to Fal, with no Google cost recorded");

process.env.OPENAI_API_KEY = "test";
const viaOpenAi = await generateLineArtWithFallback(request, { googleReady: false, preferred: "openai" });
ok(viaOpenAi.provider === "openai", "the requested fallback is used when Google is off");

const photo = await photoToLineArtWithFallback({ data: Buffer.from("x"), mimeType: "image/png" }, undefined, { googleReady: true });
ok(photo.dataUri.startsWith("data:image/png;base64,") && photo.spend === undefined && calls.some((u) => u.includes("/images/edits")), "photo: Google failing falls through to OpenAI's edit");

process.env.FAL_KEY = ""; process.env.OPENAI_API_KEY = "";
const both = await generateLineArtWithFallback(request, { googleReady: true }).then(() => "", (e: Error) => e.message);
ok(/GOOGLE_CLOUD_PROJECT/.test(both) && /No image provider/.test(none), "every provider failing: the error says why", both);

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
