// The live benchmark's Bible and cast words, shared by the runner
// (live-benchmark.mts) and the prompt inspection. No I/O.
import { cleanBibleContent, type BibleContent } from "../../src/lib/visualBible";
import { foxBible } from "../unit/fixtures/fox-bible";

/**
 * The Phase 1C/1D fox Bible, as used live, with two deliberate changes (stated in the report):
 * 1. The synthetic reference ids are removed. They point at no real picture; the model sheets drawn here carry identity.
 * 2. The identity fields that define a rendering style (medium, palette, lighting, texture, line weight, detail) are left
 *    empty, so both arms share one artistic identity: the approved Magical Watercolor preset.
 * Everything else (characters, places, objects, colour rules, continuity) is unchanged.
 */
export function liveBible(): BibleContent {
  const raw = foxBible() as unknown as Record<string, unknown> & { identity: Record<string, unknown>; characters: object[]; locations: object[]; props: object[] };
  const strip = (list: object[]) => list.map((e) => ({ ...e, references: [] }));
  return cleanBibleContent({
    ...raw,
    name: "Pip's Woodland (live benchmark)",
    identity: { ...raw.identity, medium: "", palette: "", lighting: "", texture: "", lineWeight: "", detailLevel: "" },
    characters: strip(raw.characters),
    locations: strip(raw.locations),
    props: strip(raw.props),
  });
}
/** The legacy arm's cast words, written from the same canon, as complete as a careful planner would write them (not weakened). */
export const LOOKS: Record<string, { name: string; look: string }> = {
  pip: { name: "Pip", look: "a small young red fox with a big head, short legs and a bushy tail as long as its body; white muzzle, round black eyes and a notch in the left ear; orange-red fur with a white tail tip; always wears a teal knitted scarf with three cream stripes" },
  moss: { name: "Moss", look: "an older, round hedgehog, round as a ball with tiny feet; pointed nose and round spectacles; brown spines with lighter tips; wears a yellow raincoat and carries a tiny satchel; always bigger than Pip" },
  wren: { name: "Wren", look: "a small brown bird" },
};

/**
 * Bible v3 (Phase 1D.2): a narrowly scoped canonical refinement of Pip ONLY, approved by the owner after the 1D.1 review.
 * v2 (liveBible above) is kept unchanged. Changed, and nothing else:
 * - face: "one ear with a notch" → a small V-shaped notch at the tip of the anatomical left ear;
 * - clothing: the scarf is a solid teal neck wrap with exactly three cream bands on its hanging end, no other stripes;
 * - fixed: the same two details, worded the same way;
 * - the owned rule pip-scarf: the same scarf wording (still owned by [pip] alone).
 * Moss, Wren, places, objects, identity and the other rules are untouched.
 */
export const PIP_V3 = {
  face: "white muzzle, round black eyes, a small V-shaped notch at the tip of the left ear (the character's own left)",
  clothing: "a teal knitted scarf: a solid teal neck wrap with no stripes, and a hanging end with exactly three cream bands",
  fixed: ["the small V-shaped notch at the tip of the left ear (the character's own left ear only)", "the teal scarf: solid teal neck wrap, exactly three cream bands on the hanging end, no other stripes"],
  scarfRule: "Pip's scarf is teal: the neck wrap is solid teal with no stripes, and the hanging end has exactly three cream bands",
} as const;

export function liveBibleV3(): BibleContent {
  const v2 = liveBible();
  return cleanBibleContent({
    ...v2,
    characters: v2.characters.map((c) => (c.id === "pip" ? { ...c, face: PIP_V3.face, clothing: PIP_V3.clothing, fixed: [...PIP_V3.fixed] } : c)),
    continuity: { ...v2.continuity, owned: (v2.continuity.owned ?? []).map((r) => (r.id === "pip-scarf" ? { ...r, text: PIP_V3.scarfRule } : r)) },
  });
}

/**
 * The one targeted Pro edit of Pip's R1b sheet (Phase 1D.2). The route adds "Change it like this: …." around it and keeps
 * everything else; it must stay under the route's 500 characters and end without a full stop.
 * Orientation: in R1b the side view faces the viewer's left, so it shows Pip's own left side (the near ear is the left ear);
 * in the front view Pip's left ear is on the viewer's right; in the back view it is on the viewer's left.
 */
export const PIP_EDIT_INSTRUCTION =
  "correct only two details of the fox Pip, in all three views. 1) Cut a small, clearly visible V-shaped notch into the tip of Pip's own LEFT ear: in the front view it is the ear on the viewer's right, in the side view the near ear, in the back view the ear on the viewer's left; the other ear stays whole. 2) Make the scarf's neck wrap solid teal with no stripes; its hanging end keeps exactly three cream bands";

/**
 * Bible v4 (final benchmark identity, approved by the owner after reviewing R1c): an explicit ARTISTIC DESIGN REVISION of
 * Pip's scarf only. It is not a claim that R1c met v3's three-band specification (it did not: it shows two bands).
 * v3 (liveBibleV3) is kept unchanged. Changed from v3, and nothing else:
 * - clothing: the hanging end has exactly TWO cream bands and no fringe (neck wrap still solid teal);
 * - fixed: the scarf detail, worded the same way (the left-ear notch is unchanged);
 * - the owned rule pip-scarf: the same scarf wording (still owned by [pip] alone).
 */
export const PIP_V4 = {
  clothing: "a teal knitted scarf: a solid teal neck wrap with no stripes, and a hanging end with exactly two cream bands and no fringe",
  fixed: [PIP_V3.fixed[0], "the teal scarf: solid teal neck wrap, exactly two cream bands on the hanging end, no fringe, no other stripes"],
  scarfRule: "Pip's scarf is teal: the neck wrap is solid teal with no stripes, and the hanging end has exactly two cream bands and no fringe",
} as const;

export function liveBibleV4(): BibleContent {
  const v3 = liveBibleV3();
  return cleanBibleContent({
    ...v3,
    characters: v3.characters.map((c) => (c.id === "pip" ? { ...c, clothing: PIP_V4.clothing, fixed: [...PIP_V4.fixed] } : c)),
    continuity: { ...v3.continuity, owned: (v3.continuity.owned ?? []).map((r) => (r.id === "pip-scarf" ? { ...r, text: PIP_V4.scarfRule } : r)) },
  });
}

/**
 * The legacy arm's cast words for the final benchmark, written from the v4 canon so both arms describe the same approved
 * design (LOOKS above is kept as it was used for the original sheets). Moss and Wren are unchanged.
 */
export const LOOKS_V4: Record<string, { name: string; look: string }> = {
  ...LOOKS,
  pip: { name: "Pip", look: "a small young red fox with a big head, short legs and a bushy tail as long as its body; white muzzle and chest, round black eyes and a small V-shaped notch at the tip of its own left ear; orange-red fur with a white tail tip; always wears a teal knitted scarf: solid teal around the neck, its hanging end with exactly two cream bands and no fringe" },
};
