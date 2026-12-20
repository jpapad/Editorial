// Which model does the text jobs (planning books and stories, editor
// commands, page specs, listing/niche ideas, translations), with fallback:
//   1. Google Gemini — while the GOOGLE_* variables are set and the Google
//      credit lasts (sql/13_ai_spend.sql); each request's cost goes on the
//      counter shown on /studio/admin.
//   2. Claude — when ANTHROPIC_API_KEY is set.
//   3. OpenAI — when OPENAI_API_KEY is set.
// If one fails (an error, a refusal, an answer that isn't valid), the next
// one answers. AI_TEXT_PROVIDER=google|anthropic|openai puts that one first.
// Pictures are made by the image providers (services/aiGenerator.ts).

import { claudeEditorCommand, claudeJson, claudeListingIdeas, claudeNicheIdeas, claudePageSpec, claudePlanBook, claudePlanStory, claudeTranslate } from "@/services/claudeText";
import { geminiEditorCommand, geminiJson, geminiListingIdeas, geminiNicheIdeas, geminiPageSpec, geminiPlanBook, geminiPlanStory, geminiTranslate, GoogleTextError, type SpendSink } from "@/services/googleText";
import { googleConfigured, realKey } from "@/services/googleClient";
import { buildPageSpecPrompt, parsePageSpec, type PageMode, type PageSpec } from "@/services/pageSpec";
import { buildNichePrompt, parseNicheIdeas, type NicheIdea, type NicheRequest } from "@/services/nicheIdeas";
import { buildStoryPrompt, parseStoryPlan, type StoryLanguage, type StoryPlan } from "@/services/storyBook";
import { buildListingIdeasPrompt, buildTranslatePrompt, parseListingIdeas, parseTranslations, type ListingIdeas, type ListingIdeasInput, type TranslateCode } from "@/services/bookTexts";
import { openAiJson } from "@/services/openAiJson";
import { planBook as openAiPlanBook, type BookPlan } from "@/services/bookPlanner";
import { runEditorCommand as openAiEditorCommand } from "@/services/editorCommandAi";
import { googleCreditsOk, recordGoogleTextSpend } from "@/lib/aiSpend";
import { buildLibraryIdeasPrompt, LIBRARY_IDEAS_SCHEMA, parseLibraryIdeas } from "@/services/pageLibrary";
import type { CommandResult, PageSummary } from "@/utils/editorCommand";
import { buildPictureBookPrompt, buildRewritePrompt, parsePictureBookPlan, parseRewrite, PICTURE_BOOK_SCHEMA, REWRITE_SCHEMA, type PictureBookPlan, type PictureBookRequest, type RewriteAction } from "@/services/pictureBook";
import type { AgeValue } from "@/lib/imageInput";
import { DIRECTION_SCHEMA } from "@/services/artDirector";

export type TextProvider = "google" | "anthropic" | "openai";

/**
 * The providers to try, in order. `googleReady`: Google is configured and
 * its credit lasts (the default checks configuration only — the credit is
 * checked per request in runText).
 */
export function textProviders(env: Record<string, string | undefined> = process.env, googleReady = googleConfigured(env as NodeJS.ProcessEnv)): TextProvider[] {
  const has: Record<TextProvider, boolean> = { google: googleReady, anthropic: realKey(env.ANTHROPIC_API_KEY), openai: realKey(env.OPENAI_API_KEY) };
  const order: TextProvider[] = ["google", "anthropic", "openai"];
  const forced = env.AI_TEXT_PROVIDER;
  if ((forced === "google" || forced === "anthropic" || forced === "openai") && has[forced]) order.unshift(...order.splice(order.indexOf(forced), 1));
  return order.filter((p) => has[p]);
}

/** The provider that answers first (null when none is set up). */
export function textProvider(env: Record<string, string | undefined> = process.env): TextProvider | null {
  return textProviders(env)[0] ?? null;
}

export class NoTextProviderError extends Error {
  constructor() {
    super(TEXT_AI_NOT_SET_UP);
  }
}

// What a user sees when the text AI fails: fixed sentences (translated in
// i18n-el.ts). Each provider's own reason goes to the server log.
export const TEXT_AI_NOT_SET_UP = "The AI writer isn't set up on this site yet.";
export const TEXT_AI_SLOW = "The AI took too long to write this. Please try again in a few minutes, or ask for fewer pages.";
export const TEXT_AI_UNAVAILABLE = "The AI writer isn't available right now. Please try again in a few minutes.";

/** The one message to show for a job every provider failed. */
export function textFailureMessage(errors: unknown[]): string {
  const userFixable = errors.find((e) => e instanceof GoogleTextError && !e.timedOut);
  if (userFixable instanceof Error) return userFixable.message;
  if (errors.some((e) => (e as { timedOut?: boolean })?.timedOut)) return TEXT_AI_SLOW;
  return TEXT_AI_UNAVAILABLE;
}

/** The Google credit check, without letting a broken check (or no request context) switch Google off. */
async function googleUsable(): Promise<boolean> {
  if (!googleConfigured()) return false;
  try {
    return await googleCreditsOk();
  } catch {
    return true;
  }
}

/**
 * Runs one text job on the first provider that answers. Throws
 * NoTextProviderError when none is set up, else — only when every provider
 * failed — an Error listing each one's reason.
 */
