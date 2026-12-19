// Verifies a run of the live benchmark's `final` phase against its execution
// manifest, from the files the gate and the runner wrote (no network):
// per call the model, size, ratio, number of input pictures, the references
// the route used, the Bible and storyboard versions, and rule isolation in
// the prompt that was actually sent.
//
//   npx tsx tests/staging/live-benchmark-verify.mts <gateDir> <finalDir> [planDir]
//
// For the controlled resume, <finalDir> is the resume folder (its
// state-resume.json carries the drafts) and [planDir] the final run's folder
// (the execution manifest). Calls the resume didn't run are listed "not run".
import fs from "node:fs";
import path from "node:path";
import { LOOKS_V4, PIP_V4 } from "./live-benchmark-fixture";

const [gateDir, finalDir, planDir = finalDir] = process.argv.slice(2);
if (!gateDir || !finalDir) {
  console.error("usage: live-benchmark-verify.mts <gateDir> <finalDir>");
  process.exit(2);
}
const read = (f: string) => fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
const plan = JSON.parse(fs.readFileSync(path.join(planDir, "execution-manifest.json"), "utf8")) as { calls: { id: string; model: string; kind: string; arm: string | null; scene: number; cast: string[]; ratio: string; inputs: number }[] };
const state = JSON.parse(fs.readFileSync(path.join(finalDir, fs.existsSync(path.join(finalDir, "state-resume.json")) ? "state-resume.json" : "state-final.json"), "utf8")) as { bible: { version: number }; storyboard: { version: number }; sheets: Record<string, string>; drafts: Record<string, string> };
const gate = read(path.join(gateDir, "ledger.jsonl")).filter((e) => e.kind === "image");
const results = read(path.join(finalDir, "results.jsonl"));

let fails = 0;
const findings: string[] = [];
const ok = (c: boolean, m: string) => {
  if (!c) {
    fails++;
    findings.push(m);
  }
};
const NAMES: Record<string, string> = { pip: "Pip", moss: "Moss", wren: "Wren" };
const rows: string[] = [];
for (const c of plan.calls) {
  const g = gate.findLast((e) => e.callId === c.id);
  const r = results.findLast((e) => e.id === c.id);
  if (!g || !r) {
    rows.push(`${c.id}: not run`);
    continue;
  }
  const prompt = fs.readFileSync(path.join(gateDir, "prompts", `${c.id}.txt`), "utf8");
  ok(g.status === 200 && r.httpStatus === 200, `${c.id}: HTTP ${r.httpStatus} / provider ${g.status}`);
  ok(g.model === c.model && r.meta?.model === c.model, `${c.id}: model ${g.model} (planned ${c.model})`);
  ok(g.imageConfig?.aspectRatio === c.ratio, `${c.id}: ratio ${g.imageConfig?.aspectRatio} (planned ${c.ratio})`);
  ok(c.kind === "final" ? g.imageConfig?.imageSize === "4K" : g.imageConfig?.imageSize === undefined, `${c.id}: imageSize ${g.imageConfig?.imageSize ?? "(none)"}`);
  ok(g.inputs.length === c.inputs, `${c.id}: ${g.inputs.length} input pictures (planned ${c.inputs})`);
  const expected = new Set([...c.cast.map((id) => state.sheets[id]), ...(c.kind === "final" ? [state.drafts[c.scene]] : [])]);
  const used = new Set<string>(r.meta?.referenceIds ?? []);
  ok(used.size === expected.size && [...used].every((u) => expected.has(u)), `${c.id}: references ${[...used].join(", ")} (expected ${[...expected].join(", ")})`);
  if (c.arm === "legacy") {
    ok(!r.meta?.bible && !r.meta?.direction, `${c.id}: the legacy arm carries a Bible or direction`);
    for (const id of c.cast) ok(prompt.includes(LOOKS_V4[id].look), `${c.id}: the legacy words for ${id} are missing`);
  } else {
    ok(r.meta?.bible?.version === state.bible.version, `${c.id}: Bible v${r.meta?.bible?.version} (expected v${state.bible.version})`);
    ok(r.meta?.direction?.version === state.storyboard.version, `${c.id}: storyboard v${r.meta?.direction?.version} (expected v${state.storyboard.version})`);
    const hasPip = c.cast.includes("pip");
    ok(hasPip === prompt.includes(PIP_V4.scarfRule), `${c.id}: Pip's scarf rule ${hasPip ? "missing" : "present without Pip"}`);
    ok(hasPip === prompt.includes("V-shaped notch"), `${c.id}: Pip's notch ${hasPip ? "missing" : "present without Pip"}`);
    for (const id of Object.keys(NAMES).filter((id) => !c.cast.includes(id))) ok(!prompt.includes(`[${id}]`), `${c.id}: [${id}] appears though not in the picture`);
    ok(!prompt.includes("Pip is always smaller than Moss") || (c.cast.includes("pip") && c.cast.includes("moss")), `${c.id}: the Pip+Moss rule without both`);
  }
  ok(!/three cream (bands|stripes)/.test(prompt), `${c.id}: a superseded three-band wording was sent`);
  rows.push(`${c.id}: ${g.model} ${g.imageConfig?.aspectRatio}${g.imageConfig?.imageSize ? " " + g.imageConfig.imageSize : ""} · inputs ${g.inputs.length} · refs ${used.size} · ${r.meta?.width}×${r.meta?.height} · ${c.arm === "legacy" ? "legacy" : `Bible v${r.meta?.bible?.version} / storyboard v${r.meta?.direction?.version}`} · ~$${g.estimatedUsd}`);
}
console.log(rows.join("\n"));
console.log(findings.length ? `\n${fails} finding(s):\n- ${findings.join("\n- ")}` : "\nALL CHECKS PASSED");
process.exit(fails ? 1 : 0);
