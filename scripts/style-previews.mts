// Preview pictures for the Style Library (Pagewright 2.0, phase 1B).
//
//   npx tsx --tsconfig tsconfig.json scripts/style-previews.mts            dry run (default): what would be drawn, prompts, cost
//   … --only magical-watercolor,paper-craft                                just these styles
//   … --force                                                              with --only: redraw even a current preview
//   … --tier flash|pro-2k|pro-4k                                           model and size (default flash)
//   … --max-requests 3                                                     refuse to start if more requests are planned
//   … --budget 0.20                                                        refuse to start if the worst-case estimate is above it (USD)
//   … --retry                                                              allow one retry per picture (off by default: every request is paid)
//   … --keep-original docs/pagewright-2/benchmark                          also keep the bytes exactly as the model returned them
//
// A new picture is a "candidate" until a person approves it in the manifest;
// a coloring style's picture that fails lib/coloringCheck.ts is recorded as
// "failed-check" and not shown. Earlier pictures move to `history`.
//   … --execute --i-approve-cost                                           really draw them (PAID — Google Cloud)
//
// The dry run never loads the Google client nor reads credentials. A real run
// needs both flags, draws one picture at a time, makes exactly one request per
// picture unless --retry is given (the 429 back-off of generateGoogleImage is
// switched off too), writes public/style-previews/<id>@v<version>.webp and
// records the model, measured size, usage and prompt hash in manifest.json.
// Existing files are never overwritten: a new style version gets a new name.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { STYLE_PRESETS } from "@/lib/styleLibrary";
import { estimatePreviewCost, planPreviews, PREVIEW_TIERS, type PreviewManifest, type PreviewManifestEntry, type PreviewTier } from "@/lib/stylePreviewPlan";
import { checkColoringPage } from "@/lib/coloringCheck";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const root = process.cwd();
const dir = path.join(root, "public", "style-previews");
const manifestPath = path.join(dir, "manifest.json");
const manifest: PreviewManifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : {};
const tier = (value("--tier") ?? "flash") as PreviewTier;
if (!PREVIEW_TIERS[tier]) {
  console.error(`Unknown --tier ${tier}. Use flash, pro-2k or pro-4k.`);
  process.exit(2);
}
const retry = flag("--retry");
const attemptsPer = retry ? 2 : 1;
const maxRequests = value("--max-requests") !== undefined ? Number(value("--max-requests")) : Infinity;
const budget = value("--budget") !== undefined ? Number(value("--budget")) : Infinity;
const keepOriginal = value("--keep-original");
const only = value("--only")?.split(",").map((s) => s.trim()).filter(Boolean);
const { jobs, skipped } = planPreviews(STYLE_PRESETS, manifest, { only, force: flag("--force") });
const cost = estimatePreviewCost(jobs.length, tier, retry ? 1 : 0);
const execute = flag("--execute");
const configuredModel = tier === "flash" ? process.env.GOOGLE_IMAGE_MODEL || PREVIEW_TIERS[tier].model : process.env.GOOGLE_IMAGE_MODEL_PRINT || PREVIEW_TIERS[tier].model;

console.log(`Style previews — ${execute ? "EXECUTE" : "DRY RUN (no API calls)"}`);
console.log(`Provider: Google Cloud (Vertex AI) · model ${configuredModel} · ${PREVIEW_TIERS[tier].label} · ratio 4:3`);
console.log(`Requests: ${cost.requests}${retry ? " (+ at most one retry each)" : " (no retries)"} · at most ${cost.requests * attemptsPer} paid requests`);
console.log(`Estimated cost: ~$${cost.expected.toFixed(3)} ($${cost.perPicture.toFixed(4)} a picture; worst case $${cost.worstCase.toFixed(3)})`);
console.log("Assumptions: list prices in src/lib/googleCost.ts; ~250 input tokens and the typical output tokens of the tier per picture.");
if (Number.isFinite(maxRequests)) console.log(`Request limit: ${maxRequests} — ${cost.requests * attemptsPer <= maxRequests ? "within" : "EXCEEDED"}`);
if (Number.isFinite(budget)) console.log(`Budget: $${budget.toFixed(2)} — worst case ${cost.worstCase <= budget ? "within" : "EXCEEDED"}`);
console.log("");
for (const j of jobs) console.log(`• ${j.id} v${j.version} render ${j.render} (${j.reason}) → public${j.file}\n  ${j.prompt.replace(/\n/g, "\n  ")}\n`);
for (const s of skipped) console.log(`– skip ${s.id}: ${s.why}`);

if (configuredModel !== PREVIEW_TIERS[tier].model) {
  console.error(`\nThe configured model (${configuredModel}) isn't the one the estimate is for (${PREVIEW_TIERS[tier].model}). Stopping.`);
  process.exit(2);
}
if (cost.requests * attemptsPer > maxRequests || cost.worstCase > budget) {
  console.error("\nThe plan is over the request limit or the budget. Nothing was drawn.");
  process.exit(2);
}
if (!execute) {
  console.log("\nNothing was drawn. To draw these (paid), run again with --execute --i-approve-cost.");
  process.exit(0);
}
if (!flag("--i-approve-cost")) {
  console.error("\n--execute needs --i-approve-cost as well: this run is billed to the Google Cloud project.");
  process.exit(2);
}
if (jobs.length === 0) process.exit(0);

