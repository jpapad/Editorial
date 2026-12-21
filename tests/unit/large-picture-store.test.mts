// A 4K picture from the provider (a 4096×4096 PNG, tens of MB as a data URL) is decoded and stored
// without overflowing the regex engine's stack, and keeps its real 4096×4096 size. No network: storage is a fake.
import sharp from "sharp";
import { decodeDataUri, storePicture, type StorageLike } from "../../src/lib/serverAssets";
import { imageDimensions } from "../../src/lib/imageAsset";

let fails = 0;
const ok = (c: unknown, m: string) => { console.log(`${c ? "PASS" : "FAIL"} ${m}`); if (!c) fails++; };

// A gradient with fine grain, so the PNG is as large as a real 4K painting (tens of MB), not a few KB of flat colour.
const S = 4096, raw = Buffer.alloc(S * S * 3);
let h = 2166136261;
for (let i = 0; i < raw.length; i++) { h = Math.imul(h ^ i, 16777619); raw[i] = (((i / 3) % S) >> 4) + (h >>> 28); }
const png = await sharp(raw, { raw: { width: S, height: S, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer();
const uri = `data:image/png;base64,${png.toString("base64")}`;
ok(uri.length > 20_000_000, `the synthetic 4K data URL is large (${Math.round(uri.length / 1e6)} MB)`);

const d = decodeDataUri(uri);
ok(d && d.mime === "image/png" && d.bytes.equals(png), "a 4K data URL decodes to the exact bytes");
ok(decodeDataUri(uri.slice(0, -10) + "!!!!!!!!!!") === null, "a stray character in the payload is still refused");
ok(decodeDataUri("data:image/gif;base64,R0lGOD") === null && decodeDataUri("data:image/png;base64,") === null, "other types and an empty payload are still refused");
ok(decodeDataUri("data:image/png;base64,iVBO\nRw0K")?.mime === "image/png", "whitespace in the payload is still accepted");

let uploaded: Buffer | null = null;
const storage = { storage: { from: () => ({
  upload: async (_p: string, b: Buffer) => { uploaded = b; return { error: null }; },
  getPublicUrl: (p: string) => ({ data: { publicUrl: "http://local/" + p } }),
  createSignedUrl: async () => ({ data: null, error: new Error("no") }),
}) } } as unknown as StorageLike;
const stored = await storePicture(storage, "42b73c7d-aaf2-4550-a249-dbe6855d8a4e", uri);
const dims = uploaded ? imageDimensions(uploaded) : null;
ok(stored && uploaded && dims?.width === 4096 && dims?.height === 4096, `the 4K picture is stored at its real 4096×4096 (${dims?.width}×${dims?.height}, ${stored?.bytes} bytes)`);

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
