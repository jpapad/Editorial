// Server-only: Gemini as a text model, through Agent Platform so the
// requests are billed to the Google Cloud credit. Same prompts, JSON schemas
// and parsers as Claude's side (claudeText.ts), so every provider's answer
// is validated and bounded the same way. textAi.ts decides who answers.

import { ThinkingLevel } from "@google/genai";
import { googleClient, googleError, type GoogleCallError } from "@/services/googleClient";
import { estimateGoogleCost, GOOGLE_TEXT_FALLBACK_MODEL, GOOGLE_TEXT_LAST_MODEL, GOOGLE_TEXT_MODELS, type GoogleSpend, type TextTier } from "@/lib/googleCost";
import { BOOK_PLAN_SCHEMA, COMMAND_SCHEMA, LISTING_SCHEMA, TRANSLATIONS_SCHEMA } from "@/services/claudeText";
import { buildListingIdeasPrompt, buildTranslatePrompt, parseListingIdeas, parseTranslations, type ListingIdeas, type ListingIdeasInput, type TranslateCode } from "@/services/bookTexts";
import { buildBookPlanPrompt, parseBookPlan, type BookPlan } from "@/services/bookPlanner";
import { buildCommandPrompt } from "@/services/editorCommandAi";
import { buildStoryPrompt, parseStoryPlan, STORY_SCHEMA, type StoryLanguage, type StoryPlan } from "@/services/storyBook";
import { buildNichePrompt, NICHE_SCHEMA, parseNicheIdeas, type NicheIdea, type NicheRequest } from "@/services/nicheIdeas";
import { buildPageSpecPrompt, PAGE_SPEC_SCHEMA, parsePageSpec, type PageMode, type PageSpec } from "@/services/pageSpec";
import { parseCommandResult, type CommandResult, type PageSummary } from "@/utils/editorCommand";

/**
 * One try at one model. `smart` jobs (a whole book's plan, a story, a page
 * from instructions) go to Gemini 4 Carbon (thinking `medium`, its default,
 * set explicitly) and, if Carbon times out, is overloaded or unavailable, to
 * ONE more try with Gemini 4 Neon (thinking `low`; Neon's levels: low,
 * medium, high, xhigh), and when both are busy or unavailable to Gemini
 * 3.5 Flash. A busy model (HTTP 429) is asked once more after a short,
 * doubling wait (MAX_BUSY_RETRIES). Every request, including a repeat without the
 * thinking setting, counts against SMART_TOTAL_MS and MAX_TEXT_REQUESTS —
 * well within the 300 s a Vercel function may run, with room for an
 * optional OpenAI try (30 s). `fast` jobs: one try (one more if busy). No other
 * retries: a refusal, a cut-off or a bad answer isn't tried again.
 * Models: aistudio.google.com/docs/models/gemini-4-carbon, …/gemini-4-neon.
 */
interface Attempt {
  model: string;
  timeoutMs: number;
  thinking?: ThinkingLevel;
}
export const SMART_TOTAL_MS = 220_000;
/** Requests Google may bill (every answer, refusal or time-out; a 429 is refused before any work and isn't one). */
export const MAX_TEXT_REQUESTS = 3;
/** Busy (HTTP 429): the same model once more after a wait that doubles each time (1 s, 2 s, 4 s), at most this many waits per job. */
export const MAX_BUSY_RETRIES = 3;
export const BUSY_BACKOFF_MS = 1_000;
/** Requests whose outcome is unknown (time-outs, possibly billed): no further model after this many. */
const MAX_TIMED_OUT = 2;
/** The wait between busy retries (tests replace it). */
export const textTiming = { sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) };
const MIN_ATTEMPT_MS = 20_000;

