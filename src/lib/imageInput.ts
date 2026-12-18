// Pictures that the browser sends to the AI routes as data URLs. Pure.

export const MAX_INPUT_IMAGE_BYTES = 4_000_000;

/** A PNG/JPEG/WebP data URL → bytes, or null when it isn't one (or is empty or too big). */
export function imageFromDataUrl(value: unknown, maxBytes = MAX_INPUT_IMAGE_BYTES): { data: Buffer; mimeType: string } | null {
  if (typeof value !== "string") return null;
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(value);
  if (!match) return null;
  const data = Buffer.from(match[2], "base64");
  return data.length > 0 && data.length <= maxBytes ? { data, mimeType: match[1] } : null;
}

export const AGE_VALUES = ["3-5", "6-8", "9+"] as const;
export type AgeValue = (typeof AGE_VALUES)[number];
export const ageValue = (value: unknown): AgeValue | undefined => (AGE_VALUES as readonly unknown[]).includes(value) ? (value as AgeValue) : undefined;
