// Pagewright LIVE BENCHMARK gate. A loopback-only forwarding process that
// stands in for the mock provider (PW_MOCK_ORIGIN) during a paid benchmark
// that the owner has authorized. The staging Next server keeps its egress
// guard, so its only way out is through here.
//
// Rules (fail closed):
//  * Only two upstream hosts: oauth2.googleapis.com (token exchange, not
//    billed; capped) and aiplatform.googleapis.com.
//  * A Vertex request is forwarded only if it is an image generateContent
//    (responseModalities IMAGE), for the model the runner armed, while a
//    slot is armed. Each slot lets exactly ONE request through. The
//    provider SDK's automatic 429 retry, any second attempt, a text or TTS
//    call, and any other host all get 403 and never leave the machine.
//  * Hard caps: PW_GATE_MAX_CALLS forwarded image requests, and
//    PW_GATE_MAX_USD in conservative upper-bound projections. A slot is
//    refused if arming it would pass either cap.
//  * Every forwarded attempt, failed ones included, is written to
//    PW_GATE_DIR/ledger.jsonl. The ledger holds no headers, no credentials
//    and no base64 data, only usage metadata, timing and hashes.
//    The original image bytes are saved unchanged to PW_GATE_DIR/originals/,
//    and the prompt text sent to PW_GATE_DIR/prompts/.
//  * PW_GATE_UPSTREAM=mock forwards to the local mock (127.0.0.1:4599)
//    instead of Google: a free rehearsal of the full path.
//
//  * A slot may also require the payload's exact imageConfig.imageSize and
//    number of input images (arm with imageSize / inputs). A request that
//    doesn't match is refused before it leaves the machine, and the gate
//    closes: nothing more can be sent.
//
// Control (loopback): GET /__gate/state · POST /__gate/arm {callId, model, upperUsd[, imageSize, inputs]}
//                     POST /__gate/disarm · POST /__gate/close (no more slots, ever)
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const port = Number(process.env.PW_GATE_PORT || 4598);
const DIR = process.env.PW_GATE_DIR || "";
const MAX_CALLS = Number(process.env.PW_GATE_MAX_CALLS || 0);
const MAX_USD = Number(process.env.PW_GATE_MAX_USD || 0);
const MAX_TOKENS = 12;
const MOCK = process.env.PW_GATE_UPSTREAM === "mock";
// PW_GATE_CLOSE_ON_429=1: the first 429 from the provider closes the gate at once (nothing more can be armed or sent).
const CLOSE_ON_429 = process.env.PW_GATE_CLOSE_ON_429 === "1";
const MODELS = new Set(["gemini-2.5-flash-image", "gemini-3-pro-image"]);
if (!DIR || !MAX_CALLS || !MAX_USD) {
  console.error("live gate: PW_GATE_DIR, PW_GATE_MAX_CALLS and PW_GATE_MAX_USD are required");
  process.exit(2);
}
for (const d of ["originals", "prompts"]) fs.mkdirSync(path.join(DIR, d), { recursive: true });

// Published Vertex list prices, USD per 1M tokens (checked 2026-12-18). The
// estimate in the ledger comes from the usage Google reports. It is not
// billing; billing is confirmed only in the Google Cloud console.
const PRICE = {
  "gemini-2.5-flash-image": { input: 0.3, imageOut: 30, textOut: 2.5 },
  "gemini-3-pro-image": { input: 2, imageOut: 120, textOut: 12 },
};

const state = { armed: null, closed: false, calls: 0, projectedUsd: 0, estimatedUsd: 0, tokens: 0, refused: 0, log: [] };
const ledger = (entry) => fs.appendFileSync(path.join(DIR, "ledger.jsonl"), JSON.stringify({ t: new Date().toISOString(), upstream: MOCK ? "mock" : "google", ...entry }) + "\n");
const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const refuse = (res, why, host) => {
  state.refused++;
  ledger({ kind: "refused", host, why });
  json(res, 403, { error: { code: 403, status: "PERMISSION_DENIED", message: `pw live gate: ${why}` } });
};
const readBody = (req) => new Promise((resolve) => {
  const parts = [];
  req.on("data", (d) => parts.push(d)).on("end", () => resolve(Buffer.concat(parts)));
});
const sha = (b) => createHash("sha256").update(b).digest("hex").slice(0, 16);

function forward(host, pathname, method, headers, body) {
  const out = { ...headers };
  for (const h of ["host", "connection", "content-length", "x-pw-original-host", "accept-encoding", "transfer-encoding"]) delete out[h];
  out["accept-encoding"] = "identity";
  if (body.length) out["content-length"] = String(body.length);
  return new Promise((resolve, reject) => {
    const opts = MOCK
      ? { protocol: "http:", hostname: "127.0.0.1", port: 4599, path: `/${host}${pathname}`, method, headers: { ...out, "x-pw-original-host": host } }
      : { protocol: "https:", hostname: host, port: 443, path: pathname, method, headers: out };
    const req = (MOCK ? http : https).request(opts, (res) => {
      const parts = [];
      res.on("data", (d) => parts.push(d)).on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
    });
    req.setTimeout(240_000, () => req.destroy(new Error("upstream timeout")));
    req.on("error", reject);
    req.end(body);
  });
}

