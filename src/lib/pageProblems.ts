// What the AI page check (services/pageCheck.ts, /api/check-page) can find
// wrong with a picture, and what is done about each problem: the words a
// redraw is told to avoid, and — where a picture can be mended rather than
// drawn again — the change asked of /api/edit-picture. Pure, client-safe.

export const PAGE_PROBLEM_CODES = ["shading", "color", "text", "cut_off", "too_detailed", "broken", "subject", "open_lines"] as const;
export type PageProblemCode = (typeof PAGE_PROBLEM_CODES)[number];

export interface PageProblem {
  code: PageProblemCode;
  /** The checker's own few words ("gray shading on the bear's belly"). */
  note: string;
}

export type PictureStyle = "lineart" | "color";

interface ProblemInfo {
  /** Short label for the screen (translated with t()). */
  label: string;
  /** What the checker looks for (its prompt). */
  look: string;
  /** Told to a redraw: what to make sure doesn't happen again. */
  avoid: string;
  /** Asked of an edit of the same picture; none when only a new drawing helps. */
  fix?: string;
  /** Only meaningful for line art (a color picture is meant to have color and shading). */
  lineArtOnly?: boolean;
}

export const PAGE_PROBLEMS: Record<PageProblemCode, ProblemInfo> = {
  shading: {
    label: "Gray shading",
    look: "gray tones, gradients, hatching or large solid black areas",
    avoid: "no gray, no shading, no gradients, no solid black fills — clean black outlines on white only",
    fix: "Remove all gray shading, gradients, hatching and solid black fills; keep only clean black outlines on pure white.",
    lineArtOnly: true,
  },
  color: {
    label: "Has color",
    look: "any color at all",
    avoid: "no color anywhere — black outlines on white only",
    fix: "Remove all color; black outlines on pure white only.",
    lineArtOnly: true,
  },
  text: {
    label: "Letters or text",
    look: "letters, words, numbers, a signature or a watermark",
    avoid: "no letters, words, numbers, signature or watermark anywhere",
    fix: "Remove all letters, words, numbers, signatures and watermarks, filling their place to match the picture.",
  },
  cut_off: {
    label: "Cut off at the edge",
    look: "the main subject cut off by the edge of the picture",
    avoid: "the whole subject fits inside the picture with white space around it, nothing cut off at the edges",
    fix: "Zoom out so the whole subject fits inside the picture with white space around it, nothing cut off at the edges.",
  },
  too_detailed: {
    label: "Too detailed for the age",
    look: "too many tiny areas or very fine lines for the age",
    avoid: "fewer, bigger shapes with thicker lines — no tiny areas to color",
    fix: "Simplify the drawing: fewer, bigger shapes and thicker lines, no tiny areas.",
  },
  broken: {
    label: "Drawing mistakes",
    look: "malformed anatomy (extra or missing limbs, fingers or eyes), shapes merged into each other, garbled parts",
    avoid: "correct anatomy (the right number of legs, arms, fingers and eyes), every shape clear and separate",
  },
  subject: {
    label: "Doesn't show the subject",
    look: "it does not show what it should",
    avoid: "it must clearly show the subject asked for",
  },
  open_lines: {
    label: "Gaps in the outlines",
    look: "outlines with clear gaps, so areas to color aren't closed",
    avoid: "every outline closed, no gaps, so each area can be colored on its own",
    fix: "Close every gap in the outlines so each area is fully enclosed; change nothing else.",
    lineArtOnly: true,
  },
};

/** The checker's reply → known problems that apply to this kind of picture, at most one per kind. Anything garbled counts as "no problems". */
export function parsePageProblems(raw: unknown, style: PictureStyle): PageProblem[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { problems?: unknown }).problems) ? (raw as { problems: unknown[] }).problems : [];
  const out: PageProblem[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const code = (item as { code?: unknown }).code;
    if (typeof code !== "string" || !(PAGE_PROBLEM_CODES as readonly string[]).includes(code)) continue;
    const info = PAGE_PROBLEMS[code as PageProblemCode];
    if (style === "color" && info.lineArtOnly) continue;
    if (out.some((p) => p.code === code)) continue;
    const note = (item as { note?: unknown }).note;
    out.push({ code: code as PageProblemCode, note: typeof note === "string" ? note.trim().slice(0, 160) : "" });
  }
  return out;
}

/** What a redraw is told to avoid (sent as LineArtRequest.avoid). */
export function avoidFor(problems: PageProblem[]): string[] {
  return problems.map((p) => PAGE_PROBLEMS[p.code].avoid + (p.note ? ` (last time: ${p.note})` : ""));
}

/** One edit instruction mending every problem that an edit can mend; null when only a redraw helps. */
export function fixFor(problems: PageProblem[]): string | null {
  const fixes = problems.flatMap((p) => (PAGE_PROBLEMS[p.code].fix ? [PAGE_PROBLEMS[p.code].fix!] : []));
  return fixes.length ? fixes.join(" ") : null;
}

/** Fewer problems wins; a tie keeps the first picture (it was drawn without hints, closer to what was asked). */
export function betterAttempt<T extends { problems: PageProblem[] }>(first: T, second: T): T {
  return second.problems.length < first.problems.length ? second : first;
}
