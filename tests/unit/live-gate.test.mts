// The live benchmark gate (tests/staging/live-gate.mjs), offline: caps, and
// the per-slot payload checks added for Phase 1D.2 (an exact imageSize and
// number of input pictures). Nothing is forwarded: every request here is
// refused before it would leave the machine. Loopback only.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let fails = 0;
const ok = (c: boolean, m: string, detail = "") => {
  console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : ""));
  if (!c) fails++;
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-gate-"));
const port = 4500 + Math.floor(Math.random() * 90);
const gate = spawn(process.execPath, [path.resolve("tests/staging/live-gate.mjs")], {
  env: { ...({} as NodeJS.ProcessEnv), PATH: process.env.PATH ?? "", PW_GATE_PORT: String(port), PW_GATE_DIR: dir, PW_GATE_MAX_CALLS: "1", PW_GATE_MAX_USD: "0.20", PW_GATE_UPSTREAM: "mock" },
  stdio: "ignore",
});
const G = `http://127.0.0.1:${port}`;
for (let i = 0; i < 50; i++) {
  try {
    await fetch(`${G}/__gate/state`);
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 100));
  }
}
const post = async (p: string, body: unknown) => {
  const r = await fetch(`${G}${p}`, { method: "POST", body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};
const state = async () => (await (await fetch(`${G}/__gate/state`)).json()) as { closed: boolean; calls: number; refused: number; armed: unknown };
const PRO = "gemini-3-pro-image";
const call = (imageSize: string | undefined, pictures: number) =>
  post(`/aiplatform.googleapis.com/v1/projects/x/locations/global/publishers/google/models/${PRO}:generateContent`, {
    contents: [{ parts: [{ text: "x" }, ...Array.from({ length: pictures }, () => ({ inlineData: { mimeType: "image/png", data: "AAAA" } }))] }],
    generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "3:2", ...(imageSize ? { imageSize } : {}) } },
  });

try {
  ok((await post("/__gate/arm", { callId: "a", model: PRO, upperUsd: 0.3 })).status === 409, "a Pro 4K upper bound ($0.30) can't be armed under a $0.20 cap");
  ok((await post("/__gate/arm", { callId: "a", model: PRO, upperUsd: 0.17, imageSize: "8K" })).status === 400, "an unknown imageSize can't be armed");
  ok((await call("2K", 1)).status === 403, "nothing armed: refused");
  ok((await post("/__gate/arm", { callId: "a", model: PRO, upperUsd: 0.17, imageSize: "2K", inputs: 1 })).status === 200, "a 2K slot with one input picture is armed");
  const four = await call("4K", 1);
  const s1 = await state();
  ok(four.status === 403 && /imageSize 4K is not the armed 2K/.test(JSON.stringify(four.body)) && s1.calls === 0 && s1.closed && s1.armed === null, "a 4K payload in a 2K slot: refused unsent, the gate closes", JSON.stringify(s1));
  ok((await post("/__gate/arm", { callId: "b", model: PRO, upperUsd: 0.17, imageSize: "2K" })).status === 409, "after a mismatch nothing can be armed again");
} finally {
  gate.kill();
}

// a second gate: the wrong number of pictures, and a payload with no size at all
const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "pw-gate-"));
const gate2 = spawn(process.execPath, [path.resolve("tests/staging/live-gate.mjs")], {
  env: { ...({} as NodeJS.ProcessEnv), PATH: process.env.PATH ?? "", PW_GATE_PORT: String(port + 1), PW_GATE_DIR: dir2, PW_GATE_MAX_CALLS: "1", PW_GATE_MAX_USD: "0.20", PW_GATE_UPSTREAM: "mock" },
  stdio: "ignore",
});
const G2 = `http://127.0.0.1:${port + 1}`;
for (let i = 0; i < 50; i++) {
  try {
    await fetch(`${G2}/__gate/state`);
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 100));
  }
}
try {
  const arm = await fetch(`${G2}/__gate/arm`, { method: "POST", body: JSON.stringify({ callId: "c", model: PRO, upperUsd: 0.17, imageSize: "2K", inputs: 1 }) });
  ok(arm.status === 200, "second gate armed");
  const r = await fetch(`${G2}/aiplatform.googleapis.com/v1/projects/x/locations/global/publishers/google/models/${PRO}:generateContent`, { method: "POST", body: JSON.stringify({ contents: [{ parts: [{ text: "x" }] }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "3:2", imageSize: "2K" } } }) });
  const s = (await (await fetch(`${G2}/__gate/state`)).json()) as { closed: boolean; calls: number };
  ok(r.status === 403 && s.calls === 0 && s.closed, "no input picture where one was armed: refused unsent, the gate closes");
} finally {
  gate2.kill();
}
// a third gate in close-on-429 mode, in front of a fake upstream (the mock port) that answers 429 with Retry-After
const http = await import("node:http");
const fake = http.createServer((_req, res) => {
  res.writeHead(429, { "content-type": "application/json", "retry-after": "7" });
  res.end(JSON.stringify({ error: { code: 429, message: "Resource exhausted. Please try again later." } }));
});
const fakeUp = await new Promise<boolean>((resolve) => fake.once("error", () => resolve(false)).listen(4599, "127.0.0.1", () => resolve(true)));
if (!fakeUp) console.log("SKIP close-on-429: port 4599 is in use (a staging mock is running)");
else {
  const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), "pw-gate-"));
  const gate3 = spawn(process.execPath, [path.resolve("tests/staging/live-gate.mjs")], {
    env: { ...({} as NodeJS.ProcessEnv), PATH: process.env.PATH ?? "", PW_GATE_PORT: String(port + 2), PW_GATE_DIR: dir3, PW_GATE_MAX_CALLS: "3", PW_GATE_MAX_USD: "0.20", PW_GATE_UPSTREAM: "mock", PW_GATE_CLOSE_ON_429: "1" },
    stdio: "ignore",
  });
  const G3 = `http://127.0.0.1:${port + 2}`;
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`${G3}/__gate/state`);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  try {
    await fetch(`${G3}/__gate/arm`, { method: "POST", body: JSON.stringify({ callId: "f", model: "gemini-2.5-flash-image", upperUsd: 0.045, inputs: 0 }) });
    const r = await fetch(`${G3}/aiplatform.googleapis.com/v1/projects/x/locations/global/publishers/google/models/gemini-2.5-flash-image:generateContent`, { method: "POST", body: JSON.stringify({ contents: [{ parts: [{ text: "x" }] }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "1:1" } } }) });
    const s3 = (await (await fetch(`${G3}/__gate/state`)).json()) as { closed: boolean; calls: number; lastRetryAfter: string | null };
    ok(r.status === 429 && s3.calls === 1 && s3.closed && s3.lastRetryAfter === "7", "close-on-429: the provider's 429 is passed on, counted as an attempt, its Retry-After recorded, and the gate closes", JSON.stringify(s3));
    const again = await fetch(`${G3}/__gate/arm`, { method: "POST", body: JSON.stringify({ callId: "g", model: "gemini-2.5-flash-image", upperUsd: 0.045 }) });
    ok(again.status === 409, "after a 429 nothing more can be armed");
  } finally {
    gate3.kill();
    fake.close();
  }
}

const ledger = fs.readFileSync(path.join(dir, "ledger.jsonl"), "utf8");
ok(/payload mismatch/.test(ledger) && !/"kind":"image"/.test(ledger), "the ledger records the refusal and no forwarded image call");
fs.rmSync(dir, { recursive: true, force: true });
fs.rmSync(dir2, { recursive: true, force: true });

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
