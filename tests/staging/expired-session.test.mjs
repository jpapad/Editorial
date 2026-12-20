// Expired-session test with a REAL expiry (native local staging only).
// Run it only while the staging stack is configured with a short
// `auth.jwt_expiry` (e.g. 20 s); it waits for a real access token to expire.
//
// REAL: GoTrue-issued tokens, PostgREST, the staging Next.js route + @supabase/ssr.
//   source ~/pagewright-staging-native/bin/sb-env.sh && PW_JWT_EXPIRY=20 node tests/staging/expired-session.test.mjs
import { createServerClient } from "@supabase/ssr";
import { API, ANON, check, finish, call, users } from "./lib.mjs";

const APP = process.env.PW_STAGING_APP ?? "http://127.0.0.1:3001";
const EXPIRY = Number(process.env.PW_JWT_EXPIRY || 0);
if (!EXPIRY || EXPIRY > 60) {
  console.log("SKIP: set PW_JWT_EXPIRY to the stack's short auth.jwt_expiry (≤ 60 s)");
  process.exit(0);
}
const watchdog = setTimeout(() => { console.log("FAIL watchdog"); process.exit(1); }, (EXPIRY + 90) * 1000);
watchdog.unref();
const U = users();

async function cookieSession(name) {
  const jar = new Map();
  const c = createServerClient(API, ANON, { cookies: { getAll: () => [...jar].map(([n, v]) => ({ name: n, value: v })), setAll: (l) => l.forEach(({ name: n, value }) => (value ? jar.set(n, value) : jar.delete(n))) } });
  const { data, error } = await c.auth.signInWithPassword({ email: U[name].email, password: U[name].password });
  if (error) throw error;
  return { c, session: data.session, cookie: () => [...jar].map(([n, v]) => `${n}=${v}`).join("; ") };
}
// Authenticated → 400 "Describe the character first." (checked after sign-in); not → 401. Neither charges nor calls AI.
const probe = (cookie) => call(`${APP}/api/picture-book-art`, { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify({ kind: "sheet", member: { name: "x" } }) }, 30000);

const live = await cookieSession("alice");
const revoked = await cookieSession("bob");
const expSeconds = live.session.expires_at - Math.floor(Date.now() / 1000);
check(expSeconds <= EXPIRY + 2, "the stack issues short-lived access tokens", `expires in ${expSeconds}s`);
const fresh = await call(`${API}/rest/v1/books?select=id`, { headers: { apikey: ANON, Authorization: `Bearer ${live.session.access_token}` } });
check(fresh.status === 200, "the fresh access token works on REST", `HTTP ${fresh.status}`);
const bobCookie = revoked.cookie();
const bobRefresh = revoked.session.refresh_token;
// bob signs out elsewhere: his refresh token is revoked; his old cookie keeps the soon-expired access token.
await call(`${API}/auth/v1/logout?scope=global`, { method: "POST", headers: { apikey: ANON, Authorization: `Bearer ${revoked.session.access_token}` } });

await new Promise((r) => setTimeout(r, (expSeconds + 5) * 1000));

// PostgREST allows a 30 s clock-skew leeway on `exp`; observed here, then checked past it.
const withinLeeway = await call(`${API}/rest/v1/books?select=id`, { headers: { apikey: ANON, Authorization: `Bearer ${live.session.access_token}` } });
console.log(`INFO REST 5 s after expiry (inside PostgREST's 30 s clock-skew leeway): HTTP ${withinLeeway.status}`);
const authUser = await call(`${API}/auth/v1/user`, { headers: { apikey: ANON, Authorization: `Bearer ${live.session.access_token}` } });
check(authUser.status === 401 || authUser.status === 403, "Auth rejects the expired access token", `HTTP ${authUser.status}`);
const route = await probe(live.cookie());
check(route.status === 400, "the app's route renews an expired access token from a still-valid refresh token (designed @supabase/ssr behaviour)", `HTTP ${route.status} ${route.body?.error ?? ""}`);
const routeRevoked = await probe(bobCookie);
check(routeRevoked.status === 401, "an expired session whose refresh token was revoked (signed out) → 401", `HTTP ${routeRevoked.status}`);
const refresh = await call(`${API}/auth/v1/token?grant_type=refresh_token`, { method: "POST", headers: { apikey: ANON, "content-type": "application/json" }, body: JSON.stringify({ refresh_token: bobRefresh }) });
check(refresh.status === 400 || refresh.status === 401, "the revoked refresh token cannot be exchanged", `HTTP ${refresh.status}`);
await new Promise((r) => setTimeout(r, 32_000));
const expired = await call(`${API}/rest/v1/books?select=id`, { headers: { apikey: ANON, Authorization: `Bearer ${live.session.access_token}` } });
check(expired.status === 401, "REST rejects the EXPIRED access token once past the 30 s leeway", `HTTP ${expired.status} ${JSON.stringify(expired.body).slice(0, 60)}`);

clearTimeout(watchdog);
finish("expired-session");
