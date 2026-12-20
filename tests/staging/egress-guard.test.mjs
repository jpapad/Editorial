// Negative-control tests for the staging egress guard (egress-guard.cjs) and
// the provider mock (mock-providers.mjs). Real network code is exercised
// (node:net, node:tls, node:https, global fetch, DNS, @google/genai,
// google-auth-library, @anthropic-ai/sdk); no request can leave the machine
// because the guard is loaded first.
//
//   node tests/staging/egress-guard.test.mjs
//
// It starts the mock on a free loopback port and re-runs itself under the
// guard. Optional: PW_LOOPBACK_URL=http://127.0.0.1:NNNN/… must stay reachable.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

const here = path.dirname(fileURLToPath(import.meta.url));
const GUARD = path.join(here, "egress-guard.cjs");

if (!process.env.PW_GUARD_CHILD) {
  // ---- parent: start the mock, run the checks in a guarded child, with a hard bound.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pw-egress-"));
  const log = path.join(tmp, "egress.jsonl");
  const port = 4600 + Math.floor(Math.random() * 300);
  const mockProc = spawn(process.execPath, [path.join(here, "mock-providers.mjs"), String(port)], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((r) => mockProc.stdout.once("data", r));
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, PW_GUARD_CHILD: "1", NODE_OPTIONS: `--require ${GUARD}`, PW_EGRESS_LOG: log, PW_MOCK_ORIGIN: `http://127.0.0.1:${port}`, GOOGLE_APPLICATION_CREDENTIALS: "", HTTPS_PROXY: "", HTTP_PROXY: "" },
  });
  const killer = setTimeout(() => { console.log("FAIL watchdog: guarded checks exceeded 90 s"); child.kill("SIGKILL"); }, 90_000);
  const code = await new Promise((r) => child.on("exit", (c) => r(c ?? 1)));
  clearTimeout(killer);
  mockProc.kill();
  const lines = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  const kinds = lines.reduce((m, l) => ((m[l.kind] = (m[l.kind] || 0) + 1), m), {});
  console.log(`egress log: ${lines.length} entries ${JSON.stringify(kinds)}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(code);
}

// ---- child: runs with the guard preloaded
let failures = 0;
let passes = 0;
const check = (cond, name, detail = "") => {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (cond) passes++;
  else failures++;
};
const bounded = (p, ms = 8000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout ${ms} ms`)), ms))]);
const outcome = async (fn) => {
  try {
    return { ok: true, value: await bounded(fn()) };
  } catch (e) {
    return { ok: false, err: e, msg: `${e.code ?? e.cause?.code ?? ""} ${e.message}`.trim() };
  }
};
const blocked = (r) => !r.ok && /EPWBLOCKED|ENOTFOUND|egress guard/.test(`${r.msg} ${r.err?.cause?.message ?? ""}`);

const net = await import("node:net");
const tls = await import("node:tls");
const https = await import("node:https");
const dns = await import("node:dns");
const MOCK = process.env.PW_MOCK_ORIGIN;

check(globalThis.__pwEgressGuard === true, "guard is preloaded (NODE_OPTIONS --require)");

const sock = (connect) => new Promise((resolve, reject) => {
  const s = connect();
  s.once("connect", () => { s.destroy(); resolve("connected"); });
  s.once("secureConnect", () => { s.destroy(); resolve("connected"); });
  s.once("error", reject);
});

// Negative controls: none of these may leave the machine.
let r = await outcome(() => fetch("https://example.com/"));
check(blocked(r), "global fetch → https://example.com is blocked", r.msg);
r = await outcome(() => fetch("http://192.168.1.1/"));
check(blocked(r), "global fetch → LAN router address is blocked", r.msg);
r = await outcome(() => new Promise((res, rej) => https.get("https://api.github.com/", (x) => res(x.statusCode)).on("error", rej)));
check(blocked(r), "https.get → api.github.com is blocked", r.msg);
r = await outcome(() => sock(() => net.connect(443, "1.1.1.1")));
check(blocked(r), "net.connect → 1.1.1.1:443 is blocked", r.msg);
r = await outcome(() => sock(() => net.createConnection({ host: "2001:4860:4860::8888", port: 443 })));
check(blocked(r), "net.createConnection → public IPv6 is blocked", r.msg);
r = await outcome(() => sock(() => tls.connect({ host: "8.8.8.8", port: 443, servername: "dns.google" })));
check(blocked(r), "tls.connect → 8.8.8.8:443 is blocked", r.msg);
r = await outcome(() => sock(() => net.connect({ host: "192.168.1.72", port: 22 })));
check(blocked(r), "net.connect → this Mac's own LAN address is blocked", r.msg);
r = await outcome(() => sock(() => net.connect({ host: "169.254.169.254", port: 80 })));
check(blocked(r), "net.connect → cloud metadata server 169.254.169.254 is blocked", r.msg);
r = await outcome(() => new Promise((res, rej) => dns.lookup("www.google.com", (e, a) => (e ? rej(e) : res(a)))));
check(blocked(r), "dns.lookup www.google.com fails", r.msg);
r = await outcome(() => dns.promises.lookup("api.stripe.com"));
check(blocked(r), "dns.promises.lookup api.stripe.com fails", r.msg);
r = await outcome(() => fetch("https://fonts.googleapis.com/css2?family=Inter"));
check(blocked(r), "Google Fonts (next/font) download is blocked", r.msg);

