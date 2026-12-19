// A synthetic, original Visual Bible for tests and the phase 1C benchmark:
// Pip, a small fox with a recognisable scarf; Moss, a hedgehog friend;
// Bramble Cottage in the woods; the Glow Lantern; a meadow and a creek.
// Reference ids are made-up content-addressed storage ids — no pictures exist.
import { createHash } from "node:crypto";

export const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const OTHER_USER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const asset = (name: string, user = USER, bucket = "book-images") => `${bucket}/${user}/${createHash("sha256").update(name).digest("hex")}.png`;

export const REFS = {
  pipSheet: asset("pip-sheet"),
  pipScarf: asset("pip-scarf-closeup"),
  pipUnapproved: asset("pip-rejected-try"),
  mossRef: asset("moss-ref"),
  cottage: asset("cottage-front"),
  cottageNight: asset("cottage-night"),
  lantern: asset("lantern"),
  meadow: asset("meadow"),
};

export function foxBible(): Record<string, unknown> {
  return {
    name: "Pip's Woodland",
    identity: {
      style: null,
      medium: "soft gouache with gentle pencil edges",
      palette: "warm autumn oranges, moss greens, cream",
      // Phase 1D.1: Pip's scarf rule has an owner (continuity.owned), so it no longer goes into Moss's or Wren's pictures.
      colorRules: ["night scenes stay blue-violet, never black"],
      lighting: "soft, warm, low sun",
      texture: "visible paper grain",
      composition: ["clear silhouettes", "one focal point"],
      atmosphere: "cosy and safe",
      lineWeight: "thin warm-brown outlines",
      detailLevel: "moderate — readable at arm's length",
      must: ["friendly expressions"],
      avoid: ["sharp teeth", "scary shadows"],
      negativeSpace: "leave calm sky or ground for the words",
      typography: "keep the top quarter calm for the title",
    },
    characters: [
      {
        id: "pip",
        name: "Pip",
        role: "hero",
        kind: "small red fox",
        age: "young",
        proportions: "big head, short legs, bushy tail as long as the body",
        face: "white muzzle, round black eyes, one ear with a notch",
        surface: "orange-red fur, white tail tip",
        clothing: "a teal knitted scarf with three cream stripes",
        accessories: "",
        colors: ["orange-red", "teal", "cream"],
        personality: "curious, brave, a little clumsy",
        expressions: "wide-eyed wonder, big grin",
        fixed: ["the notched left ear", "the striped teal scarf"],
        mayVary: ["scarf blowing in the wind"],
        references: [
          { asset: REFS.pipScarf, label: "scarf close-up", approved: true },
          { asset: REFS.pipUnapproved, label: "rejected try", approved: false },
        ],
      },
      {
        id: "moss",
        name: "Moss",
        role: "friend",
        kind: "round hedgehog",
        age: "older",
        proportions: "round as a ball, tiny feet",
        face: "pointed nose, round spectacles",
        surface: "brown spines with lighter tips",
        clothing: "a yellow raincoat",
        accessories: "a tiny satchel",
        colors: ["brown", "yellow"],
        personality: "calm, wise",
        expressions: "warm smile",
        fixed: ["the round spectacles"],
        mayVary: ["raincoat hood up or down"],
        references: [{ asset: REFS.mossRef, label: "turnaround", approved: true }],
      },
      {
        id: "wren",
        name: "Wren",
        role: "neighbour",
        kind: "small brown bird",
        colors: ["brown"],
        references: [],
      },
    ],
    locations: [
      {
        id: "cottage",
        name: "Bramble Cottage",
        description: "a crooked woodland cottage built into the roots of an old oak",
        architecture: "round green door, thatched roof, chimney of river stones",
        landscape: "ferns and toadstools around the roots",
        landmarks: ["a crooked mailbox shaped like an acorn"],
        colors: ["moss green door", "golden thatch"],
        details: ["the acorn mailbox", "smoke from the chimney"],
        mayVary: ["time of day", "weather", "season"],
        tags: ["cottage", "home"],
        references: [
          { asset: REFS.cottage, label: "front view", approved: true },
          { asset: REFS.cottageNight, label: "night", approved: true },
        ],
      },
      {
        id: "meadow",
        name: "Buttercup Meadow",
        description: "a wide meadow of buttercups sloping to a creek",
        tags: ["meadow", "field"],
        mayVary: ["time of day", "weather"],
        references: [{ asset: REFS.meadow, label: "wide", approved: true }],
      },
      {
        id: "creek",
        name: "Pebble Creek",
        description: "a shallow creek with stepping stones",
        tags: ["creek", "stream"],
        references: [],
      },
    ],
    props: [
      {
        id: "lantern",
        name: "Glow Lantern",
        kind: "magical",
        description: "a small brass lantern with a round glass belly and a curled handle",
        colors: ["brass", "warm amber glow when lit"],
        mayVary: ["lit or unlit"],
        tags: ["lantern"],
        references: [{ asset: REFS.lantern, label: "unlit", approved: true }],
      },
      { id: "kite", name: "Red Kite", kind: "toy", description: "a diamond kite with a ribbon tail", tags: ["kite"], references: [] },
    ],
    continuity: {
      rules: [],
      owned: [
        { id: "pip-scarf", about: ["pip"], kind: "color", text: "Pip's scarf is always teal with three cream stripes" },
        { id: "pip-smaller", about: ["pip", "moss"], kind: "rule", text: "Pip is always smaller than Moss" },
      ],
      states: [{ id: "lantern-lit", entityId: "lantern", fromPage: 4, state: "lit, glowing warm amber", approved: true }],
      exceptions: [
        { id: "muddy", pages: [3], entityId: "pip", note: "Pip's paws are muddy after the creek", approved: true },
        { id: "no-scarf", pages: [5], entityId: "pip", note: "Pip without the scarf", approved: false },
      ],
    },
  };
}

