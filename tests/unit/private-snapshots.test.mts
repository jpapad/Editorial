// Phase 2.0 security follow-up: a page snapshot (thumbnailDataUrl) of a page that shows a private picture is that
// picture at low resolution — it must never be stored with the book (collaborators read the row) nor published in a
// community template (every signed-in user reads it). Pure functions only; the live path is covered by
// tests/staging/browser-private-export.test.mts.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:1";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "unit-test-anon-key";
import { REDACTED_PRIVATE_TOKEN, redactPrivate, tokenId, withoutPrivateSnapshots } from "../../src/utils/privateAssets";
import type { BookPage } from "../../src/types/editor";

let failed = 0;
const ok = (cond: boolean, name: string, detail = "") => {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${!cond && detail ? ` — ${detail}` : ""}`);
  if (!cond) failed++;
};

const OWNER = "11111111-2222-3333-4444-555555555555";
const SHA = "ab".repeat(32);
const TOKEN = `pw-private:book-private/${OWNER}/${SHA}.png`;
const SIGNED = `http://127.0.0.1:25548/storage/v1/object/sign/book-private/${OWNER}/${SHA}.png?token=abc.def`;
const SNAP = "data:image/png;base64,iVBORw0KGgo=";

const page = (id: string, extra: Partial<BookPage> = {}): BookPage => ({ id, pageNumber: 1, lines: [], objects: [], ...extra });
const stamp = (src: string) => ({ kind: "stamp" as const, id: "s", src, x: 0, y: 0, width: 10, height: 10, rotation: 0, scaleX: 1, scaleY: 1 });

const plain = page("plain", { thumbnailDataUrl: SNAP, objects: [stamp("https://example.test/a.png")] });
const viaToken = page("token", { thumbnailDataUrl: SNAP, background: { image: TOKEN } });
const viaSigned = page("signed", { thumbnailDataUrl: SNAP, objects: [stamp(SIGNED)] });
const noSnap = page("nosnap", { background: { image: TOKEN } });

const out = withoutPrivateSnapshots([plain, viaToken, viaSigned, noSnap]);
ok(out[0] === plain && out[0].thumbnailDataUrl === SNAP, "a page without a private picture keeps its snapshot (same object)");
ok(out[1].thumbnailDataUrl === undefined && out[1].background?.image === TOKEN, "a page showing a private picture (token) loses its snapshot, keeps its token");
ok(out[2].thumbnailDataUrl === undefined, "…also when the picture is still a signed link (the owner's live editor)");
ok(out[3] === noSnap, "a private page without a snapshot is unchanged");
ok(viaToken.thumbnailDataUrl === SNAP, "the input pages are not mutated (the owner's editor keeps its in-session snapshot)");

const red = redactPrivate([viaToken, viaSigned, plain]);
ok(red[0].background?.image === REDACTED_PRIVATE_TOKEN && red[1].objects[0].kind === "stamp" && (red[1].objects[0] as { src: string }).src === REDACTED_PRIVATE_TOKEN, "redactPrivate replaces tokens and signed links with the redacted token");
ok(!JSON.stringify(red).includes(OWNER) && !JSON.stringify(red).includes(SHA), "no owner id or picture hash survives redaction");
ok(tokenId(REDACTED_PRIVATE_TOKEN) !== null, "the redacted token keeps the token shape (the viewer shows its placeholder)");
ok((red[2].objects[0] as { src: string }).src === "https://example.test/a.png", "public pictures are untouched");

// Community templates (src/utils/templates.ts).
const { cleanPages, templateThumbnail } = await import("../../src/utils/templates");
const tpl = cleanPages([viaToken, plain, { ...viaSigned, fillDataUrl: SNAP, completedAt: "2026-12-19" }]);
ok(tpl[0].thumbnailDataUrl === undefined && tpl[0].background?.image === REDACTED_PRIVATE_TOKEN, "a template drops the private page's snapshot and redacts its reference");
ok(tpl[1].thumbnailDataUrl === SNAP, "a template keeps snapshots of ordinary pages");
ok(tpl[2].fillDataUrl === undefined && tpl[2].completedAt === undefined && tpl[2].thumbnailDataUrl === undefined, "a template still drops coloring progress");
ok(!JSON.stringify(tpl).includes(OWNER) && !JSON.stringify(tpl).includes(SHA), "nothing in a template names the owner or the private file");
ok(templateThumbnail([viaToken, plain]) === SNAP && templateThumbnail([viaToken]) === null, "the template's preview is never a private page's snapshot");

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nALL PASSED");
