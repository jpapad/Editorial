// Busy Google text models (HTTP 429 RESOURCE_EXHAUSTED): a short doubling
// wait and the same model once more, then the next model (Carbon → Neon →
// 3.5 Flash); a bounded number of waits inside the job's deadline; refused
// requests aren't billed or counted; the user sees one plain, translated
// message when every provider is unavailable. Stubbed Google client and
// fetch: no network, no credentials, no paid calls.
import { setGoogleClientForTests } from "../../src/services/googleClient";
import { BUSY_BACKOFF_MS, geminiJson, MAX_BUSY_RETRIES, SMART_TOTAL_MS, textTiming } from "../../src/services/googleText";
import { planBookWithAi, TEXT_AI_SLOW, TEXT_AI_UNAVAILABLE } from "../../src/services/textAi";
import { aiErrorText } from "../../src/lib/i18n";
import { translate } from "../../src/lib/i18n-core";
import { EL as el } from "../../src/lib/i18n-el";
import { ANTHROPIC_TIMEOUT_MS } from "../../src/services/claudeText";
import { REQUEST_TIMEOUT_MS } from "../../src/services/aiGenerator";
import { estimateGoogleCost, GOOGLE_PRICES } from "../../src/lib/googleCost";
let fails = 0; const ok = (c: boolean, m: string, detail = "") => { console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : "")); if (!c) fails++; };

type Call = { model: string; thinking?: string; timeout?: number };
let calls: Call[] = [];
let waits: number[] = [];
textTiming.sleep = async (ms) => { waits.push(ms); };
function stub(answer: (c: Call, n: number) => unknown) {
  calls = []; waits = [];
  setGoogleClientForTests({
    models: {
      generateContent: async (req: { model: string; config: { thinkingConfig?: { thinkingLevel?: string }; httpOptions?: { timeout?: number } } }) => {
        const c = { model: req.model, thinking: req.config.thinkingConfig?.thinkingLevel, timeout: req.config.httpOptions?.timeout };
        calls.push(c);
        const r = answer(c, calls.length);
        if (r instanceof Error) throw r;
        return r;
      },
    },
  } as never);
}
const httpError = (status: number, message = "x") => Object.assign(new Error(message), { status });
const busy = () => httpError(429, "RESOURCE_EXHAUSTED");
const reply = (obj: unknown) => ({ text: JSON.stringify(obj), candidates: [{ finishReason: "STOP" }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 } });
const models = () => calls.map((c) => c.model.replace("gemini-", "")).join();
const quiet = { error: console.error, warn: console.warn };
console.error = () => {}; console.warn = () => {};
const schema = { type: "object" };

// ---- Carbon busy once: the same model again after 1 s
stub((c, n) => (n === 1 ? busy() : reply({ a: 1 })));
let spends = 0;
ok(JSON.stringify(await geminiJson("p", schema, "smart", () => spends++)) === '{"a":1}' && models() === "4-carbon,4-carbon" && waits.join() === String(BUSY_BACKOFF_MS) && spends === 1, "429 → wait 1 s → Carbon answers (quality kept: the same model first)", `${models()} ${waits}`);

// ---- Carbon busy twice → Neon answers
stub((c) => (c.model === "gemini-4-carbon" ? busy() : reply({ b: 2 })));
ok(JSON.stringify(await geminiJson("p", schema, "smart")) === '{"b":2}' && models() === "4-carbon,4-carbon,4-neon" && waits.join() === "1000", "429 twice on Carbon → Neon answers", `${models()} ${waits}`);

// ---- Carbon and Neon busy → 3.5 Flash answers, without thinking
stub((c) => (c.model === "gemini-3.5-flash" ? reply({ c: 3 }) : busy()));
ok(JSON.stringify(await geminiJson("p", schema, "smart")) === '{"c":3}' && models() === "4-carbon,4-carbon,4-neon,4-neon,3.5-flash" && !calls[4].thinking && waits.join() === "1000,2000", "Carbon and Neon busy → Gemini 3.5 Flash answers", `${models()} ${waits}`);

// ---- busy everywhere: bounded, doubling waits, a 429 error
stub(() => busy());
const all = await geminiJson("p", schema, "smart").then(() => null, (e: Error & { status?: number; timedOut?: boolean }) => e);
ok(all?.status === 429 && !all.timedOut && calls.length === 6 && waits.join() === "1000,2000,4000" && waits.length === MAX_BUSY_RETRIES, "429 on every model: 6 refused requests, waits 1-2-4 s, then a 429 error", `${models()} ${waits}`);
ok(waits.reduce((a, b) => a + b, 0) + 6 * 1000 < SMART_TOTAL_MS, "the waits are a few seconds, far inside the deadline");

// ---- the deadline bounds the waits: a slow clock leaves no room to wait
{
  const realNow = Date.now; let fake = realNow();
  Date.now = () => fake;
  stub(() => { fake += 100_000; return busy(); });
  await geminiJson("p", schema, "smart").catch(() => null);
  Date.now = realNow;
  ok(waits.length <= 1 && calls.length <= 3, "no wait (or request) that would cross the job's deadline", `${models()} ${waits}`);
}