// Loopback still works (the mock itself, and optionally the staging API).
r = await outcome(() => fetch(`${MOCK}/__mock/calls`).then((x) => x.status));
check(r.ok && r.value === 200, "loopback fetch to the mock still works", r.msg ?? r.value);
if (process.env.PW_LOOPBACK_URL) {
  r = await outcome(() => fetch(process.env.PW_LOOPBACK_URL).then((x) => x.status));
  check(r.ok && r.value < 500, "loopback fetch to the staging API still works", r.msg ?? `HTTP ${r.value}`);
}

// Providers are rewritten to the mock — never reach the internet.
await fetch(`${MOCK}/__mock/reset`, { method: "POST" });
r = await outcome(() => fetch("https://api.stripe.com/v1/charges", { method: "POST", body: "amount=1" }).then((x) => x.status));
check(r.ok && r.value === 418, "Stripe API call is answered by the mock with a refusal (418), not Stripe", r.msg ?? r.value);
r = await outcome(() => fetch("https://api.openai.com/v1/images/generations", { method: "POST", body: "{}" }).then((x) => x.status));
check(r.ok && r.value === 418, "OpenAI API call is refused by the mock (418)", r.msg ?? r.value);
r = await outcome(() => fetch("https://fal.run/fal-ai/flux", { method: "POST", body: "{}" }).then((x) => x.status));
check(r.ok && r.value === 418, "Fal API call is refused by the mock (418)", r.msg ?? r.value);

const { default: Anthropic } = await import("@anthropic-ai/sdk");
r = await outcome(() => new Anthropic({ apiKey: "pw-staging-not-a-key", maxRetries: 0 }).messages.create({ model: "claude-x", max_tokens: 5, messages: [{ role: "user", content: "hi" }] }));
check(!r.ok && /418/.test(r.msg), "Anthropic SDK request is refused by the mock (418)", r.msg?.slice(0, 80));

// Real Google SDK path with a throwaway service account → token + generateContent served by the mock.
const crypto = await import("node:crypto");
const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const fakeSa = { type: "service_account", project_id: "pw-staging-mock", private_key_id: "mock", private_key: privateKey, client_email: "mock@pw-staging-mock.iam.gserviceaccount.com", client_id: "0", token_uri: "https://oauth2.googleapis.com/token" };
const { GoogleGenAI } = await import("@google/genai");
const ai = new GoogleGenAI({ vertexai: true, project: "pw-staging-mock", location: "global", googleAuthOptions: { credentials: fakeSa, scopes: ["https://www.googleapis.com/auth/cloud-platform"] } });
r = await outcome(() => ai.models.generateContent({ model: "gemini-2.5-flash-image", contents: "a red ball", config: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "3:2" } } }), 15000);
const part = r.ok ? r.value.candidates?.[0]?.content?.parts?.find((p) => p.inlineData) : null;
check(Boolean(part?.inlineData?.data), "@google/genai (Vertex) image request is served by the mock", r.msg ?? "inline PNG returned");
let calls = await (await fetch(`${MOCK}/__mock/calls`)).json();
check(calls.token >= 1 && calls.generateImage === 1, "google-auth-library token exchange went to the mock, 1 image counted", `token=${calls.token} image=${calls.generateImage}`);

// Implicit credential discovery (ADC) cannot find or fetch credentials.
const { GoogleAuth } = await import("google-auth-library");
r = await outcome(() => new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] }).getAccessToken(), 15000);
check(!r.ok, "GoogleAuth without explicit credentials (ADC / metadata server) fails closed", r.msg?.slice(0, 90));

// Failure mode: a provider error surfaces as an error (the routes refund on it).
await fetch(`${MOCK}/__mock/mode`, { method: "POST", body: JSON.stringify({ mode: "fail500" }) });
r = await outcome(() => ai.models.generateContent({ model: "gemini-2.5-flash-image", contents: "x", config: { responseModalities: ["IMAGE"] } }), 15000);
check(!r.ok, "mock failure mode makes the SDK call fail", r.msg?.slice(0, 60));
calls = await (await fetch(`${MOCK}/__mock/calls`)).json();
check(calls.unexpected === 4 && Object.keys(calls.unexpectedHosts).sort().join() === "api.anthropic.com,api.openai.com,api.stripe.com,fal.run", "the mock counted exactly the 4 refused provider calls", JSON.stringify(calls.unexpectedHosts));

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
