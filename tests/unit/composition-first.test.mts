// Composition-first pictures (the Gold Standard pipeline): with the Premium Watercolor style the picture prompt
// names the page's exact text area, where the subject goes and the page it is painted for — and none of the
// generic lines that contradict it (a calm "third", a vignette on white paper, breathing room, faded edges).
// Every other style's prompt is exactly as before. Pure prompt builders; no network, no AI.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:1";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "unit-test-anon-key";
import { buildFinalPrompt, buildPagePrompt, lookClauses, NO_TEXT, TEXT_SPACE, layoutLine, type PageArtRequest } from "../../src/services/pictureBook";
import { composeStylePrompt, presetById, snapshotOf } from "../../src/lib/styleLibrary";

let failed = 0;
let passed = 0;
const ok = (cond: boolean, name: string, detail: unknown = "") => {
  if (cond) passed++;
  else failed++;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${!cond && detail !== "" ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
};

const lina = { id: "lina", name: "Lina", look: "a small cream-white rabbit", sheet: true };
const premium = { style: "premium-watercolor", palette: "moonlit-dusk", age: "3-5" as const };
const magical = { style: "magical-watercolor", palette: "dusk-glow", age: "3-5" as const };
const page = (o: Partial<PageArtRequest>): PageArtRequest => ({ scene: "Lina holds the little moon.", shot: "close", layout: "full", textPlace: "top", cast: [lina], ...o });
const CONFLICTS = [/top third calm/i, /bottom third calm/i, /left third calm/i, /plain white paper/i, /white around it/i, /breathing room/i, /dissolving softly/i, /soft faded edges/i, /edges soft and occasionally lost/i];
const conflicts = (p: string) => CONFLICTS.filter((r) => r.test(p)).map(String);

console.log("── the existing styles are unchanged");
const m = presetById("magical-watercolor")!;
ok(/generous breathing room/.test(composeStylePrompt(snapshotOf(m, {}))), "Magical Watercolor keeps its own composition lines (unchanged)");
const old = buildPagePrompt(page({}), magical);
ok(old.includes(TEXT_SPACE.top) && old.includes(layoutLine("full")) && old.includes("For little children: simple, readable shapes and clear expressions."), "a Magical Watercolor page is prompted exactly as before");

console.log("── Premium Watercolor: painted for its page");
const cover = buildPagePrompt(page({ cover: true, shot: "medium" }), premium);
ok(/Title area: the top 34% of the picture, the full width/.test(cover) && /its own composition, not a page of the story reused/.test(cover) && /bottom 10% simple/.test(cover), "cover: its own composition, a quiet sky band for the title, room for the author");
const closeUp = buildPagePrompt(page({ textPlace: "left" }), premium);
ok(/upper-left corner — from the left edge to 48% across, and from the top to 42% down/.test(closeUp) && /main subject in the right and lower part/.test(closeUp), "close-up: the quiet upper-left corner, the subject right and low");
const stream = buildPagePrompt(page({ shot: "wide", textPlace: "bottom" }), premium);
ok(/Text area: the bottom 36% of the picture, the full width/.test(stream) && /every edge of the picture \(a digital page — nothing is trimmed\)/.test(stream), "stream: full page to the edges, the bottom 36% quiet for the words");
const climax = buildPagePrompt(page({ shot: "wide", textPlace: "bottom", scene: "At night the moon rises into the stars." }), premium);
ok(/above the text area, on a third line/.test(climax), "climax: the action above the quiet foot of the page");
for (const [name, p] of Object.entries({ cover, closeUp, stream, climax }))
  ok(conflicts(p).length === 0 && p.includes(NO_TEXT) && /paint no text/.test(p) && !/speech bubble(?!s\b)/i.test(p.replace(/no speech bubbles/g, "")), `${name}: no contradicting lines, no text in the picture`, conflicts(p));
ok(conflicts(buildPagePrompt(page({ layout: "spot" }), premium)).length === 0 && conflicts(buildPagePrompt(page({ layout: "framed" }), premium)).length === 0, "small and framed pictures: painted to their edges too (no white-paper vignette line)");
ok(lookClauses(premium).includes("For little children: simple, clearly readable character silhouettes and expressive faces, set in a rich, detailed environment."), "ages 3–5: clear silhouettes and expressive faces in a rich world");
ok(conflicts(buildFinalPrompt(page({}), premium)).length === 0, "the finished picture keeps the draft's composition, with the same style lines");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