export function textAttempts(tier: TextTier, env: Record<string, string | undefined> = process.env): Attempt[] {
  if (tier === "fast") return [{ model: env.GOOGLE_TEXT_MODEL_FAST || GOOGLE_TEXT_MODELS.fast, timeoutMs: 45_000 }];
  const primary = env.GOOGLE_TEXT_MODEL || GOOGLE_TEXT_MODELS.smart;
  const alt = env.GOOGLE_TEXT_MODEL_ALT || GOOGLE_TEXT_FALLBACK_MODEL;
  const attempts: Attempt[] = [{ model: primary, timeoutMs: 140_000, thinking: ThinkingLevel.MEDIUM }];
  if (alt !== primary) attempts.push({ model: alt, timeoutMs: 80_000, thinking: ThinkingLevel.LOW });
  const last = env.GOOGLE_TEXT_MODEL_LAST || GOOGLE_TEXT_LAST_MODEL;
  if (last !== primary && last !== alt) attempts.push({ model: last, timeoutMs: 45_000 });
  return attempts;
}

/** Receives each request's estimated cost, for the credit counter. */
export type SpendSink = (spend: GoogleSpend) => void;

/** A Google text failure the user can act on (or that says wait): the message is fixed, so it is translated. */
export class GoogleTextError extends Error {
  constructor(
    message: string,
    readonly timedOut = false,
  ) {
    super(message);
  }
}
export const TEXT_CUT_OFF = "The answer was too long and got cut off. Try fewer pages or a shorter idea.";
export const TEXT_DECLINED = "The AI declined this request. Try wording it differently.";

async function callOnce(attempt: Attempt, prompt: string, schema: Record<string, unknown>, timeoutMs: number) {
  const thinkingConfig = attempt.thinking ? { thinkingConfig: { thinkingLevel: attempt.thinking } } : {};
  return googleClient().models.generateContent({
    model: attempt.model,
    contents: prompt,
    config: { responseMimeType: "application/json", responseJsonSchema: schema, maxOutputTokens: 16_000, ...thinkingConfig, httpOptions: { timeout: timeoutMs } },
  });
}

/** One request whose reply must be JSON matching `schema`. Throws a message that's safe to show a user. */
export async function geminiJson(prompt: string, schema: Record<string, unknown>, tier: TextTier, onSpend?: SpendSink): Promise<unknown> {
  const attempts = textAttempts(tier);
  const total = tier === "smart" ? SMART_TOTAL_MS : attempts[0].timeoutMs;
  const started = Date.now();
  let requests = 0; // billable ones (see MAX_TEXT_REQUESTS)
  let sent = 0;
  let busyRetries = 0;
  let timedOut = 0;
  let noThinking = false; // set once a model refuses the thinking setting: later tries leave it out
  let last: GoogleCallError | null = null;
  let response: Awaited<ReturnType<typeof callOnce>> | null = null;
  let model = "";
  outer: for (let i = 0; i < attempts.length; i++) {
    let retriedBusy = false;
    for (;;) {
      const attempt = noThinking ? { ...attempts[i], thinking: undefined } : attempts[i];
      const left = total - (Date.now() - started);
      if (requests >= MAX_TEXT_REQUESTS || (sent > 0 && left < MIN_ATTEMPT_MS)) break outer;
      const timeoutMs = Math.min(attempt.timeoutMs, left);
      model = attempt.model;
      try {
        requests++;
        sent++;
        response = await callOnce(attempt, prompt, schema, timeoutMs);
        break outer;
      } catch (err) {
        const status = (err as { status?: number }).status;
        if (status === 429) {
          requests--; // refused before any work: not billed
          last = googleError(attempt.model, err, "googleText");
          const wait = BUSY_BACKOFF_MS * 2 ** busyRetries;
          if (!retriedBusy && busyRetries < MAX_BUSY_RETRIES && total - (Date.now() - started) - wait >= MIN_ATTEMPT_MS) {
            busyRetries++;
            retriedBusy = true;
            console.warn(`[googleText] ${attempt.model} is busy (429): trying it again in ${wait / 1000} s`);
            await textTiming.sleep(wait);
            continue;
          }
          if (i + 1 >= attempts.length) break outer;
          console.warn(`[googleText] trying ${attempts[i + 1].model} after ${attempt.model} (${Math.round((Date.now() - started) / 1000)} s so far)`);
          continue outer;
        }
        // A model that doesn't take the thinking setting answers 400 at once (not billed): the same model again, without it.
        if (attempt.thinking && (err as { status?: number }).status === 400 && /thinking/i.test(String((err as Error).message))) {
          noThinking = true;
          continue;
        }
        last = googleError(attempt.model, err, "googleText");
        // A request we gave up on may still be billed by Google: say so, the counter can't know it.
        if (last.timedOut) console.warn(`[googleText] ${attempt.model}: no answer within ${Math.round(timeoutMs / 1000)} s — any Google charge for it is unknown and not counted.`);
        if (last.timedOut) timedOut++;
        if (!last.retryable || i + 1 >= attempts.length || timedOut >= MAX_TIMED_OUT) break outer;
        console.warn(`[googleText] trying ${attempts[i + 1].model} after ${attempt.model} (${Math.round((Date.now() - started) / 1000)} s so far)`);
        continue outer;
      }
    }
  }
  if (!response) throw last ?? new Error("Google failed.");
  // Billed even when the answer turns out unusable, so count it first.
  onSpend?.(estimateGoogleCost(model, response.usageMetadata, "text"));
  const finish = response.candidates?.[0]?.finishReason;
  if (finish === "MAX_TOKENS") throw new GoogleTextError(TEXT_CUT_OFF);
  if (finish === "SAFETY" || finish === "PROHIBITED_CONTENT" || finish === "BLOCKLIST") throw new GoogleTextError(TEXT_DECLINED);
  const text = response.text;
  if (!text) throw new Error(`Google (${model}) returned an empty answer${finish ? ` (${finish})` : ""}.`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Google (${model}) returned something that wasn't valid JSON.`);
  }
}

