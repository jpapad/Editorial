// The AI quality look at one picture of a book (/api/check-page): Gemini
// Flash sees it and lists clear problems a buyer would notice — gray
// shading, text, a subject cut off, drawing mistakes… (lib/pageProblems.ts).
// Server-only. About $0.004 a picture.

import { googleClient, googleError } from "@/services/googleClient";
import { estimateGoogleCost, GOOGLE_TEXT_MODELS, type GoogleSpend } from "@/lib/googleCost";
import { PAGE_PROBLEM_CODES, PAGE_PROBLEMS, parsePageProblems, type PageProblem, type PictureStyle } from "@/lib/pageProblems";

export interface PageCheckRequest {
  style: PictureStyle;
  /** What the picture should show, if known. */
  subject?: string;
  age?: "3-5" | "6-8" | "9+";
}

const AGE_WORDS: Record<NonNullable<PageCheckRequest["age"]>, string> = { "3-5": "ages 3 to 5 (big simple shapes)", "6-8": "ages 6 to 8", "9+": "ages 9 and up (fine detail is fine)" };

export const PAGE_CHECK_SCHEMA = {
  type: "object",
  properties: {
    problems: {
      type: "array",
      items: {
        type: "object",
        properties: { code: { type: "string", enum: [...PAGE_PROBLEM_CODES] }, note: { type: "string" } },
        required: ["code", "note"],
        additionalProperties: false,
      },
    },
  },
  required: ["problems"],
  additionalProperties: false,
};

export function buildPageCheckPrompt(request: PageCheckRequest): string {
  const kinds = PAGE_PROBLEM_CODES.filter((c) => request.style === "lineart" || !PAGE_PROBLEMS[c].lineArtOnly);
  return [
    `You are the quality checker of a children's book publisher. The image is ${request.style === "lineart" ? "a black-and-white coloring page (black outlines on white, for children to color in)" : "a full-color illustration for a children's picture book"}.`,
    request.subject?.trim() ? `It should show: ${request.subject.trim().slice(0, 300)}.` : "",
    request.age ? `It is for ${AGE_WORDS[request.age]}.` : "",
    "Report only clear problems that a parent or a buyer would notice — never matters of taste, and nothing you are unsure of. The kinds of problem:",
    kinds.map((c) => `"${c}": ${PAGE_PROBLEMS[c].look}`).join("; ") + ".",
    'Reply as JSON: {"problems": [{"code": one of the kinds, "note": "where and what, a few words in English"}]}, an empty list when the picture is fine.',
  ]
    .filter(Boolean)
    .join(" ");
}

/** Gemini's list of problems (empty = fine), plus what the look cost. Throws (user-safe) when Google can't be reached. */
export async function checkPagePicture(image: { data: Buffer; mimeType: string }, request: PageCheckRequest): Promise<{ problems: PageProblem[]; spend: GoogleSpend }> {
  const model = process.env.GOOGLE_TEXT_MODEL_FAST || GOOGLE_TEXT_MODELS.fast;
  let response;
  try {
    response = await googleClient().models.generateContent({
      model,
      contents: [{ role: "user", parts: [{ inlineData: { data: image.data.toString("base64"), mimeType: image.mimeType } }, { text: buildPageCheckPrompt(request) }] }],
      config: { responseMimeType: "application/json", responseJsonSchema: PAGE_CHECK_SCHEMA, maxOutputTokens: 3_000, httpOptions: { timeout: 30_000 } },
    });
  } catch (err) {
    throw googleError(model, err, "pageCheck");
  }
  const spend = estimateGoogleCost(model, response.usageMetadata, "text");
  let raw: unknown = null;
  try {
    raw = JSON.parse(response.text ?? "null");
  } catch {
    raw = null; // a garbled answer reads as "no problems": the check must never block a page
  }
  return { problems: parsePageProblems(raw, request.style), spend };
}
