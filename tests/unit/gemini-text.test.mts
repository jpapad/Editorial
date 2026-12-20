// Text jobs: provider order (Gemini → Claude → OpenAI) and falling back when
// Gemini fails. No network: Gemini fails on a broken key before any request,
// OpenAI answers from a stubbed fetch.
import { NoTextProviderError, TEXT_AI_UNAVAILABLE, textProvider, textProviders, translateWithAi } from "../../src/services/textAi";
import { realKey } from "../../src/services/googleClient";
let fails = 0; const ok = (c: boolean, m: string, detail = "") => { console.log((c ? "PASS " : "FAIL ") + m + (detail && !c ? ` — ${detail}` : "")); if (!c) fails++; };

// ---- order
const google = { GOOGLE_CLOUD_PROJECT: "p", GOOGLE_SERVICE_ACCOUNT_KEY_B64: "k" };
ok(textProviders({ ...google, ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o" }).join() === "google,anthropic,openai", "Gemini first, then Claude, then OpenAI");
ok(textProviders({ ...google, ANTHROPIC_API_KEY: "a" }, false).join() === "anthropic", "Google out of credit: straight to Claude");
ok(textProviders({ ...google, ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o", AI_TEXT_PROVIDER: "anthropic" }).join() === "anthropic,google,openai", "AI_TEXT_PROVIDER=anthropic puts Claude first, the rest stay as fallbacks");
ok(textProviders({ ANTHROPIC_API_KEY: "a", AI_TEXT_PROVIDER: "google" }).join() === "anthropic", "forcing a provider that isn't set up changes nothing");
ok(textProviders({ ANTHROPIC_API_KEY: "your-anthropic-key", OPENAI_API_KEY: "your-openai-key" }).length === 0 && textProvider({ OPENAI_API_KEY: "  " }) === null, "placeholder or blank keys don't count as set up");
ok(realKey("sk-abc") && !realKey("your-fal-ai-key") && !realKey("") && !realKey(undefined), "realKey tells real keys from placeholders");
ok(textProvider({ ...google }) === "google", "with only Google set up, Google answers");

// ---- fallback
for (const k of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "AI_TEXT_PROVIDER", "GOOGLE_CLOUD_PROJECT", "GOOGLE_SERVICE_ACCOUNT_KEY_B64"]) delete process.env[k];
const none = await translateWithAi(["Hello"], "el").then(() => null, (e: Error) => e);
ok(none instanceof NoTextProviderError, "nothing set up: NoTextProviderError (the routes answer 503)");

process.env.GOOGLE_CLOUD_PROJECT = "test-project";
process.env.GOOGLE_SERVICE_ACCOUNT_KEY_B64 = Buffer.from("not json").toString("base64");
process.env.OPENAI_API_KEY = "sk-test";
let openAiCalls = 0;
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("api.openai.com")) {
    openAiCalls++;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ translations: ["Γεια σου"] }) } }] }), { status: 200 });
  }
  return new Response("?", { status: 404 });
}) as typeof fetch;
const translated = await translateWithAi(["Hello"], "el");
ok(translated[0] === "Γεια σου" && openAiCalls === 1, "Gemini failing → OpenAI answers the same job", JSON.stringify(translated));

process.env.OPENAI_API_KEY = "";
const both = await translateWithAi(["Hello"], "el").then(() => "", (e: Error) => e.message);
ok(both === TEXT_AI_UNAVAILABLE, "only Google set up and it fails: a plain, translatable message (the reason goes to the server log)", both);

process.env.OPENAI_API_KEY = "sk-test";
globalThis.fetch = (async () => new Response(JSON.stringify({ error: { message: "bad key sk-SECRET" } }), { status: 401 })) as typeof fetch;
const all = await translateWithAi(["Hello"], "el").then(() => "", (e: Error) => e.message);
ok(all === TEXT_AI_UNAVAILABLE && !all.includes("SECRET") && !all.includes(".env"), "every provider failing: one plain message, no secrets, no .env hints", all);

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
