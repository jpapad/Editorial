// Private pictures inside a book (a personalised book's pages that show a
// child drawn from their photo). They live in the private `book-private`
// bucket (sql/17) and are opened through signed links, which expire — so a
// book never stores a link to one. It stores a stable token
//   pw-private:book-private/<owner>/<sha256>.<ext>
// that the owner's editor turns into a fresh signed link each time the book
// opens. Anyone else (a shared link, a classroom, a collaborator) can't sign
// the owner's private folder: the picture simply doesn't show — it is never
// made public as a side effect. Pure: the signing is passed in.

export const PRIVATE_TOKEN = "pw-private:";
/**
 * What a share link or a classroom receives instead of any private reference
 * (sql/22): the same shape, all zeros — the viewer shows its placeholder and
 * learns nothing about the owner or the picture. It can never be signed.
 */
export const REDACTED_PRIVATE_TOKEN = `${PRIVATE_TOKEN}book-private/00000000-0000-0000-0000-000000000000/${"0".repeat(64)}.png`;

const SIGNED = /^https?:\/\/[^\s"']+\/storage\/v1\/object\/sign\/(book-private\/[0-9a-f-]{36}\/[0-9a-f]{64}\.(?:png|jpg|webp))\?[^\s"']*$/;
const TOKEN = /^pw-private:(book-private\/[0-9a-f-]{36}\/[0-9a-f]{64}\.(?:png|jpg|webp))$/;

/** The stable token for a signed private link; anything else unchanged. */
export function stableSrc(value: string): string {
  const m = SIGNED.exec(value);
  return m ? `${PRIVATE_TOKEN}${m[1]}` : value;
}

/** The storage id ("book-private/…") inside a token, or null. */
export function tokenId(value: unknown): string | null {
  return typeof value === "string" ? (TOKEN.exec(value)?.[1] ?? null) : null;
}

/** Every string in a JSON value, rewritten by `fn` (objects and arrays are copied, never mutated). */
function mapStrings<T>(value: T, fn: (s: string) => string): T {
  if (typeof value === "string") return fn(value) as T;
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = mapStrings(v, fn);
    return out as T;
  }
  return value;
}

/** Before saving: signed private links become tokens. A book without private pictures comes back equal. */
export function toStable<T>(value: T): T {
  return mapStrings(value, stableSrc);
}

/** The private storage ids a book refers to. */
export function privateIds(value: unknown): string[] {
  const ids = new Set<string>();
  mapStrings(value, (s) => {
    const id = tokenId(s) ?? SIGNED.exec(s)?.[1] ?? null;
    if (id) ids.add(id);
    return s;
  });
  return [...ids];
}

/**
 * After loading: tokens become fresh signed links, from `links` (id → URL).
 * A token without a link (someone else's book, a missing file) stays a token:
 * it shows nothing rather than anything public.
 */
export function withLinks<T>(value: T, links: Record<string, string>): T {
  return mapStrings(value, (s) => {
    const id = tokenId(s);
    return id && links[id] ? links[id] : s;
  });
}

/**
 * A page snapshot (thumbnailDataUrl) is a raster of the page as the owner's
 * editor drew it, so on a page that shows a private picture it IS that
 * picture, at low resolution. The book row is read by every collaborator,
 * and a template is read by every signed-in user, so such snapshots are
 * never stored or published: the page keeps its token and the owner's
 * editor redraws the snapshot in the session (phase 2.0 security fix).
 * Pages without a private picture are returned as they are (same identity).
 */
export function withoutPrivateSnapshots<T extends { thumbnailDataUrl?: string }>(pages: T[]): T[] {
  return pages.map((p) => {
    if (!p.thumbnailDataUrl || privateIds(p).length === 0) return p;
    const copy = { ...p };
    delete copy.thumbnailDataUrl;
    return copy;
  });
}

/** Every private reference (token or signed link) replaced by the redacted token — for anything published to other people. */
export function redactPrivate<T>(value: T): T {
  return mapStrings(value, (s) => (tokenId(s) || SIGNED.test(s) ? REDACTED_PRIVATE_TOKEN : s));
}
