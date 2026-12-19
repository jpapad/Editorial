// AI-assisted scene direction (phase 1D): a text model proposes the art
// direction of one or more storyboard pages. Used only on an explicit
// "Suggest with AI" (never on load or resume); the deterministic proposal
// (lib/artDirection.ts) is always there first and stays when this fails.
// The model's JSON is untrusted: every enum is clamped, every id is checked
// against the book's Visual Bible and the page's cast, and anything invented
// is dropped and reported — never added as a new canonical character, place
// or object. Pure — no I/O.

import {
  CAMERAS,
  cleanScene,
  COMPOSITIONS,
  DEPTHS,
  PURPOSES,
  SCENE_KINDS,
  TIMES,
  WEATHERS,
  COLORING_KINDS,
  type AgeBand,
  type DirectedPage,
  type DirectionCategory,
  type SceneDirection,
} from "@/lib/artDirection";
import type { BibleContent } from "@/lib/visualBible";

export const MAX_SUGGEST_PAGES = 32;

export interface DirectionRequest {
  bible: BibleContent;
  pages: readonly DirectedPage[];
  /** 1-based pages to direct. */
  targets: readonly number[];
  category: DirectionCategory;
  age?: AgeBand;
  names: Record<string, string>;
}

const j = (v: unknown) => JSON.stringify(v);

export function buildDirectionPrompt(req: DirectionRequest): string {
  const b = req.bible;
  const catalog = {
    characters: b.characters.map((c) => ({ id: c.id, name: c.name, role: c.role })),
    places: b.locations.map((l) => ({ id: l.id, name: l.name })),
    objects: b.props.map((p) => ({ id: p.id, name: p.name })),
  };
  const pages = req.pages.map((p, i) => ({ page: i + 1, picture: p.scene.slice(0, 400), words: (p.text ?? "").replace(/\*/g, "").slice(0, 300), cast: p.cast.map((id) => ({ id, name: req.names[id] ?? id })), shot: p.shot, layout: p.layout, wordsAt: p.textPlace }));
  const coloring = req.category === "coloring";
  return [
    "You are a professional children's picture-book art director. Plan how each requested page is staged, as one visual sequence across the whole book.",
    `Reply with JSON {"scenes": [...]} — one object for each of these pages: ${j(req.targets)}. Each object: {"page", "purpose", "kind", "summary" (one short sentence), "tone", "characters": [{"id", "pose", "expression"}], "interaction", "location" (a place id or ""), "props" (object ids), "time", "weather", "camera", "composition", "focal", "foreground", "middleground", "background", "lighting", "depth", "restrictions" (short things to avoid)}.`,
    `Allowed values — purpose: ${j(PURPOSES)}; kind: ${j(coloring ? COLORING_KINDS : SCENE_KINDS)}; camera: ${j(coloring ? ["eye-level", "high"] : CAMERAS)}; composition: ${j(COMPOSITIONS)}; depth: ${j(DEPTHS)}; time: ${j(TIMES)}; weather: ${j(WEATHERS)}.`,
    "Rules:",
    "- Use ONLY the ids listed below. Characters: only the ids in that page's cast. Never invent a character, place or object, and never describe how a character or object looks (colors, clothes, accessories) — their looks are fixed elsewhere.",
    "- Vary the shots across consecutive pages (wide, medium, close; camera height) unless repeating serves the story; open wide, give feelings close-ups, make the climax the boldest picture and end quietly.",
    "- Keep the page's words area (wordsAt) calm and put the focal point away from it; a \"spread\" is printed across the fold, so nothing important in the middle.",
    req.age === "3-5" ? "- For little children: simple compositions, eye-level or slightly high camera, clear expressions." : "",
    coloring ? "- This is a coloring book: no lighting, no blur or depth of field, no atmosphere — clear shapes for outlines only; lighting must be \"\" and depth \"medium\"." : "",
    "- Keep everything gentle and friendly. Reply with the JSON object only.",
    "",
    `Visual Bible ids: ${j(catalog)}`,
    `The book's pages: ${j(pages)}`,
  ]
    .filter(Boolean)
    .join("\n");
}