async function runText<T>(jobs: { google: (onSpend: SpendSink) => Promise<T>; anthropic: () => Promise<T>; openai: () => Promise<T> }): Promise<T> {
  const order = textProviders(process.env, await googleUsable());
  if (order.length === 0) throw new NoTextProviderError();
  const errors: unknown[] = [];
  for (const provider of order) {
    try {
      if (provider === "google") {
        const spends: Promise<void>[] = [];
        try {
          return await jobs.google((spend) => spends.push(recordGoogleTextSpend(spend)));
        } finally {
          await Promise.all(spends);
        }
      }
      return await (provider === "anthropic" ? jobs.anthropic() : jobs.openai());
    } catch (err) {
      errors.push(err);
      console.warn(`[textAi] ${provider} failed:`, err instanceof Error ? err.message : err);
      // A refusal or a cut-off is about the request, not the provider: another provider won't do better.
      if (err instanceof GoogleTextError && !err.timedOut) break;
    }
  }
  throw new Error(textFailureMessage(errors));
}

export async function planBookWithAi(description: string, lang: "el" | "en"): Promise<BookPlan> {
  return runText({
    google: (s) => geminiPlanBook(description, lang, s),
    anthropic: () => claudePlanBook(description, lang),
    openai: () => openAiPlanBook(description, lang),
  });
}

export async function editorCommandWithAi(command: string, summary: PageSummary, lang: "el" | "en"): Promise<CommandResult> {
  return runText({
    google: (s) => geminiEditorCommand(command, summary, lang, s),
    anthropic: () => claudeEditorCommand(command, summary, lang),
    openai: () => openAiEditorCommand(command, summary, lang),
  });
}

export async function listingIdeasWithAi(input: ListingIdeasInput): Promise<ListingIdeas> {
  return runText({
    google: (s) => geminiListingIdeas(input, s),
    anthropic: () => claudeListingIdeas(input),
    openai: async () => parseListingIdeas(await openAiJson(buildListingIdeasPrompt(input), "listing request", 1200)),
  });
}

export async function translateWithAi(texts: string[], target: TranslateCode): Promise<string[]> {
  return runText({
    google: (s) => geminiTranslate(texts, target, s),
    anthropic: () => claudeTranslate(texts, target),
    openai: async () => parseTranslations(await openAiJson(buildTranslatePrompt(texts, target), "translation request", 8000), texts),
  });
}

export async function planStoryWithAi(idea: string, lang: StoryLanguage): Promise<StoryPlan> {
  return runText({
    google: (s) => geminiPlanStory(idea, lang, s),
    anthropic: () => claudePlanStory(idea, lang),
    openai: async () => parseStoryPlan(await openAiJson(buildStoryPrompt(idea, lang), "story request", 3000)),
  });
}

export async function nicheIdeasWithAi(req: NicheRequest): Promise<NicheIdea[]> {
  return runText({
    google: (s) => geminiNicheIdeas(req, s),
    anthropic: () => claudeNicheIdeas(req),
    openai: async () => parseNicheIdeas(await openAiJson(buildNichePrompt(req), "niche request", 3000)),
  });
}

export async function pageSpecWithAi(instructions: string, lang: "el" | "en", mode: PageMode = "lineart"): Promise<PageSpec> {
  return runText({
    google: (s) => geminiPageSpec(instructions, lang, mode, s),
    anthropic: () => claudePageSpec(instructions, lang, mode),
    openai: async () => parsePageSpec(await openAiJson(buildPageSpecPrompt(instructions, lang, mode), "page request", 4000), mode),
  });
}

/** Subjects for the ready-made page library (supervisors, /studio/admin). */
export async function libraryIdeasWithAi(category: string, count: number, avoid: string[] = []): Promise<string[]> {
  const prompt = buildLibraryIdeasPrompt(category, count, avoid);
  return runText({
    google: async (s) => parseLibraryIdeas(await geminiJson(prompt, LIBRARY_IDEAS_SCHEMA, "fast", s), count),
    anthropic: async () => parseLibraryIdeas(await claudeJson(prompt, LIBRARY_IDEAS_SCHEMA, "low"), count),
    openai: async () => parseLibraryIdeas(await openAiJson(prompt, "library ideas request", 3000), count),
  });
}

/** A picture book's story, cast and page plan (services/pictureBook.ts). */
export async function planPictureBookWithAi(request: PictureBookRequest): Promise<PictureBookPlan> {
  const prompt = buildPictureBookPrompt(request);
  return runText({
    google: async (s) => parsePictureBookPlan(await geminiJson(prompt, PICTURE_BOOK_SCHEMA, "smart", s)),
    anthropic: async () => parsePictureBookPlan(await claudeJson(prompt, PICTURE_BOOK_SCHEMA, "medium")),
    openai: async () => parsePictureBookPlan(await openAiJson(prompt, "picture book request", 12000)),
  });
}

/** One page's words rewritten (simpler, funnier, in rhyme…). */
export async function rewriteWithAi(input: { text: string; action: RewriteAction; lang: StoryLanguage; age?: AgeValue; refrain?: string; context?: string }): Promise<string> {
  const prompt = buildRewritePrompt(input);
  return runText({
    google: async (s) => parseRewrite(await geminiJson(prompt, REWRITE_SCHEMA, input.action === "rhyme" ? "smart" : "fast", s)),
    anthropic: async () => parseRewrite(await claudeJson(prompt, REWRITE_SCHEMA, "low")),
    openai: async () => parseRewrite(await openAiJson(prompt, "rewrite request", 1500)),
  });
}

/** A storyboard's art direction for some pages (services/artDirector.ts): `parse` makes the JSON safe, and throws when it isn't usable (the next provider then answers). */
export async function suggestDirectionWithAi<T>(prompt: string, parse: (raw: unknown) => T): Promise<T> {
  return runText({
    google: async (s) => parse(await geminiJson(prompt, DIRECTION_SCHEMA, "smart", s)),
    anthropic: async () => parse(await claudeJson(prompt, DIRECTION_SCHEMA, "medium")),
    openai: async () => parse(await openAiJson(prompt, "art direction request", 8000)),
  });
}