// ---- setup errors are not retried
stub(() => httpError(401, "UNAUTHENTICATED"));
ok((await geminiJson("p", schema, "smart").then(() => "ok", () => "err")) === "err" && calls.length === 1 && waits.length === 0, "HTTP 401: no retry, no wait");

// ---- time-outs: Carbon times out, Neon busy → Flash; two time-outs end the job
stub((c) => (c.model === "gemini-4-carbon" ? httpError(504, "Deadline exceeded") : c.model === "gemini-4-neon" ? busy() : reply({ d: 4 })));
ok(JSON.stringify(await geminiJson("p", schema, "smart")) === '{"d":4}' && models() === "4-carbon,4-neon,4-neon,3.5-flash", "Carbon timeout, Neon busy → Flash answers", models());
stub(() => httpError(504, "Deadline exceeded"));
ok((await geminiJson("p", schema, "smart").then(() => null, (e: Error & { timedOut?: boolean }) => e))?.timedOut === true && calls.length === 2, "two time-outs (possibly billed): no third model");

// ---- fast jobs: one more try when busy
stub((c, n) => (n === 1 ? busy() : reply({ e: 5 })));
ok(JSON.stringify(await geminiJson("p", schema, "fast")) === '{"e":5}' && calls.length === 2 && waits.join() === "1000", "fast job busy → one wait, the same model answers");

// ---- the whole plan-book job: Google busy everywhere, OpenAI's key expired (401)
for (const k of ["ANTHROPIC_API_KEY", "AI_TEXT_PROVIDER"]) delete process.env[k];
process.env.GOOGLE_CLOUD_PROJECT = "test-project";
process.env.GOOGLE_SERVICE_ACCOUNT_KEY_B64 = Buffer.from("{}").toString("base64");
process.env.OPENAI_API_KEY = "sk-test";
let fetched = 0;
globalThis.fetch = (async () => { fetched++; return new Response(JSON.stringify({ error: { message: "expired_secret_key sk-SECRET", code: "expired_secret_key" } }), { status: 401 }); }) as typeof fetch;
stub(() => busy());
const msg = await planBookWithAi("Ζωάκια της φάρμας", "el").then(() => "", (e: Error) => e.message);
ok(msg === TEXT_AI_UNAVAILABLE && fetched === 1 && !msg.includes("SECRET"), "plan-book: Google 429 everywhere + OpenAI 401 → one plain message, the key never shown", msg);
stub((c) => (c.model === "gemini-3.5-flash" ? reply({ title: "Η φάρμα", ageGroup: "3-5", theme: "φάρμα", pages: [{ label: "Αγελάδα", subject: "μια αγελάδα" }], captions: true }) : busy()));
fetched = 0;
const plan = await planBookWithAi("Ζωάκια της φάρμας", "el");
ok(plan.title === "Η φάρμα" && plan.pages.length === 1 && fetched === 0, "plan-book: Carbon and Neon busy → Flash plans the book, OpenAI not contacted");
stub(() => httpError(504, "Deadline exceeded"));
ok((await planBookWithAi("x", "el").then(() => "", (e: Error) => e.message)) === TEXT_AI_SLOW, "plan-book: time-outs still say 'took too long'");

// ---- the whole job (Google, then Claude, then OpenAI) fits a Vercel function's 300 s
ok(SMART_TOTAL_MS + ANTHROPIC_TIMEOUT_MS + REQUEST_TIMEOUT_MS <= 290_000, "Google 220 s + Claude 40 s + OpenAI 30 s ≤ 290 s, inside the 300 s maxDuration", String(SMART_TOTAL_MS + ANTHROPIC_TIMEOUT_MS + REQUEST_TIMEOUT_MS));

// ---- the Flash answer is costed as Flash
{
  const spendsSeen: { model: string; costUsd: number }[] = [];
  stub((c) => (c.model === "gemini-3.5-flash" ? reply({ f: 6 }) : busy()));
  await geminiJson("p", schema, "smart", (s) => spendsSeen.push(s));
  const want = estimateGoogleCost("gemini-3.5-flash", { promptTokenCount: 10, candidatesTokenCount: 10 }, "text");
  ok(spendsSeen.length === 1 && spendsSeen[0].model === "gemini-3.5-flash" && spendsSeen[0].costUsd === want.costUsd && Boolean(GOOGLE_PRICES["gemini-3.5-flash"]), "Flash fallback: one spend, priced at Flash's own rates (refused 429s not counted)", JSON.stringify(spendsSeen));
}

// ---- the reader sees it in Greek
const tEl = (k: string, v?: Record<string, string | number>) => translate("el", k, v);
ok(aiErrorText(tEl as never, 502, TEXT_AI_UNAVAILABLE) === el[TEXT_AI_UNAVAILABLE] && /Δοκίμασε ξανά/.test(el[TEXT_AI_UNAVAILABLE]), "the server's 'not available' message is shown in Greek", aiErrorText(tEl as never, 502, TEXT_AI_UNAVAILABLE));
ok(aiErrorText(tEl as never, 502, "Some new server text") === "Some new server text", "an untranslated server text is shown as it is");

setGoogleClientForTests(null);
console.error = quiet.error; console.warn = quiet.warn;
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