function costOf(model, usage) {
  const p = PRICE[model];
  if (!p || !usage) return null;
  const details = usage.candidatesTokensDetails ?? [];
  const imageOut = details.filter((d) => d.modality === "IMAGE").reduce((s, d) => s + (d.tokenCount ?? 0), 0);
  const allOut = (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0);
  // When Google gives no modality split, every output token is priced as image (the dearer rate): an upper estimate.
  const image = details.length ? imageOut : usage.candidatesTokenCount ?? 0;
  const text = Math.max(0, allOut - image);
  return Number((((usage.promptTokenCount ?? 0) * p.input + image * p.imageOut + text * p.textOut) / 1e6).toFixed(6));
}

const server = http.createServer(async (req, res) => {
  const body = await readBody(req);
  const [, host = "", ...rest] = (req.url || "/").split("/");
  const pathname = "/" + rest.join("/");

  if (host === "__gate") {
    if (pathname === "/state") return json(res, 200, { armed: state.armed, closed: state.closed, calls: state.calls, maxCalls: MAX_CALLS, projectedUsd: Number(state.projectedUsd.toFixed(4)), maxUsd: MAX_USD, estimatedUsd: Number(state.estimatedUsd.toFixed(6)), tokens: state.tokens, refused: state.refused, upstream: MOCK ? "mock" : "google", lastRetryAfter: state.lastRetryAfter ?? null, closeOn429: CLOSE_ON_429, log: state.log });
    if (pathname === "/close") {
      state.closed = true;
      state.armed = null;
      ledger({ kind: "closed" });
      return json(res, 200, { closed: true });
    }
    if (pathname === "/disarm") {
      if (state.armed) ledger({ kind: "disarmed-unused", callId: state.armed.callId });
      state.armed = null;
      return json(res, 200, { ok: true });
    }
    if (pathname === "/arm") {
      let a = {};
      try { a = JSON.parse(body.toString("utf8") || "{}"); } catch {}
      const upper = Number(a.upperUsd);
      if (state.closed) return json(res, 409, { error: "gate closed" });
      if (state.armed) return json(res, 409, { error: "a slot is already armed" });
      if (!MODELS.has(a.model) || !/^[A-Za-z0-9_-]{1,40}$/.test(String(a.callId)) || !(upper > 0)) return json(res, 400, { error: "callId, an image model and upperUsd are required" });
      if (state.calls + 1 > MAX_CALLS) return json(res, 409, { error: `call cap reached (${state.calls}/${MAX_CALLS})` });
      if (state.projectedUsd + upper > MAX_USD + 1e-9) return json(res, 409, { error: `budget: projected $${(state.projectedUsd + upper).toFixed(3)} would exceed $${MAX_USD}` });
      if (a.imageSize !== undefined && !["1K", "2K", "4K"].includes(a.imageSize)) return json(res, 400, { error: "imageSize must be 1K, 2K or 4K" });
      if (a.inputs !== undefined && !(Number.isInteger(a.inputs) && a.inputs >= 0 && a.inputs <= 14)) return json(res, 400, { error: "inputs must be a whole number" });
      state.armed = { callId: String(a.callId), model: a.model, upperUsd: upper, ...(a.imageSize ? { imageSize: a.imageSize } : {}), ...(a.inputs !== undefined ? { inputs: a.inputs } : {}) };
      ledger({ kind: "armed", ...state.armed });
      return json(res, 200, { armed: state.armed });
    }
    return json(res, 404, {});
  }

  if (host === "oauth2.googleapis.com" && pathname.startsWith("/token")) {
    if (state.tokens >= MAX_TOKENS) return refuse(res, "token exchange cap reached", host);
    state.tokens++;
    try {
      const up = await forward(host, pathname, req.method, req.headers, body);
      ledger({ kind: "token", status: up.status });
      res.writeHead(up.status, { "content-type": up.headers["content-type"] ?? "application/json" });
      return res.end(up.body);
    } catch (err) {
      ledger({ kind: "token", status: 0, error: String(err.message).slice(0, 200) });
      return json(res, 502, { error: "token exchange failed" });
    }
  }

  if (!/^([a-z0-9-]+-)?aiplatform\.googleapis\.com$/.test(host)) return refuse(res, `host not allowed: ${host}`, host);
  const m = /\/models\/([^/:]+):generateContent$/.exec(pathname.split("?")[0]);
  if (!m) return refuse(res, "only generateContent is allowed", host);
  let request = {};
  try { request = JSON.parse(body.toString("utf8") || "{}"); } catch {}
  const modalities = JSON.stringify(request.generationConfig?.responseModalities ?? []);
  if (!modalities.includes("IMAGE")) return refuse(res, "only image generation is allowed (no text calls)", host);
  const slot = state.armed;
  if (!slot) return refuse(res, "no armed slot (automatic retries and unplanned calls are refused)", host);
  if (m[1] !== slot.model) return refuse(res, `model ${m[1]} is not the armed ${slot.model}`, host);
  // The payload must be what was armed (size, input pictures): otherwise refused unsent, and the gate closes.
  const asked = request.generationConfig?.imageConfig?.imageSize;
  const given = (request.contents ?? []).flatMap((c) => (typeof c === "string" ? [] : c.parts ?? [])).filter((p) => p.inlineData).length;
  const mismatch = slot.imageSize && asked !== slot.imageSize ? `imageSize ${asked ?? "(none)"} is not the armed ${slot.imageSize}` : slot.inputs !== undefined && given !== slot.inputs ? `${given} input pictures, armed for ${slot.inputs}` : null;
  if (mismatch) {
    state.armed = null;
    state.closed = true;
    ledger({ kind: "closed", why: `payload mismatch: ${mismatch}` });
    return refuse(res, `payload mismatch: ${mismatch}`, host);
  }
  // The slot is used up now, before anything is sent: exactly one attempt.
  state.armed = null;
  state.calls++;
  state.projectedUsd += slot.upperUsd;

  const parts = (request.contents ?? []).flatMap((c) => (typeof c === "string" ? [{ text: c }] : c.parts ?? []));
  const prompt = parts.map((p) => p.text ?? "").filter(Boolean).join("\n");
  const inputs = parts.filter((p) => p.inlineData).map((p) => ({ mimeType: p.inlineData.mimeType, bytes: Buffer.from(p.inlineData.data, "base64").length, sha: sha(Buffer.from(p.inlineData.data, "base64")) }));
  fs.writeFileSync(path.join(DIR, "prompts", `${slot.callId}.txt`), prompt + "\n");
  const started = Date.now();
  let up;
  try {
    up = await forward(host, pathname, req.method, req.headers, body);
  } catch (err) {
    const entry = { kind: "image", callId: slot.callId, model: slot.model, status: 0, ms: Date.now() - started, error: String(err.message).slice(0, 200), inputs, imageConfig: request.generationConfig?.imageConfig ?? null };
    ledger(entry);
    state.log.push(entry);
    return json(res, 502, { error: { code: 502, message: "pw live gate: upstream unreachable" } });
  }
  const ms = Date.now() - started;
  let answer = {};
  try { answer = JSON.parse(up.body.toString("utf8")); } catch {}
  const cand = answer.candidates?.[0];
  const imgs = (cand?.content?.parts ?? []).filter((p) => p.inlineData?.data);
  const saved = imgs.map((p, k) => {
    const bytes = Buffer.from(p.inlineData.data, "base64");
    const ext = /png/.test(p.inlineData.mimeType) ? "png" : /jpe?g/.test(p.inlineData.mimeType) ? "jpg" : /webp/.test(p.inlineData.mimeType) ? "webp" : "bin";
    const file = `${slot.callId}${k ? `-${k}` : ""}.${ext}`;
    fs.writeFileSync(path.join(DIR, "originals", file), bytes);
    return { file, mimeType: p.inlineData.mimeType, bytes: bytes.length, sha: sha(bytes) };
  });
  const usage = answer.usageMetadata ?? null;
  const est = up.status === 200 ? costOf(slot.model, usage) : null;
  if (est !== null) state.estimatedUsd += est;
  const entry = {
    kind: "image",
    callId: slot.callId,
    model: slot.model,
    modelVersion: answer.modelVersion ?? null,
    status: up.status,
    ms,
    finishReason: cand?.finishReason ?? null,
    images: saved,
    textParts: (cand?.content?.parts ?? []).filter((p) => p.text).map((p) => String(p.text).slice(0, 300)),
    usage,
    estimatedUsd: est,
    upperUsd: slot.upperUsd,
    inputs,
    imageConfig: request.generationConfig?.imageConfig ?? null,
    promptSha: sha(Buffer.from(prompt)),
    error: up.status === 200 ? undefined : String(answer.error?.message ?? up.body.toString("utf8")).slice(0, 300),
    // The provider's own wait, when it gives one (seconds or an HTTP date), for the runner to respect.
    retryAfter: up.headers["retry-after"] ?? null,
  };
  ledger(entry);
  state.lastRetryAfter = entry.retryAfter;
  if (up.status === 429 && CLOSE_ON_429) {
    state.closed = true;
    state.armed = null;
    ledger({ kind: "closed", why: `provider 429 on ${slot.callId} (close-on-429)` });
  }
  state.log.push({ callId: entry.callId, status: entry.status, ms, estimatedUsd: est, images: saved.length });
  res.writeHead(up.status, { "content-type": "application/json" });
  res.end(up.body);
});
server.listen(port, "127.0.0.1", () => console.log(`pw live gate on http://127.0.0.1:${port} → ${MOCK ? "local mock" : "Google"} · max ${MAX_CALLS} image calls · max $${MAX_USD} projected`));
