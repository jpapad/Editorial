// Server-only: Gemini as a text model, through Agent Platform so the
// requests are billed to the Google Cloud credit. Same prompts, JSON schemas
// and parsers as Claude's side (claudeText.ts), so every provider's answer
// is validated and bounded the same way. textAi.ts decides who answers.

import { googleClient, googleError } from "@/services/googleClient";
import { estimateGoogleCost, GOOGLE_TEXT_MODELS, type GoogleSpend, type TextTier } from "@/lib/googleCost";
import { BOOK_PLAN_SCHEMA, COMMAND_SCHEMA, LISTING_SCHEMA, TRANSLATIONS_SCHEMA } from "@/services/claudeText";
import { buildListingIdeasPrompt, buildTranslatePrompt, parseListingIdeas, parseTranslations, type ListingIdeas, type ListingIdeasInput, type TranslateCode } from "@/services/bookTexts";
import { buildBookPlanPrompt, parseBookPlan, type BookPlan } from "@/services/bookPlanner";
import { buildCommandPrompt } from "@/services/editorCommandAi";
import { buildStoryPrompt, parseStoryPlan, STORY_SCHEMA, type StoryLanguage, type StoryPlan } from "@/services/storyBook";
import { buildNichePrompt, NICHE_SCHEMA, parseNicheIdeas, type NicheIdea, type NicheRequest } from "@/services/nicheIdeas";
import { buildPageSpecPrompt, PAGE_SPEC_SCHEMA, parsePageSpec, type PageMode, type PageSpec } from "@/services/pageSpec";
import { parseCommandResult, type CommandResult, type PageSummary } from "@/utils/editorCommand";

const TIMEOUT_MS = { smart: 120_000, fast: 45_000 } as const;

/** Receives each request's estimated cost, for the credit counter. */
export type SpendSink = (spend: GoogleSpend) => void;

function modelFor(tier: TextTier): string {
  return tier === "smart" ? process.env.GOOGLE_TEXT_MODEL || GOOGLE_TEXT_MODELS.smart : process.env.GOOGLE_TEXT_MODEL_FAST || GOOGLE_TEXT_MODELS.fast;
}

/** One request whose reply must be JSON matching `schema`. Throws a message that's safe to show a user. */
export async function geminiJson(prompt: string, schema: Record<string, unknown>, tier: TextTier, onSpend?: SpendSink): Promise<unknown> {
  const model = modelFor(tier);
  const ai = googleClient();
  let response;
  try {
    response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: { responseMimeType: "application/json", responseJsonSchema: schema, maxOutputTokens: 16_000, httpOptions: { timeout: TIMEOUT_MS[tier] } },
    });
  } catch (err) {
    throw googleError(model, err, "googleText");
  }
  // Billed even when the answer turns out unusable, so count it first.
  onSpend?.(estimateGoogleCost(model, response.usageMetadata, "text"));
  const finish = response.candidates?.[0]?.finishReason;
  if (finish === "MAX_TOKENS") throw new Error(`Google (${model})'s answer was cut off. Try a shorter request.`);
  if (finish === "SAFETY" || finish === "PROHIBITED_CONTENT" || finish === "BLOCKLIST") throw new Error(`Google (${model}) declined this request. Try wording it differently.`);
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
