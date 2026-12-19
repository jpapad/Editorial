// Pagewright LOCAL STAGING outbound-network guard (fail closed).
//
// Preload it into every Node process of a staging run:
//   NODE_OPTIONS="--require /abs/path/tests/staging/egress-guard.cjs"
//
// 1. Socket layer (the backstop every client goes through: node:http/https,
//    node-fetch, gaxios, undici/global fetch, raw net/tls): a TCP connection
//    may only go to a loopback address (127.0.0.0/8, ::1, "localhost").
//    Anything else is destroyed with EPWBLOCKED before a packet leaves.
// 2. DNS: lookups of non-loopback names fail (no DNS-based leaks).
// 3. HTTP layer: requests to the known AI / payment providers are rewritten
//    to the local mock server (PW_MOCK_ORIGIN, loopback only), with the
//    original host as the first path segment. Without PW_MOCK_ORIGIN they fail.
//
// Every blocked or rewritten attempt is appended to PW_EGRESS_LOG (JSON lines):
// host and port only, never headers or bodies.
"use strict";
// This file must be CommonJS: Node preloads it with `--require` before any ESM loader exists.
/* eslint-disable @typescript-eslint/no-require-imports */
const net = require("node:net");
const http = require("node:http");
const https = require("node:https");
const dns = require("node:dns");
const fs = require("node:fs");

if (globalThis.__pwEgressGuard) return;
globalThis.__pwEgressGuard = true;

const LOG = process.env.PW_EGRESS_LOG || "";
const MOCK = process.env.PW_MOCK_ORIGIN || "";
const PROVIDERS = /^(oauth2\.googleapis\.com|([a-z0-9-]+-)?aiplatform\.googleapis\.com|generativelanguage\.googleapis\.com|texttospeech\.googleapis\.com|www\.googleapis\.com|api\.openai\.com|(queue\.|rest\.)?fal\.(run|ai)|api\.anthropic\.com|api\.stripe\.com|files\.stripe\.com)$/i;

const strip = (h) => String(h || "").replace(/^\[|\]$/g, "").toLowerCase();
const isLoopback = (h) => {
  h = strip(h);
  return h === "localhost" || h === "::1" || h === "::ffff:127.0.0.1" || /^127\.\d+\.\d+\.\d+$/.test(h);
};

let mock = null;
if (MOCK) {
  const u = new URL(MOCK);
  if (u.protocol !== "http:" || !isLoopback(u.hostname)) throw new Error("PW egress guard: PW_MOCK_ORIGIN must be a loopback http:// origin");
  mock = { hostname: strip(u.hostname), port: Number(u.port) };
}

function record(kind, host, port) {
  if (!LOG) return;
  try {
    fs.appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), pid: process.pid, kind, host: strip(host), port: port ?? null }) + "\n");
  } catch {}
}
// Proof of loading, per process (checked before any staging test runs).
record("guard-loaded", process.title || "node", process.pid);
const blockedError = (host, port) => Object.assign(new Error(`PW egress guard: outbound connection to ${strip(host)}:${port ?? "?"} blocked (staging is loopback-only)`), { code: "EPWBLOCKED" });

// ---- 1. socket layer
const origConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  let o = args[0];
  if (Array.isArray(o)) o = o[0]; // net.connect() passes its normalized [options, cb]
  let host, port;
  if (o && typeof o === "object") {
    if (o.path) return origConnect.apply(this, args); // unix socket
    host = o.host ?? "localhost";
    port = o.port;
  } else if (typeof o === "number" || (typeof o === "string" && /^\d+$/.test(o))) {
    port = Number(o);
    host = typeof args[1] === "string" ? args[1] : "localhost";
  } else if (typeof o === "string") {
    return origConnect.apply(this, args); // unix socket path
  }
  if (isLoopback(host)) return origConnect.apply(this, args);
  record("blocked-socket", host, port);
  const err = blockedError(host, port);
  process.nextTick(() => this.destroy(err));
  return this;
};

