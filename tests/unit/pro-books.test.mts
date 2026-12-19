// Professional books: one style across a book, print sizes, the AI page
// check, changing a picture in words, AI store photos.
// No network: Google fails for lack of config, OpenAI answers from a stub.
import { AGE_STYLE, buildEditPrompt, buildGooglePrompt, buildLineArtPrompt, buildReferencePrompt, buildStorePhotoPrompt, editPictureWithFallback, generateLineArtWithFallback, storePhotoWithFallback } from "../../src/services/aiGenerator";
import { nearestGoogleRatio, printImageSize } from "../../src/lib/googleCost";
import { avoidFor, betterAttempt, fixFor, PAGE_PROBLEMS, parsePageProblems } from "../../src/lib/pageProblems";
import { buildPageCheckPrompt, PAGE_CHECK_SCHEMA } from "../../src/services/pageCheck";
import { ageValue, imageFromDataUrl } from "../../src/lib/imageInput";
let fails = 0; const ok = (c: boolean, m: string, detail = "") => { console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : "")); if (!c) fails++; };

// ---- prompts: age, avoid, style reference
const plain = buildLineArtPrompt({ subject: "a cow" });
const young = buildLineArtPrompt({ subject: "a cow", age: "3-5", avoid: ["no gray shading", "nothing cut off"] });
ok(!plain.includes("ages") && young.includes(AGE_STYLE["3-5"]), "the age group sets line weight and detail (nothing said without one)");
ok(young.includes("an earlier attempt went wrong") && young.includes("no gray shading; nothing cut off"), "a redraw is told what went wrong last time");
ok(!buildLineArtPrompt({ subject: "a cow", style: "color", age: "3-5" }).includes(AGE_STYLE["3-5"]), "color pictures get no line-weight rule");
const styled = buildGooglePrompt({ subject: "a pig" }, { character: false, style: true });
ok(styled.includes(buildLineArtPrompt({ subject: "a pig" })) && /ONLY a style sample/.test(styled) && /different background/.test(styled) && /do not reuse the sample's background/.test(styled), "with a style page: draw in its style, never its scene (said before and after)");
ok(buildGooglePrompt({ subject: "a pig" }, { character: false, style: false }) === buildLineArtPrompt({ subject: "a pig" }), "no references: the plain prompt");
const both = buildGooglePrompt({ subject: "a pig", character: "a bear" }, { character: true, style: true });
ok(both.startsWith(buildReferencePrompt({ subject: "a pig", character: "a bear" })) && /last attached image is ONLY a style sample/.test(both), "character first, style page last");
ok(/same line thickness and level of detail/.test(buildReferencePrompt({ subject: "x" })), "a character picture also carries its drawing style");

// ---- print sizes and shapes
ok(printImageSize("lineart") === "2K" && printImageSize("color") === "4K" && printImageSize("cover") === "4K" && printImageSize("photo") === "2K", "4K only for what prints as pixels (color pages, covers)");
ok(nearestGoogleRatio(900, 1200) === "3:4" && nearestGoogleRatio(1000, 1000) === "1:1" && nearestGoogleRatio(1600, 900) === "16:9" && nearestGoogleRatio(612, 792) === "3:4", "an edited picture keeps its own shape");
ok(nearestGoogleRatio(0, 5) === "1:1", "a picture with no size: square");

// ---- the AI page check
const problems = parsePageProblems({ problems: [{ code: "shading", note: "gray belly" }, { code: "shading", note: "again" }, { code: "nonsense", note: "x" }, { code: "broken", note: "five legs" }, "junk"] }, "lineart");
ok(problems.length === 2 && problems[0].code === "shading" && problems[0].note === "gray belly" && problems[1].code === "broken", "known problems kept once each; unknown and junk dropped", JSON.stringify(problems));
ok(parsePageProblems({ problems: [{ code: "color", note: "" }, { code: "shading", note: "" }, { code: "text", note: "" }] }, "color").map((p) => p.code).join() === "text", "a color picture isn't faulted for color or shading");
ok(parsePageProblems(null, "lineart").length === 0 && parsePageProblems("garbled", "lineart").length === 0, "a garbled answer means no problems (the check never blocks a page)");
const avoid = avoidFor(problems);
ok(avoid[0].includes(PAGE_PROBLEMS.shading.avoid) && avoid[0].includes("gray belly"), "the redraw hears both the rule and what the checker saw");
ok(fixFor(problems) === PAGE_PROBLEMS.shading.fix, "only fixable problems go into the edit (drawing mistakes need a new drawing)", String(fixFor(problems)));
ok(fixFor([{ code: "subject", note: "" }]) === null, "nothing fixable: no edit offered");
const a = { id: 1, problems }, b = { id: 2, problems: problems.slice(0, 1) }, c = { id: 3, problems };
ok(betterAttempt(a, b).id === 2 && betterAttempt(a, c).id === 1, "the attempt with fewer problems wins; a tie keeps the first");
const checkPrompt = buildPageCheckPrompt({ style: "color", subject: "a whale", age: "3-5" });
ok(checkPrompt.includes("a whale") && checkPrompt.includes("ages 3 to 5") && !checkPrompt.includes('"shading"') && checkPrompt.includes('"text"'), "the color check asks about what applies to color pictures only");
ok(buildPageCheckPrompt({ style: "lineart" }).includes('"open_lines"'), "the line-art check includes gaps in outlines");
ok(JSON.stringify(PAGE_CHECK_SCHEMA).includes('"cut_off"'), "the reply schema lists every kind of problem");

// ---- inputs
ok(imageFromDataUrl("data:image/png;base64,iVBORw0KGgo=")?.mimeType === "image/png" && imageFromDataUrl("data:image/svg+xml;base64,PHN2Zz4=") === null && imageFromDataUrl(42) === null, "only PNG/JPEG/WebP data URLs are taken");
ok(imageFromDataUrl(`data:image/png;base64,${"A".repeat(400)}`, 100) === null, "too big: refused");
ok(ageValue("6-8") === "6-8" && ageValue("adult") === undefined, "age groups are checked");

// ---- change in words, store photos
ok(/Change it like this: put a hat on the cat\./.test(buildEditPrompt("put a hat on the cat", "lineart")) && /Keep everything else exactly/.test(buildEditPrompt("x", "lineart")) && /no color/.test(buildEditPrompt("x", "lineart")), "the edit keeps the rest and stays a coloring page");
ok(!/no color/.test(buildEditPrompt("x", "color")), "a color picture stays in color");
ok(/do not redraw, translate or re-letter/.test(buildStorePhotoPrompt("table", false)) && /second image/.test(buildStorePhotoPrompt("coloring", true)) && !/second image/.test(buildStorePhotoPrompt("coloring", false)), "store photos keep the real cover; the coloring scene uses the real page when there is one");

for (const k of ["GOOGLE_CLOUD_PROJECT", "GOOGLE_SERVICE_ACCOUNT_KEY_B64", "FAL_KEY", "OPENAI_API_KEY"]) delete process.env[k];
const png = { data: Buffer.from("iVBORw0KGgo=", "base64"), mimeType: "image/png" };
process.env.FAL_KEY = "fal-real";
const noEdit = await editPictureWithFallback(png, "x", { googleReady: false, style: "lineart", ratio: "3:4" }).then(() => "", (e: Error) => e.message);
ok(/No image provider/.test(noEdit), "an edit never goes to Fal (it can't change a given picture)", noEdit);
process.env.OPENAI_API_KEY = "sk-test";
const sent: FormData[] = [];
globalThis.fetch = (async (_url: string, init?: RequestInit) => {
  if (init?.body instanceof FormData) sent.push(init.body);
  // A real PNG header (1024×1536): what the provider returns is measured, never assumed from the size asked for.
  const header = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "ascii");
  header.writeUInt32BE(1024, 16);
  header.writeUInt32BE(1536, 20);
  return new Response(JSON.stringify({ data: [{ b64_json: header.toString("base64") }] }), { status: 200 });
}) as typeof fetch;
const edited = await editPictureWithFallback(png, "add a hat", { googleReady: true, style: "lineart", ratio: "3:4" });
ok(edited.provider === "openai" && edited.height > edited.width && String(sent[0]?.get("prompt")).includes("add a hat"), "Google failing → OpenAI makes the change, portrait for a portrait picture");
const photo = await storePhotoWithFallback("coloring", png, png, { googleReady: true });
ok(photo.provider === "openai" && sent[1]?.getAll("image[]").length === 2 && photo.spend.length === 0, "the store photo falls back to OpenAI with cover and page");
const series = await generateLineArtWithFallback({ subject: "a pig" }, { googleReady: false, preferred: "openai", styleRef: png });
ok(series.provider === "openai" && series.promptUsed === buildLineArtPrompt({ subject: "a pig" }), "without Google the style page is simply not used (the page still comes)");

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
