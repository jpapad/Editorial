// Google-first text: Carbon (MEDIUM thinking) → one try with Neon when Carbon
// times out or is unavailable; no retry for refusals, cut-offs or setup
// errors; a total deadline; plain, translatable messages; OpenAI optional.
// The Google client is a stub: no network, no credentials, no paid calls.
import { setGoogleClientForTests } from "../../src/services/googleClient";
import { geminiJson, MAX_TEXT_REQUESTS, SMART_TOTAL_MS, textAttempts, TEXT_CUT_OFF, TEXT_DECLINED } from "../../src/services/googleText";
import { planPictureBookWithAi, TEXT_AI_SLOW, TEXT_AI_UNAVAILABLE, textFailureMessage } from "../../src/services/textAi";
import { GOOGLE_TEXT_FALLBACK_MODEL, GOOGLE_TEXT_LAST_MODEL, GOOGLE_TEXT_MODELS } from "../../src/lib/googleCost";
import { EL as el } from "../../src/lib/i18n-el";
let fails = 0; const ok = (c: boolean, m: string, detail = "") => { console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : "")); if (!c) fails++; };

type Call = { model: string; thinking?: string; timeout?: number };
let calls: Call[] = [];
function stub(answer: (c: Call) => unknown) {
  calls = [];
  setGoogleClientForTests({
    models: {
      generateContent: async (req: { model: string; config: { thinkingConfig?: { thinkingLevel?: string }; httpOptions?: { timeout?: number } } }) => {
        const c = { model: req.model, thinking: req.config.thinkingConfig?.thinkingLevel, timeout: req.config.httpOptions?.timeout };
        calls.push(c);
        const r = answer(c);
        if (r instanceof Error) throw r;
        return r;
      },
    },
  } as never);
}
const httpError = (status: number, message = "x") => Object.assign(new Error(message), { status });
const reply = (obj: unknown, finishReason = "STOP") => ({ text: JSON.stringify(obj), candidates: [{ finishReason }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 } });
const quiet = { error: console.error, warn: console.warn };
console.error = () => {}; console.warn = () => {};

// ---- attempts
const smart = textAttempts("smart", {});
ok(smart[0].model === GOOGLE_TEXT_MODELS.smart && smart[0].model === "gemini-4-carbon" && smart[0].thinking === "MEDIUM", "smart: Gemini 4 Carbon first, MEDIUM thinking");
ok(smart[1]?.model === GOOGLE_TEXT_FALLBACK_MODEL && smart[1].model === "gemini-4-neon", "smart: then one try with Gemini 4 Neon");
ok(smart[2]?.model === GOOGLE_TEXT_LAST_MODEL && smart[2].model === "gemini-3.5-flash" && !smart[2].thinking && smart.length === 3, "smart: last, Gemini 3.5 Flash (structured JSON, as in the fast jobs)");
ok(smart[0].timeoutMs + smart[1].timeoutMs <= SMART_TOTAL_MS && SMART_TOTAL_MS + 30_000 < 300_000, "both tries fit the total deadline; plus an optional OpenAI try (30 s) still inside Vercel's 300 s");
ok(smart[1].thinking === "LOW" && MAX_TEXT_REQUESTS === 3, "Neon: thinking LOW (a level Neon takes); at most 3 Google requests per job");
ok(textAttempts("fast", {}).length === 1 && textAttempts("fast", {})[0].model === "gemini-3.5-flash", "fast jobs: one try, unchanged");
ok(textAttempts("smart", { GOOGLE_TEXT_MODEL: "m", GOOGLE_TEXT_MODEL_ALT: "m", GOOGLE_TEXT_MODEL_LAST: "m" }).length === 1, "same model three times: no second try");

const schema = { type: "object" };
// ---- Carbon answers
stub(() => reply({ a: 1 }));
let spends = 0;
const okAnswer = await geminiJson("p", schema, "smart", () => spends++);
ok(JSON.stringify(okAnswer) === '{"a":1}' && calls.length === 1 && spends === 1, "Carbon answers: one call, one spend on the counter");

// ---- Carbon times out (HTTP 504) → Neon answers
stub((c) => (c.model === "gemini-4-carbon" ? httpError(504, "Deadline exceeded") : reply({ b: 2 })));
spends = 0;
const viaNeon = await geminiJson("p", schema, "smart", () => spends++);
ok(JSON.stringify(viaNeon) === '{"b":2}' && calls.map((c) => c.model).join() === "gemini-4-carbon,gemini-4-neon" && calls[1].thinking === "LOW", "Carbon 504 → Neon (LOW thinking) answers", JSON.stringify(calls));
ok(spends === 1, "only the answered request is counted (the timed-out one is logged as unknown)");

// ---- our own deadline (no status) counts as a timeout too
stub((c) => (c.model === "gemini-4-carbon" ? Object.assign(new Error("The operation was aborted"), { name: "AbortError" }) : reply({ c: 3 })));
ok(JSON.stringify(await geminiJson("p", schema, "smart")) === '{"c":3}' && calls.length === 2, "client-side timeout → Neon");

// ---- no second try for setup errors, refusals, cut-offs
for (const [name, answer] of [["401", httpError(401)], ["403", httpError(403)], ["400", httpError(400, "bad request")]] as const) {
  stub(() => answer);
  const e = await geminiJson("p", schema, "smart").then(() => null, (x: Error) => x);
  ok(e instanceof Error && calls.length === 1, `HTTP ${name}: no retry`);
}
stub(() => reply({}, "SAFETY"));
ok((await geminiJson("p", schema, "smart").then(() => "", (e: Error) => e.message)) === TEXT_DECLINED && calls.length === 1, "refusal: plain message, no retry");
stub(() => reply({}, "MAX_TOKENS"));
ok((await geminiJson("p", schema, "smart").then(() => "", (e: Error) => e.message)) === TEXT_CUT_OFF && calls.length === 1, "cut-off: plain message, no retry");