const str = { type: "string" };
export const DIRECTION_SCHEMA = {
  type: "object",
  properties: {
    scenes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          page: { type: "integer" },
          purpose: { type: "string", enum: [...PURPOSES] },
          kind: { type: "string", enum: [...SCENE_KINDS] },
          summary: str,
          tone: str,
          characters: { type: "array", items: { type: "object", properties: { id: str, pose: str, expression: str }, required: ["id", "pose", "expression"], additionalProperties: false } },
          interaction: str,
          location: str,
          props: { type: "array", items: str },
          time: { type: "string", enum: [...TIMES] },
          weather: { type: "string", enum: [...WEATHERS] },
          camera: { type: "string", enum: [...CAMERAS] },
          composition: { type: "string", enum: [...COMPOSITIONS] },
          focal: str,
          foreground: str,
          middleground: str,
          background: str,
          lighting: str,
          depth: { type: "string", enum: [...DEPTHS] },
          restrictions: { type: "array", items: str },
        },
        required: ["page", "purpose", "kind", "summary", "tone", "characters", "interaction", "location", "props", "time", "weather", "camera", "composition", "focal", "foreground", "middleground", "background", "lighting", "depth", "restrictions"],
        additionalProperties: false,
      },
    },
  },
  required: ["scenes"],
  additionalProperties: false,
};

export interface DirectionSuggestion {
  scenes: SceneDirection[];
  /** What was dropped: ids the model invented or put on the wrong page, pages not asked for. */
  rejected: string[];
}

/**
 * The model's answer, made safe: only the pages asked for, only known ids
 * (characters from the page's cast, places and objects from the Bible),
 * every scene a draft with the page's own frame.
 */
export function parseDirectionSuggestion(raw: unknown, req: Pick<DirectionRequest, "bible" | "pages" | "targets" | "category">): DirectionSuggestion {
  const o = (raw && typeof raw === "object" ? raw : {}) as { scenes?: unknown };
  const rejected: string[] = [];
  const out: SceneDirection[] = [];
  const places = new Set(req.bible.locations.map((l) => l.id));
  const objects = new Set(req.bible.props.map((p) => p.id));
  const wanted = new Set(req.targets);
  for (const item of Array.isArray(o.scenes) ? o.scenes : []) {
    const it = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const n = Number(it.page);
    const page = req.pages[n - 1];
    if (!wanted.has(n) || !page || out.some((s) => s.page === n)) {
      rejected.push(`page ${String(it.page)}: not asked for`);
      continue;
    }
    const cast = new Set(page.cast);
    const characters = (Array.isArray(it.characters) ? it.characters : []).filter((c) => {
      const id = (c as { id?: unknown })?.id;
      if (typeof id === "string" && cast.has(id)) return true;
      rejected.push(`page ${n}: character "${String(id)}" is not in this page's cast`);
      return false;
    });
    // Every cast member stays in the picture (the page decides who is in it), with the model's pose if it gave one.
    const merged = page.cast.map((id) => characters.find((c) => (c as { id: string }).id === id) ?? { id, pose: "", expression: "" });
    let location: string | null = typeof it.location === "string" && it.location ? it.location : null;
    if (location && !places.has(location)) {
      rejected.push(`page ${n}: place "${location}" is not in the Visual Bible`);
      location = null;
    }
    const props = (Array.isArray(it.props) ? it.props : []).filter((id) => {
      if (typeof id === "string" && objects.has(id)) return true;
      rejected.push(`page ${n}: object "${String(id)}" is not in the Visual Bible`);
      return false;
    });
    const coloring = req.category === "coloring";
    const scene = cleanScene({ ...it, characters: merged, location, props, variations: [], repeatOk: false, status: "draft", frame: { shot: page.shot, layout: page.layout, textPlace: page.textPlace } }, n);
    out.push(coloring ? { ...scene, kind: COLORING_KINDS.includes(scene.kind) ? scene.kind : "medium", camera: scene.camera === "high" ? "high" : "eye-level", lighting: "", depth: "medium" } : scene);
  }
  return { scenes: out.sort((a, b) => a.page - b.page), rejected };
}
