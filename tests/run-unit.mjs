// Runs every tests/unit/*.test.mts with tsx. Each file prints PASS/FAIL
// lines and exits non-zero on failure. No server needed.
//
// Every file runs behind the outbound-network guard (tests/staging/egress-guard.cjs):
// only loopback connections are allowed, so a unit test can never reach a real
// (paid) provider, even by mistake. A blocked attempt fails the run.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "tests", "unit");
const only = process.argv.slice(2);
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".test.mts") && (only.length === 0 || only.some((o) => f.includes(o)))).sort();
// tsx's own JS entry, run with this Node: node_modules/.bin/tsx is a shell script Windows can't spawn.
const tsx = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");

const guard = path.join(root, "tests", "staging", "egress-guard.cjs");
const egressLog = path.join(os.tmpdir(), `pw-unit-egress-${process.pid}.jsonl`);
const env = { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${JSON.stringify(guard)}`.trim(), PW_EGRESS_LOG: egressLog, PW_MOCK_ORIGIN: "" };

const failed = [];
for (const f of files) {
  console.log(`\n── unit/${f}`);
  const r = spawnSync(process.execPath, [tsx, "--tsconfig", path.join(root, "tsconfig.json"), path.join(dir, f)], { stdio: "inherit", cwd: root, env });
  if (r.status !== 0) failed.push(f);
}
const entries = fs.existsSync(egressLog) ? fs.readFileSync(egressLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
fs.rmSync(egressLog, { force: true });
const loaded = entries.filter((e) => e.kind === "guard-loaded").length;
const blocked = entries.filter((e) => e.kind !== "guard-loaded");
console.log(`\nnetwork guard: loaded in ${loaded} processes · outbound attempts blocked: ${blocked.length}${blocked.length ? ` (${[...new Set(blocked.map((e) => `${e.kind} ${e.host}`))].join(", ")})` : ""}`);
console.log(`unit: ${files.length - failed.length}/${files.length} files passed${failed.length ? ` — failed: ${failed.join(", ")}` : ""}`);
process.exit(failed.length || blocked.length || loaded === 0 ? 1 : 0);
