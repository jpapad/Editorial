// Local mock of the external providers for Pagewright STAGING tests.
// Listens on 127.0.0.1 only. The egress guard (egress-guard.cjs) rewrites
// provider requests to  http://127.0.0.1:PORT/<original-host>/<path>.
//
//   node tests/staging/mock-providers.mjs [port]      (default 4599)
//
// Implements: Google OAuth token (service-account JWT exchange) and Vertex
// `…:generateContent` (an image or a short text). Every other provider path
// gets HTTP 418 and is counted as "unexpected". No real provider is called.
//
// Control (loopback only):
//   GET  /__mock/calls  → counters
//   GET  /__mock/last   → the text of the last generateContent request (synthetic prompts only)
//                          and how many pictures went along with it (`images`)
//   POST /__mock/reset  → zero the counters, mode "ok"
//   POST /__mock/mode   {"mode":"ok"|"fail500"|"fail429"|"slow","slowMs":…}
//                       {"mode":"json","text":"{…}"} → text calls answer with that
//                       {…, "busyModels":["gemini-4-carbon"]} → those models answer 429
//                       exact (synthetic) JSON string; image calls are unchanged
import http from "node:http";
import zlib from "node:zlib";

const port = Number(process.argv[2] || process.env.PW_MOCK_PORT || 4599);

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** A synthetic w×h RGB PNG (soft gradient with a circle) — no real artwork. */
function syntheticPng(w, h, seed = 0) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const dx = x - w / 2, dy = y - h / 2;
      const inside = dx * dx + dy * dy < (Math.min(w, h) / 3) ** 2;
      const i = row + 1 + x * 3;
      raw[i] = inside ? 230 : (x * 255) / w;
      raw[i + 1] = inside ? 120 + (seed % 100) : (y * 255) / h;
      raw[i + 2] = inside ? 60 : 200;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const SIDES = { "1:1": [1024, 1024], "3:2": [1248, 832], "2:3": [832, 1248], "4:3": [1184, 864], "3:4": [864, 1184], "16:9": [1344, 768], "9:16": [768, 1344] };

const state = { mode: "ok", slowMs: 3000, lastText: "", lastImages: 0, jsonText: "{}", busyModels: [] };
let calls;
const reset = () => {
  calls = { token: 0, generateImage: 0, generateText: 0, failedOnPurpose: 0, unexpected: 0, unexpectedHosts: {}, byHost: {}, models: [] };
  state.mode = "ok";
  state.busyModels = [];
};
reset();

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const readBody = (req) => new Promise((resolve) => {
  const parts = [];
  req.on("data", (d) => parts.push(d)).on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
});

const server = http.createServer(async (req, res) => {
  const body = await readBody(req);
  const [, host = "", ...rest] = (req.url || "/").split("/");
  const path = "/" + rest.join("/");
  if (host === "__mock") {
    if (path === "/calls") return json(res, 200, { ...calls, mode: state.mode });
    if (path === "/last") return json(res, 200, { text: state.lastText, images: state.lastImages });
    if (path === "/reset") { reset(); return json(res, 200, { ok: true }); }
    if (path === "/mode") {
      const b = JSON.parse(body || "{}");
      state.mode = b.mode || "ok";
      if (b.slowMs) state.slowMs = Number(b.slowMs);
      if (typeof b.text === "string") state.jsonText = b.text.slice(0, 20000);
      state.busyModels = Array.isArray(b.busyModels) ? b.busyModels.map(String) : [];
      return json(res, 200, { ok: true, mode: state.mode });
    }
    return json(res, 404, {});
  }
  calls.byHost[host] = (calls.byHost[host] || 0) + 1;

  if (host === "oauth2.googleapis.com" && path.startsWith("/token")) {
    calls.token++;
    return json(res, 200, { access_token: "pw-staging-mock-token", expires_in: 3600, token_type: "Bearer" });
  }
  if (/aiplatform\.googleapis\.com$/.test(host) && /:generateContent$/.test(path.split("?")[0])) {
    let request = {};
    try { request = JSON.parse(body || "{}"); } catch {}
    state.lastText = (request.contents ?? []).flatMap((c) => c.parts ?? []).map((p) => p.text ?? "").join("\n").slice(0, 20000);
    state.lastImages = (request.contents ?? []).flatMap((c) => c.parts ?? []).filter((p) => p.inlineData || p.fileData).length;
    const wantsImage = JSON.stringify(request.generationConfig?.responseModalities ?? request.config?.responseModalities ?? []).includes("IMAGE");
    const model = /\/models\/([^/:]+):generateContent/.exec(path)?.[1] ?? "";
    calls.models.push(model);
    if (state.busyModels.includes(model)) { calls.failedOnPurpose++; return json(res, 429, { error: { code: 429, message: "mock quota", status: "RESOURCE_EXHAUSTED" } }); }
    if (state.mode === "fail500") { calls.failedOnPurpose++; return json(res, 500, { error: { code: 500, message: "mock provider failure", status: "INTERNAL" } }); }
    if (state.mode === "fail429") { calls.failedOnPurpose++; return json(res, 429, { error: { code: 429, message: "mock quota", status: "RESOURCE_EXHAUSTED" } }); }
    if (state.mode === "slow") await new Promise((r) => setTimeout(r, state.slowMs));
    if (wantsImage) {
      calls.generateImage++;
      const ratio = request.generationConfig?.imageConfig?.aspectRatio ?? "1:1";
      const [w, h] = SIDES[ratio] ?? SIDES["1:1"];
      const png = syntheticPng(w, h, calls.generateImage);
      return json(res, 200, {
        candidates: [{ content: { role: "model", parts: [{ inlineData: { mimeType: "image/png", data: png.toString("base64") } }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 1290, totalTokenCount: 1390 },
      });
    }
    calls.generateText++;
    return json(res, 200, {
      candidates: [{ content: { role: "model", parts: [{ text: state.mode === "json" ? state.jsonText : "mock text" }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 },
    });
  }
  calls.unexpected++;
  calls.unexpectedHosts[host] = (calls.unexpectedHosts[host] || 0) + 1;
  return json(res, 418, { error: { message: `pw staging mock: ${host}${path.split("?")[0]} is not mocked — request refused` } });
});
server.listen(port, "127.0.0.1", () => console.log(`pw mock providers on http://127.0.0.1:${port}`));
