// Helpers for the REAL Supabase integration tests against the NATIVE LOCAL
// staging stack (~/pagewright-staging-native). Never point these at a hosted
// project: every URL must be loopback, or the helpers refuse to run.
//
// Expects SB_API_URL, SB_ANON_KEY, SB_SERVICE_ROLE_KEY, SB_DB_URL and SB_PSQL
// (source ~/pagewright-staging-native/bin/sb-env.sh first).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const API = process.env.SB_API_URL ?? "";
export const ANON = process.env.SB_ANON_KEY ?? "";
export const SERVICE = process.env.SB_SERVICE_ROLE_KEY ?? "";
export const DB_URL = process.env.SB_DB_URL ?? "";
const PSQL = process.env.SB_PSQL ?? "";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(API) || !/^postgresql:\/\/[^@]+@127\.0\.0\.1:\d+\//.test(DB_URL) || !ANON || !SERVICE || !PSQL) {
  console.error("STAGING GUARD: source ~/pagewright-staging-native/bin/sb-env.sh first (loopback URLs and local keys required).");
  process.exit(2);
}
export const USERS_FILE = path.join(os.homedir(), "pagewright-staging-native", "secrets", "test-users.json");

let failures = 0;
let passes = 0;
const results = [];
export function check(cond, name, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  results.push({ ok: Boolean(cond), name });
  if (cond) passes++;
  else failures++;
}
export function finish(label) {
  console.log(`\n${label}: ${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}

/** fetch with a hard bound. */
export async function call(url, init = {}, ms = 15000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const res = await fetch(url, { ...init, signal: ac.signal });
    const text = await res.text();
    let body = text;
    try { body = JSON.parse(text); } catch {}
    return { status: res.status, body, headers: res.headers };
  } finally {
    clearTimeout(t);
  }
}

export const headers = (jwt, extra = {}) => ({ apikey: ANON, Authorization: `Bearer ${jwt ?? ANON}`, ...extra });
export const serviceHeaders = (extra = {}) => ({ apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, ...extra });

export async function signIn(email, password) {
  const r = await call(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
  if (r.status !== 200) throw new Error(`sign-in ${email} failed: HTTP ${r.status}`);
  return r.body; // { access_token, refresh_token, user, … }
}

export const rest = (jwt, pathAndQuery, init = {}) =>
  call(`${API}/rest/v1/${pathAndQuery}`, { ...init, headers: { ...headers(jwt), "content-type": "application/json", ...(init.headers || {}) } });
export const rpc = (jwt, fn, args = {}) => rest(jwt, `rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });

/** Read-only SQL as the postgres role (assertions about stored state). Bounded. */
export function sql(query) {
  return execFileSync(PSQL, [DB_URL, "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8", timeout: 30000, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PGOPTIONS: "-c statement_timeout=20000" } }).trim();
}

export function users() {
  return JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
}

/** A JWT for a user, signed with the local stack's default secret — only for expired/tampered-token tests. */
export async function forgeJwt(claims, secret) {
  const { createHmac } = await import("node:crypto");
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64(claims);
  const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}