// ---- 2. DNS
const origLookup = dns.lookup;
dns.lookup = function (hostname, options, cb) {
  if (typeof options === "function") cb = options;
  if (isLoopback(hostname)) return origLookup.apply(this, arguments);
  record("blocked-dns", hostname);
  const err = Object.assign(blockedError(hostname), { code: "ENOTFOUND", hostname });
  process.nextTick(() => cb(err));
  return {};
};
if (dns.promises) {
  const origP = dns.promises.lookup;
  dns.promises.lookup = function (hostname, ...rest) {
    if (isLoopback(hostname)) return origP.call(this, hostname, ...rest);
    record("blocked-dns", hostname);
    return Promise.reject(Object.assign(blockedError(hostname), { code: "ENOTFOUND", hostname }));
  };
}
for (const fn of ["resolve", "resolve4", "resolve6", "resolveAny", "resolveCname", "resolveTxt"]) {
  if (typeof dns[fn] === "function") {
    dns[fn] = function (hostname, ...rest) {
      const cb = rest.find((x) => typeof x === "function");
      record("blocked-dns", hostname);
      process.nextTick(() => cb && cb(Object.assign(blockedError(hostname), { code: "ENOTFOUND" })));
    };
  }
}

// ---- 3. HTTP layer: providers → local mock
function rewriteTarget(urlLike) {
  let u;
  try {
    u = new URL(String(urlLike));
  } catch {
    return null;
  }
  const host = strip(u.hostname);
  if (!PROVIDERS.test(host)) return null;
  return { host, path: u.pathname + u.search };
}

const origFetch = globalThis.fetch;
if (typeof origFetch === "function") {
  globalThis.fetch = async function (input, init) {
    const url = typeof input === "string" || input instanceof URL ? String(input) : input && input.url;
    let host = "";
    try {
      host = strip(new URL(url).hostname);
    } catch {}
    if (!host || isLoopback(host)) return origFetch.call(this, input, init);
    const t = rewriteTarget(url);
    if (t && mock) {
      record("mocked-fetch", t.host, 443);
      const target = `http://${mock.hostname}:${mock.port}/${t.host}${t.path}`;
      if (input && typeof input === "object" && !(input instanceof URL)) {
        // A Request: keep its method, headers and body.
        const req = input;
        const headers = new Headers(init?.headers ?? req.headers);
        headers.set("x-pw-original-host", t.host);
        const body = init?.body ?? (req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer());
        return origFetch(target, { method: init?.method ?? req.method, headers, body, signal: init?.signal ?? req.signal });
      }
      const headers = new Headers(init?.headers);
      headers.set("x-pw-original-host", t.host);
      return origFetch(target, { ...init, headers });
    }
    record("blocked-fetch", host, null);
    throw Object.assign(new TypeError(`fetch failed: ${blockedError(host).message}`), { cause: blockedError(host) });
  };
}

function wrapRequest(mod, isHttps) {
  const orig = mod.request;
  const wrapped = function (...args) {
    let urlArg = null;
    let opts = {};
    let cb;
    for (const a of args) {
      if (typeof a === "function") cb = a;
      else if (typeof a === "string" || a instanceof URL) urlArg = new URL(String(a));
      else if (a && typeof a === "object") opts = a;
    }
    const host = strip(opts.hostname ?? opts.host ?? urlArg?.hostname ?? "localhost").replace(/:\d+$/, "");
    if (isLoopback(host)) return orig.apply(mod, args);
    const path = opts.path ?? (urlArg ? urlArg.pathname + urlArg.search : "/");
    if (mock && PROVIDERS.test(host)) {
      record(isHttps ? "mocked-https" : "mocked-http", host, opts.port ?? urlArg?.port ?? (isHttps ? 443 : 80));
      const headers = { ...(opts.headers || {}), "x-pw-original-host": host };
      delete headers.host;
      delete headers.Host;
      return http.request({ method: opts.method || "GET", hostname: mock.hostname, port: mock.port, path: `/${host}${path}`, headers, signal: opts.signal, timeout: opts.timeout }, cb);
    }
    // Not a provider: let the socket layer refuse it (single enforcement point, logged there).
    return orig.apply(mod, args);
  };
  mod.request = wrapped;
  mod.get = function (...args) {
    const req = wrapped(...args);
    req.end();
    return req;
  };
}
wrapRequest(https, true);
wrapRequest(http, false);
