// Phase 1D.2 dry run, no network and no AI call: the exact edit prompt the
// route will build for the one Pro 2K edit of Pip's R1b sheet, the request
// body, the expected provider payload shape and the cost bound.
//
//   npx tsx tests/staging/live-benchmark-pipfix-dryrun.mts [outDir]
//
// The mock rehearsal and the live run check that the prompt captured at the
// gate is byte-identical to prompt.txt written here.
import fs from "node:fs";
import path from "node:path";
import { bibleFingerprint } from "../../src/lib/visualBible";
import { editKeepLines } from "../../src/services/bibleArt";
import { buildEditPrompt } from "../../src/services/aiGenerator";
import { googleModelFor } from "../../src/lib/googleCost";
import { liveBible, liveBibleV3, PIP_EDIT_INSTRUCTION, PIP_V3 } from "./live-benchmark-fixture";

const OUT = path.resolve(process.argv[2] ?? "docs/pagewright-2/benchmark/phase-1d2/dry-run");
const r1 = JSON.parse(fs.readFileSync(path.resolve("docs/pagewright-2/benchmark/phase-1d1/live/state-1d1.json"), "utf8")) as { bible: { bibleId: string; version: number; fingerprint: string }; sheets: Record<string, string> };
const v3 = liveBibleV3();
const keep = editKeepLines(v3, { pageNumber: 0, scene: "", cast: ["pip"] });
const prompt = buildEditPrompt(PIP_EDIT_INSTRUCTION, "color", keep);
const model = googleModelFor("print", false);

// Conservative bound (Vertex list prices checked 2026-12-19, USD per 1M tokens): image out $120, input $2, text/thinking out $12.
const cost = {
  imageOut: { tokens: 1120, usd: (1120 * 120) / 1e6 },
  inputUpper: { tokens: 560 + 1500, usd: ((560 + 1500) * 2) / 1e6, note: "one input picture (560 tokens) + prompt text (≤ 1,500 tokens)" },
  thinkingUpper: { tokens: 2000, usd: (2000 * 12) / 1e6 },
};
const upper = cost.imageOut.usd + cost.inputUpper.usd + cost.thinkingUpper.usd;
const expected = cost.imageOut.usd + ((560 + 1000) * 2) / 1e6;

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "prompt.txt"), prompt);
fs.writeFileSync(
  path.join(OUT, "manifest.json"),
  JSON.stringify(
    {
      phase: "1D.2 dry run (no network)",
      route: "POST /api/edit-picture (ledgered, jobKey)",
      request: { jobKey: "<run>p:edit:pip:0", imageAsset: r1.sheets.pip, instruction: PIP_EDIT_INSTRUCTION, ratio: "3:2", style: "color", quality: "print", size: "2K", guard: { bible: `${r1.bible.bibleId} v3 (next approval)`, pageNumber: 0, scene: "", cast: ["pip"] } },
      bible: { v2: { version: r1.bible.version, fingerprint: r1.bible.fingerprint, recomputed: bibleFingerprint(liveBible()) }, v3: { fingerprint: bibleFingerprint(v3), refinement: PIP_V3 } },
      provider: { host: "aiplatform.googleapis.com", model, method: "generateContent", responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "3:2", imageSize: "2K" }, inputPictures: 1, inputPicture: "R1b-sheet-pip.png (sha-256 f167d4a73a8e3e28…, 1248×832)" },
      keepLines: keep,
      promptChars: prompt.length,
      cost: { ...cost, upperUsd: Number(upper.toFixed(4)), gateUpperUsd: 0.17, expectedUsd: Number(expected.toFixed(4)), capUsd: 0.2 },
    },
    null,
    1,
  ) + "\n",
);
console.log(`model ${model} · prompt ${prompt.length} chars · keep ${keep.length} lines · upper $${upper.toFixed(4)} (gate $0.17, cap $0.20) · expected ~$${expected.toFixed(4)}`);
