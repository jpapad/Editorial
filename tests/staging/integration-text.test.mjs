// Book planning against the STAGING Next.js server when Google is busy:
// /api/plan-book and /api/plan-picture-book with Carbon/Neon answering 429.
//
// REAL: the routes, @supabase/ssr sessions, the credit check and the text
//       spend ledger (public.ai_spend). MOCKED: Google Vertex
//       (tests/staging/mock-providers.mjs, via the egress guard). No other
//       provider key is set in staging, so nothing else is contacted.
//
//   source ~/pagewright-staging-native/bin/sb-env.sh && PW_STAGING_APP=http://127.0.0.1:3005 node tests/staging/integration-text.test.mjs
import { createServerClient } from "@supabase/ssr";
import { API, ANON, check, finish, call, sql, users } from "./lib.mjs";

const APP = process.env.PW_STAGING_APP ?? "http://127.0.0.1:3001";
const MOCK = process.env.PW_MOCK_ORIGIN ?? "http://127.0.0.1:4599";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(APP) || !/^http:\/\/127\.0\.0\.1:\d+$/.test(MOCK) || /:3000$/.test(APP)) {
  console.error("STAGING GUARD: app and mock must be loopback, and never :3000");
  process.exit(2);
}
const watchdog = setTimeout(() => { console.log("FAIL watchdog: integration-text exceeded 300 s"); process.exit(1); }, 300_000);
watchdog.unref();

const U = users();
async function cookieFor(name) {
  const jar = new Map();
  const c = createServerClient(API, ANON, { cookies: { getAll: () => [...jar].map(([n, v]) => ({ name: n, value: v })), setAll: (list) => list.forEach(({ name: n, value }) => (value ? jar.set(n, value) : jar.delete(n))) } });
  const { error, data } = await c.auth.signInWithPassword({ email: U[name].email, password: U[name].password });
  if (error) throw new Error(`${name}: ${error.message}`);
  return { cookie: [...jar].map(([n, v]) => `${n}=${v}`).join("; "), id: data.user.id };
}
const post = (path, body, cookie) => call(`${APP}${path}`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) }, 120_000);
const mock = {
  calls: async () => (await call(`${MOCK}/__mock/calls`)).body,
  mode: (body) => call(`${MOCK}/__mock/mode`, { method: "POST", body: JSON.stringify(body) }),
  reset: () => call(`${MOCK}/__mock/reset`, { method: "POST" }),
};
const spendRows = (id, since) => sql(`select model || '|' || cost_usd from public.ai_spend where user_id='${id}' and created_at >= '${since}' order by id`).split("\n").filter(Boolean);
const UNAVAILABLE = "The AI writer isn't available right now. Please try again in a few minutes.";

const BOOK = JSON.stringify({ title: "Τα ζωάκια της φάρμας", ageGroup: "3-5", theme: "φάρμα", pages: [{ label: "Αγελάδα", subject: "μια χαρούμενη αγελάδα" }, { label: "Κότα", subject: "μια κότα με τα κοτοπουλάκια της" }], captions: true });
const STORY = JSON.stringify({ title: "Η Λίνα και το φεγγάρι", cast: [{ id: "lina", name: "Λίνα", look: "a little girl with a yellow raincoat" }], pages: Array.from({ length: 8 }, (_, i) => ({ text: `Σελίδα ${i + 1} της ιστορίας.`, scene: `Lina in scene ${i + 1}`, cast: ["lina"] })) });

const { cookie, id } = await cookieFor("alice");

for (const [route, body, answer, ok] of [
  ["/api/plan-book", { description: "Ζωάκια της φάρμας για μικρά παιδιά", lang: "el" }, BOOK, (b) => b?.plan?.pages?.length === 2],
  ["/api/plan-picture-book", { idea: "Μια μικρή Λίνα βοηθά το φεγγάρι", lang: "el", pages: 8 }, STORY, (b) => b?.plan?.pages?.length === 8],
]) {
  console.log(`── ${route}`);
  await mock.reset();
  const since = sql("select now()");
  await mock.mode({ mode: "json", text: answer, busyModels: ["gemini-4-carbon", "gemini-4-neon"] });
  const r = await post(route, body, cookie);
  const seen = (await mock.calls()).models;
  check(r.status === 200 && ok(r.body), "Carbon and Neon busy (429) → Gemini 3.5 Flash writes the plan", `HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
  check(seen.join() === "gemini-4-carbon,gemini-4-carbon,gemini-4-neon,gemini-4-neon,gemini-3.5-flash", "each busy model asked once more after a wait, then the next", seen.join());
  const rows = spendRows(id, since);
  check(rows.length === 1 && rows[0].startsWith("gemini-3.5-flash|"), "one text spend on the ledger, as Gemini 3.5 Flash (the refused 429s cost nothing)", rows.join(" "));

  await mock.reset();
  const since2 = sql("select now()");
  await mock.mode({ mode: "fail429" });
  const t0 = Date.now();
  const busy = await post(route, body, cookie);
  const took = Date.now() - t0;
  const all = await mock.calls();
  check(busy.status === 502 && busy.body?.error === UNAVAILABLE, "every model busy → 502 with the plain 'not available' message", `HTTP ${busy.status} ${JSON.stringify(busy.body)}`);
  check(all.models.length === 6 && all.unexpected === 0, "6 refused requests, no other provider contacted", `${all.models.join()} unexpected=${all.unexpected}`);
  check(took < 30_000, "the bounded waits end it within seconds", `${took} ms`);
  check(spendRows(id, since2).length === 0, "nothing on the ledger when nothing was answered");
}
await mock.reset();
finish("integration-text");