export async function geminiListingIdeas(input: ListingIdeasInput, onSpend?: SpendSink): Promise<ListingIdeas> {
  return parseListingIdeas(await geminiJson(buildListingIdeasPrompt(input), LISTING_SCHEMA, "fast", onSpend));
}

export async function geminiTranslate(texts: string[], target: TranslateCode, onSpend?: SpendSink): Promise<string[]> {
  return parseTranslations(await geminiJson(buildTranslatePrompt(texts, target), TRANSLATIONS_SCHEMA, "fast", onSpend), texts);
}

export async function geminiPlanBook(description: string, lang: "el" | "en", onSpend?: SpendSink): Promise<BookPlan> {
  return parseBookPlan(await geminiJson(buildBookPlanPrompt(description, lang), BOOK_PLAN_SCHEMA, "smart", onSpend));
}

export async function geminiEditorCommand(command: string, summary: PageSummary, lang: "el" | "en", onSpend?: SpendSink): Promise<CommandResult> {
  // Fast: a command should feel quick, and the action set is small.
  return parseCommandResult(await geminiJson(buildCommandPrompt(command, summary, lang), COMMAND_SCHEMA, "fast", onSpend), summary.objects.map((o) => o.id));
}

export async function geminiPlanStory(idea: string, lang: StoryLanguage, onSpend?: SpendSink): Promise<StoryPlan> {
  return parseStoryPlan(await geminiJson(buildStoryPrompt(idea, lang), STORY_SCHEMA, "smart", onSpend));
}

export async function geminiNicheIdeas(req: NicheRequest, onSpend?: SpendSink): Promise<NicheIdea[]> {
  return parseNicheIdeas(await geminiJson(buildNichePrompt(req), NICHE_SCHEMA, "fast", onSpend));
}

export async function geminiPageSpec(instructions: string, lang: "el" | "en", mode: PageMode, onSpend?: SpendSink): Promise<PageSpec> {
  // Smart: it must read carefully (exact texts and numbers).
  return parsePageSpec(await geminiJson(buildPageSpecPrompt(instructions, lang, mode), PAGE_SPEC_SCHEMA, "smart", onSpend), mode);
}
