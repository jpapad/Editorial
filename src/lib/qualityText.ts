// How a quality finding reads in the studio (phase 1E.5), in the user's
// language: a short title per check, and the measured numbers it rests on.
// The server's English sentence stays available as the detail fallback.
// Pure: takes the translation function.

import type { Finding, FindingResult, Method } from "@/lib/qualityReview";

type T = (key: string, vars?: Record<string, string | number>) => string;

export const RESULT_LABEL: Record<FindingResult, string> = {
  passed: "Passed",
  warning: "Warning",
  failed: "Failed",
  needs_human: "Needs a person",
  not_evaluated: "Not evaluated",
};
export const METHOD_LABEL: Record<Method, string> = {
  automatic: "Measured",
  heuristic: "Heuristic",
  manual: "Checked by you",
  not_evaluated: "Not evaluated",
};

const TITLES: Record<string, string> = {
  "tech.format": "File format",
  "tech.decode": "The picture can be read",
  "tech.dimensions": "Size in pixels",
  "tech.ratio": "Shape",
  "tech.size_tier": "Delivered vs requested size",
  "tech.resolution": "Print resolution",
  "tech.crop": "Cut off by the page shape",
  "tech.blank": "Empty picture",
  "tech.transparency": "Transparency",
  "tech.duplicate": "Near-duplicate",
  "tech.outer_band": "Border or mock-up",
  "edit.text_zone": "Room for the words",
  "edit.gutter": "Centre fold",
  "edit.edge_clipping": "Close to the cut",
  "edit.typography": "Drawn-in lettering",
  "edit.mockup": "Picture of a book (mock-up)",
  "char.count": "Characters in the picture",
  "coloring.color": "Colour",
  "coloring.shading": "Grey shading",
  "coloring.solid_black": "Solid black areas",
  "coloring.border": "Frame round the page",
  "coloring.edge": "Lines run off the edge",
  "coloring.line_weight": "Line weight (base check)",
  "coloring.detail": "Amount of detail (base check)",
  "coloring.stroke_print": "Line weight on paper",
  "coloring.small_regions_print": "Small areas on paper",
  "coloring.specks": "Stray specks",
  "coloring.margin_print": "Lines near the cut",
  "coloring.closed_contours": "Closed shapes",
  "coloring.recognisable": "Recognisable subject",
  "coloring.pixels": "Coloring checks",
};

const num = (v: unknown) => (typeof v === "number" ? v : Number(v));

/** The title and the measured detail of a finding, translated. */
export function findingText(f: Finding, t: T): { title: string; detail: string } {
  const e = (f.evidence ?? {}) as Record<string, unknown>;
  const name = typeof e.name === "string" ? e.name : "";
  let title = TITLES[f.code] ? t(TITLES[f.code]) : "";
  if (!title) {
    const [kind, , part] = f.code.split(".");
    if (kind === "char" && part === "identity") title = t("{name}: the same character", { name });
    else if (kind === "char" && part === "proportions") title = t("{name}: proportions and size", { name });
    else if (kind === "char" && part === "fixed") title = String(e.trait ?? f.message);
    else if (kind === "char" && part === "clothing") title = t("Clothing: {what}", { what: String(e.clothing ?? "") });
    else if (kind === "char" && part === "accessories") title = t("Accessories: {what}", { what: String(e.accessories ?? "") });
    else if (kind === "char" && part === "colors") title = t("Colours: {what}", { what: Array.isArray(e.colors) ? e.colors.join(", ") : "" });
    else if (kind === "env") title = t("Place: {name}", { name });
    else if (kind === "prop") title = t("Object: {name}", { name });
    else if (kind === "state") title = e.notYet ? t("Not yet: {state}", { state: String(e.notYet) }) : t("State: {state}", { state: String(e.state ?? "") });
    else title = f.code;
  }
  let detail = "";
  switch (f.code) {
    case "tech.dimensions":
      detail = `${e.width} × ${e.height} px`;
      break;
    case "tech.ratio":
      detail = t("{got} : 1 delivered, {asked} asked", { got: num(e.delivered).toFixed(2), asked: String(e.requested) });
      break;
    case "tech.size_tier":
      detail = e.requested ? t("{delivered} delivered, {requested} asked", { delivered: String(e.delivered), requested: String(e.requested) }) : t("{delivered} as measured", { delivered: String(e.delivered) });
      break;
    case "tech.resolution": {
      const th = (e.thresholds ?? {}) as { warn?: number; fail?: number };
      detail = t("{ppi} ppi at print size ({warn} wanted, below {fail} not printable)", { ppi: num(e.ppi), warn: th.warn ?? 300, fail: th.fail ?? 150 }) + (e.stage === "draft" && num(e.ppi) < (th.warn ?? 300) ? ` — ${t("fine for a draft")}` : "");
      break;
    }
    case "tech.crop":
      detail = t("{pct}% of the picture is cut off", { pct: Math.round(num(e.croppedShare) * 1000) / 10 });
      break;
    case "tech.transparency":
      detail = t("{pct}% transparent", { pct: Math.round(num(e.transparentShare) * 1000) / 10 });
      break;
    case "tech.duplicate": {
      const m = Array.isArray(e.matches) ? (e.matches as { subject: string; bits: number }[]) : [];
      detail = m.length ? t("Looks almost the same as {pages}", { pages: m.map((x) => x.subject).join(", ") }) : "";
      break;
    }
    case "edit.text_zone":
      detail = (f.result === "passed" ? t("Calm by measurement — check the real words can be read there.") : t("Busy behind the words — a glow, a text box or another layout will be needed.")) + ` (${t("detail {v}", { v: num(e.busy).toFixed(3) })})`;
      break;
    case "coloring.stroke_print":
      detail = t("≈{mm} mm ({min} mm wanted)", { mm: num(e.strokeMm), min: num(e.minStrokeMm) });
      break;
    case "coloring.small_regions_print":
      detail = t("{small} of {all} areas smaller than {mm2} mm²", { small: num(e.small), all: num(e.enclosed), mm2: num(e.smallRegionMm2) });
      break;
    case "coloring.margin_print":
      detail = Array.isArray(e.marginsMm) ? t("Closest line {mm} mm from the cut", { mm: Math.min(...(e.marginsMm as number[])) }) : "";
      break;
    default:
      detail = f.method === "manual" ? "" : f.message;
  }
  return { title, detail };
}
