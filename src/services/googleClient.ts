// The one Google Gen AI client, in Agent Platform (formerly Vertex AI) mode,
// so every call — pictures (googleImage.ts) and text (googleText.ts) — is
// billed to the Google Cloud project and its free-trial credit.
//
// Server-only: reads GOOGLE_CLOUD_PROJECT, GOOGLE_CLOUD_LOCATION and
// GOOGLE_SERVICE_ACCOUNT_KEY_B64 (the service account's JSON key, base64).

import { GoogleGenAI } from "@google/genai";

let client: GoogleGenAI | null = null;

/** True when the GOOGLE_* variables are set (see .env.local.example). */
export function googleConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.GOOGLE_CLOUD_PROJECT && env.GOOGLE_SERVICE_ACCOUNT_KEY_B64);
}

/** The client; throws a clear message when the configuration is missing or broken. */
export function googleClient(): GoogleGenAI {
  if (client) return client;
  const project = process.env.GOOGLE_CLOUD_PROJECT;
  const keyB64 = process.env.GOOGLE_SERVICE_ACCOUNT_KEY_B64;
  if (!project || !keyB64) throw new Error("GOOGLE_CLOUD_PROJECT / GOOGLE_SERVICE_ACCOUNT_KEY_B64 are not set — see .env.local.example");
  let credentials: Record<string, unknown>;
  try {
    credentials = JSON.parse(Buffer.from(keyB64, "base64").toString("utf8"));
  } catch {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_KEY_B64 is not a base64-encoded JSON key");
  }
  client = new GoogleGenAI({
    vertexai: true,
    project,
    location: process.env.GOOGLE_CLOUD_LOCATION || "global",
    googleAuthOptions: { credentials, scopes: ["https://www.googleapis.com/auth/cloud-platform"] },
  });
  return client;
}

/** Tests only: answer with a stub instead of the real client (no network, no credentials). */
export function setGoogleClientForTests(stub: GoogleGenAI | null): void {
  client = stub;
}

/** A failed Google call: a user-safe message, plus what the caller needs to decide on another try. */
export interface GoogleCallError extends Error {
  status?: number;
  /** No answer in time: our deadline or Google's (HTTP 504). Google may still bill it. */
  timedOut: boolean;
  /** Worth one more try with another Google model: too slow, overloaded, quota or model unavailable. */
  retryable: boolean;
}

/** A user-safe message for a failed Google call (the raw error goes to the server log). */
export function googleError(model: string, err: unknown, tag: string): GoogleCallError {
  const status = (err as { status?: number }).status;
  const raw = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  const timedOut = status === 504 || status === 408 || (!status && /abort|timed? ?out|deadline/i.test(raw));
  console.error(`[${tag}] ${model} failed${status ? `: HTTP ${status}` : timedOut ? ": timed out" : ""}`, err instanceof Error ? err.message : err);
  const hint = timedOut
    ? "it took too long to answer"
    : status === 401 || status === 403
      ? "access was refused (Google Cloud setup)"
      : status === 429
        ? "quota reached — try again later"
        : status === 404
          ? "the model isn't available in this project/region"
          : status && status >= 500
            ? "Google had a problem — try again"
            : "the request failed";
  const error = new Error(`Google (${model}) failed${status ? ` (HTTP ${status})` : ""}: ${hint}.`) as GoogleCallError;
  error.status = status;
  error.timedOut = timedOut;
  error.retryable = timedOut || status === 404 || status === 429 || (status !== undefined && status >= 500);
  return error;
}

/** A key that's really set — empty values and the .env.local.example placeholders ("your-…") don't count. */
export function realKey(value: string | undefined): boolean {
  return Boolean(value && value.trim() && !/^your-/i.test(value.trim()));
}