/** Six scenes across places and times of day. */
export const SCENES = [
  { pageNumber: 1, scene: "Pip waves goodbye at the door of the cottage in the morning sun", cast: ["pip"] },
  { pageNumber: 2, scene: "Pip and Moss fly a kite in the meadow at noon", cast: ["pip", "moss"] },
  { pageNumber: 3, scene: "Pip hops across the stepping stones of the creek", cast: ["pip"] },
  { pageNumber: 4, scene: "At dusk Moss hands Pip the lantern under the old oak", cast: ["moss", "pip"] },
  { pageNumber: 5, scene: "In the rain Pip carries the lantern back through the meadow", cast: ["pip"] },
  { pageNumber: 6, scene: "At night the cottage windows glow as Pip and Moss and Wren share soup by the lantern", cast: ["pip", "moss", "wren"] },
] as const;

/**
 * Phase 1D: the same woodland as one coherent six-page story, each page
 * written to call for a different kind of picture — an establishing shot,
 * an emotional close-up, an interaction, an adventure, the climax and a
 * quiet ending. Synthetic: no picture of it exists.
 */
export const STORY_1D = [
  { text: "Every morning Pip opened the round green door.", scene: "Morning at Bramble Cottage: Pip steps out of the round green door into the ferns, the woods glowing beyond", cast: ["pip"], shot: "wide", layout: "full", textPlace: "top" },
  { text: "But today the Glow Lantern would not shine.", scene: "Pip's eyes fill with tears as Pip holds the Glow Lantern, its glass dark and cold", cast: ["pip"], shot: "close", layout: "full", textPlace: "bottom" },
  { text: "Moss knew just what to do.", scene: "Beside Bramble Cottage Moss hands Pip a box of matches and they share a warm hug", cast: ["moss", "pip"], shot: "medium", layout: "full", textPlace: "top" },
  { text: "Hop! Skip! Over the creek went Pip.", scene: "Pip leaps across the stepping stones of Pebble Creek, the Glow Lantern swinging in one paw", cast: ["pip"], shot: "medium", layout: "spread", textPlace: "left" },
  { text: "Up on the hill, the lantern blazed!", scene: "At dusk on the hill above Buttercup Meadow, Pip lifts the Glow Lantern high and lost fireflies follow its light", cast: ["pip"], shot: "wide", layout: "full", textPlace: "top" },
  { text: "And everyone came home for soup.", scene: "At night inside Bramble Cottage, Pip and Moss and Wren share soup by the Glow Lantern, sleepy and warm", cast: ["pip", "moss", "wren"], shot: "wide", layout: "full", textPlace: "top" },
] as const;

/**
 * The fox Bible exactly as it was before phase 1D.1: the same rules, but
 * Bible-wide with no owner. Used to show the original defect and the
 * compatibility path (still sent, now reported).
 */
export function legacyFoxBible(): Record<string, unknown> {
  const b = foxBible() as { identity: { colorRules: string[] }; continuity: { rules: string[]; owned?: unknown } };
  b.identity.colorRules = ["Pip's scarf is always teal with three cream stripes", "night scenes stay blue-violet, never black"];
  b.continuity.rules = ["Pip is always smaller than Moss"];
  delete b.continuity.owned;
  return b as unknown as Record<string, unknown>;
}