// Only now: the Google client and the credentials (.env.local).
try {
  process.loadEnvFile?.(path.join(root, ".env.local"));
} catch {
  // variables may already be in the environment
}
// The model really used, now that .env.local is loaded: it must still be the one estimated.
const loadedModel = tier === "flash" ? process.env.GOOGLE_IMAGE_MODEL || PREVIEW_TIERS[tier].model : process.env.GOOGLE_IMAGE_MODEL_PRINT || PREVIEW_TIERS[tier].model;
if (loadedModel !== PREVIEW_TIERS[tier].model) {
  console.error(`The configured model (${loadedModel}) isn't the one the estimate is for. Stopping before any request.`);
  process.exit(2);
}
const googleImage = await import("@/services/googleImage");
if (!googleImage.googleImageConfigured()) {
  console.error("Google Cloud isn't configured (GOOGLE_CLOUD_PROJECT, GOOGLE_SERVICE_ACCOUNT_KEY_B64).");
  process.exit(1);
}
// One request means one request: no automatic waits-and-retries on 429.
if (!retry) googleImage.RATE_LIMIT_WAITS_MS.length = 0;
const sharp = (await import("sharp")).default;
fs.mkdirSync(dir, { recursive: true });
if (keepOriginal) fs.mkdirSync(path.join(root, keepOriginal), { recursive: true });
let spent = 0;
let sent = 0;
for (const j of jobs) {
  const out = path.join(root, "public", j.file);
  if (fs.existsSync(out)) {
    console.log(`= ${j.id}: ${j.file} already exists — not redrawn`);
    continue;
  }
  for (let attempt = 1; attempt <= attemptsPer; attempt++) {
    if (sent >= maxRequests) {
      console.error(`Request limit (${maxRequests}) reached — stopping.`);
      break;
    }
    sent++;
    try {
      const r = await googleImage.generateGoogleImage({ prompt: j.prompt, ratio: "4:3", quality: tier === "flash" ? "draft" : "print", size: PREVIEW_TIERS[tier].size });
      spent += r.spend.costUsd;
      const [head, b64] = r.dataUri.split(",");
      const original = Buffer.from(b64, "base64");
      const ext = head.includes("jpeg") ? "jpg" : head.includes("webp") ? "webp" : "png";
      const originalName = `${j.id}@v${j.version}${j.render > 1 ? `-r${j.render}` : ""}.${ext}`;
      if (keepOriginal) fs.writeFileSync(path.join(root, keepOriginal, originalName), original);
      // Same pixels, no resize or crop: only re-encoded for the web.
      const webp = await sharp(original).webp({ quality: 86 }).toBuffer();
      fs.writeFileSync(out, webp);
      // A coloring style's picture is checked before anyone sees it: failing pictures are kept, never shown.
      const preset = STYLE_PRESETS.find((p) => p.id === j.id);
      let check: PreviewManifestEntry["check"];
      if (preset?.output === "lineart") {
        const { data, info } = await sharp(original).flatten({ background: "#ffffff" }).resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
        const report = checkColoringPage({ data, width: info.width, height: info.height, channels: 3 });
        check = { passed: report.passed, problems: report.problems.map((p) => p.message), metrics: { ...report.metrics } };
        console.log(`  coloring check: ${report.passed ? "passed (preliminary)" : `FAILED — ${check.problems.join("; ")}`}`);
      }
      const previous = manifest[j.id];
      const history = previous ? [{ ...previous, history: undefined }, ...(previous.history ?? [])] : [];
      manifest[j.id] = {
        src: j.file,
        styleVersion: j.version,
        model: r.model,
        width: r.width,
        height: r.height,
        createdAt: new Date().toISOString(),
        promptSha: crypto.createHash("sha256").update(j.prompt).digest("hex").slice(0, 16),
        ratio: "4:3",
        originalMime: head.slice(5, head.indexOf(";")),
        inputTokens: r.spend.inputTokens,
        outputTokens: r.spend.outputTokens,
        costUsd: r.spend.costUsd,
        ...(keepOriginal ? { original: `${keepOriginal.replace(/\/$/, "")}/${originalName}` } : {}),
        review: check && !check.passed ? { status: "failed-check", by: "automatic", at: new Date().toISOString(), reasons: check.problems } : { status: "candidate", by: "automatic", at: new Date().toISOString(), note: "Awaiting human review." },
        ...(check ? { check } : {}),
        ...(history.length ? { history } : {}),
      };
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
      console.log(`✓ ${j.id}: ${r.width}×${r.height} ${r.model} · tokens in ${r.spend.inputTokens} / out ${r.spend.outputTokens} · ~$${r.spend.costUsd.toFixed(4)}`);
      break;
    } catch (err) {
      console.error(`✗ ${j.id} attempt ${attempt}: ${err instanceof Error ? err.message : err}`);
    }
  }
}
console.log(`\nPaid requests sent: ${sent}`);
console.log(`Spent (estimated from Google's usage figures): ~$${spent.toFixed(4)}`);