// ---- a model that rejects the thinking setting: asked again without it, same model
stub((c) => (c.thinking ? httpError(400, "thinking_level is not supported") : reply({ d: 4 })));
ok(JSON.stringify(await geminiJson("p", schema, "smart")) === '{"d":4}' && calls.length === 2 && calls[1].model === "gemini-4-carbon" && !calls[1].thinking, "thinking setting refused (400): same model again without it");

// ---- thinking refused, then Carbon (without it) times out → Neon without thinking: 3 requests, all inside the deadline
stub((c) => (c.thinking ? httpError(400, "thinking_level is not supported") : c.model === "gemini-4-carbon" ? httpError(504, "Deadline exceeded") : reply({ e: 5 })));
ok(JSON.stringify(await geminiJson("p", schema, "smart")) === '{"e":5}' && calls.length === 3 && calls.map((c) => c.model).join() === "gemini-4-carbon,gemini-4-carbon,gemini-4-neon" && !calls[2].thinking, "thinking refused + Carbon timeout: Neon asked without thinking", JSON.stringify(calls));
ok(calls.every((c) => (c.timeout ?? 0) <= SMART_TOTAL_MS) && calls.length <= MAX_TEXT_REQUESTS, "every request's timeout is within the total deadline; request cap holds");
stub(() => httpError(400, "thinking_level is not supported"));
ok((await geminiJson("p", schema, "smart").then(() => "ok", () => "err")) === "err" && calls.length <= MAX_TEXT_REQUESTS, "a model that keeps refusing: still at most 3 requests", String(calls.length));
// slow clock: the deadline cuts the second try short
{
  const realNow = Date.now; let fake = realNow();
  Date.now = () => fake;
  stub((c) => { fake += c.timeout ?? 0; return httpError(504, "Deadline exceeded"); });
  await geminiJson("p", schema, "smart").catch(() => null);
  const sum = calls.reduce((a, c) => a + (c.timeout ?? 0), 0);
  Date.now = realNow;
  ok(sum <= SMART_TOTAL_MS, "timeouts of all requests together never exceed the total deadline", String(sum));
}

// ---- both Google models time out: at most 2 calls
stub(() => httpError(504, "Deadline exceeded"));
const both = await geminiJson("p", schema, "smart").then(() => null, (e: Error & { timedOut?: boolean }) => e);
ok(both?.timedOut === true && calls.length === 2, "both time out: 2 calls, no more");

// ---- whole job, Google only (no OpenAI/Anthropic): works, and fails with a plain message
for (const k of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "AI_TEXT_PROVIDER"]) delete process.env[k];
process.env.GOOGLE_CLOUD_PROJECT = "test-project";
process.env.GOOGLE_SERVICE_ACCOUNT_KEY_B64 = Buffer.from("{}").toString("base64");
let fetched = 0;
globalThis.fetch = (async () => { fetched++; return new Response("{}", { status: 500 }); }) as typeof fetch;
stub(() => httpError(504, "Deadline exceeded"));
const slow = await planPictureBookWithAi({ idea: "Ένα αρκουδάκι", lang: "el", pages: 12 } as never).then(() => "", (e: Error) => e.message);
ok(slow === TEXT_AI_SLOW && calls.length === 2 && fetched === 0, "no OpenAI/Anthropic key at all: Google only, no other provider contacted; both time out → 'took too long'", slow);
stub(() => reply({ title: "x" }));
const noKeyOk = await planPictureBookWithAi({ idea: "Ένα αρκουδάκι", lang: "el", pages: 12 } as never).then(() => "answered", (e: Error) => e.message);
ok(calls.length === 1 && fetched === 0, "no OpenAI/Anthropic key: Google answers alone (whatever the parser thinks of the stub)", noKeyOk);
process.env.OPENAI_API_KEY = "sk-test";
globalThis.fetch = (async () => { fetched++; return new Response(JSON.stringify({ error: { message: "Incorrect API key sk-SECRET" } }), { status: 401 }); }) as typeof fetch;
fetched = 0;
stub(() => httpError(504, "Deadline exceeded"));
const withOpenAi = await planPictureBookWithAi({ idea: "Ένα αρκουδάκι", lang: "el", pages: 12 } as never).then(() => "", (e: Error) => e.message);
ok(withOpenAi === TEXT_AI_SLOW && fetched === 1 && !withOpenAi.includes("SECRET") && !withOpenAi.includes(".env"), "optional OpenAI with a dead key: tried once, user still sees the plain message", withOpenAi);
ok(textFailureMessage([new Error("x")]) === TEXT_AI_UNAVAILABLE, "any other failure: 'not available right now'");

// ---- every message a user can see is translated
for (const m of [TEXT_AI_SLOW, TEXT_AI_UNAVAILABLE, TEXT_CUT_OFF, TEXT_DECLINED, "The AI writer isn't set up on this site yet."]) ok(typeof (el as Record<string, string>)[m] === "string", `Greek for: ${m.slice(0, 40)}…`);

setGoogleClientForTests(null);
console.error = quiet.error; console.warn = quiet.warn;
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
