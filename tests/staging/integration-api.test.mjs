// REAL Supabase integration tests (native local staging, loopback only):
// Auth, RLS, private Storage, picture-book sessions, the image-job ledger,
// AI credits and the style library — through the real @supabase/supabase-js
// client, real GoTrue sessions, real PostgREST and real Storage. No mocks.
//
//   source ~/pagewright-staging-native/bin/sb-env.sh && node tests/staging/integration-api.test.mjs
// (run tests/staging/seed.mjs first)
import { createClient } from "@supabase/supabase-js";
import { API, ANON, check, finish, call, forgeJwt, sql, users } from "./lib.mjs";

const watchdog = setTimeout(() => { console.log("FAIL watchdog: integration-api exceeded 240 s"); process.exit(1); }, 240_000);
watchdog.unref();

const U = users();
const client = (jwt) => createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false }, ...(jwt ? { global: { headers: { Authorization: `Bearer ${jwt}` } } } : {}) });
async function session(name) {
  const c = client();
  const { data, error } = await c.auth.signInWithPassword({ email: U[name].email, password: U[name].password });
  if (error) throw new Error(`${name}: ${error.message}`);
  return { c, s: data.session, id: data.user.id };
}
const anon = client();
const A = await session("alice"), B = await session("bob"), C = await session("carol"), D = await session("dave"), ADM = await session("admin");
const aliceBook = U.alice.bookId, bobBook = U.bob.bookId;
const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6300010000050001" + "0d0a2db40000000049454e44ae426082", "hex");

console.log("── Auth");
check(A.s.access_token && A.id === U.alice.id, "alice signs in with her password (real GoTrue session)");
{
  const { error } = await client().auth.signInWithPassword({ email: U.alice.email, password: "wrong-password-123" });
  check(error && /invalid/i.test(error.message), "wrong password is refused", error?.message);
}
{
  const { error } = await client().auth.signInWithPassword({ email: "nobody@pw-staging.test", password: "whatever-123456" });
  check(Boolean(error), "unknown user is refused");
}
{
  const r = await call(`${API}/auth/v1/user`, { headers: { apikey: ANON, Authorization: `Bearer ${A.s.access_token}` } });
  check(r.status === 200 && r.body.email === U.alice.email, "GET /auth/v1/user with alice's token returns alice");
}
// Tampered and expired tokens.
{
  const [h, p, sig] = A.s.access_token.split(".");
  const claims = JSON.parse(Buffer.from(p, "base64url").toString());
  const tampered = `${h}.${Buffer.from(JSON.stringify({ ...claims, sub: U.bob.id })).toString("base64url")}.${sig}`;
  const r = await call(`${API}/rest/v1/books?select=id`, { headers: { apikey: ANON, Authorization: `Bearer ${tampered}` } });
  check(r.status === 401, "a tampered JWT (sub switched to bob, old signature) is rejected by REST", `HTTP ${r.status}`);
  const r2 = await call(`${API}/auth/v1/user`, { headers: { apikey: ANON, Authorization: `Bearer ${tampered}` } });
  check(r2.status === 401 || r2.status === 403, "the tampered JWT is rejected by Auth", `HTTP ${r2.status}`);
  const garbage = await call(`${API}/rest/v1/books?select=id`, { headers: { apikey: ANON, Authorization: "Bearer not.a.jwt" } });
  check(garbage.status === 401, "a malformed bearer token is rejected", `HTTP ${garbage.status}`);
  // Expiry: forge with the stack's signing secret — first prove a fresh forged token is accepted, then that an expired one is not.
  const alg = JSON.parse(Buffer.from(h, "base64url").toString()).alg;
  const secret = "super-secret-jwt-token-with-at-least-32-characters-long";
  const now = Math.floor(Date.now() / 1000);
  if (alg === "HS256") {
    const fresh = await forgeJwt({ ...claims, iat: now, exp: now + 300 }, secret);
    const ok = await call(`${API}/rest/v1/books?select=id`, { headers: { apikey: ANON, Authorization: `Bearer ${fresh}` } });
    if (ok.status === 200) {
      const expired = await forgeJwt({ ...claims, iat: now - 7200, exp: now - 3600 }, secret);
      const r3 = await call(`${API}/rest/v1/books?select=id`, { headers: { apikey: ANON, Authorization: `Bearer ${expired}` } });
      check(r3.status === 401, "an EXPIRED session token (valid signature, exp in the past) is rejected", `HTTP ${r3.status}`);
    } else console.log(`BLOCKED expired-token test: cannot mint a valid token (HTTP ${ok.status}); expiry not verifiable here`);
  } else {
    console.log(`BLOCKED expired-token test: session tokens are ${alg} (asymmetric) — cannot mint an expired one with a valid signature locally`);
  }
}
// Sign-out revokes the refresh token.
{
  const tmp = await session("dave");
  const rt = tmp.s.refresh_token;
  await tmp.c.auth.signOut();
  const r = await call(`${API}/auth/v1/token?grant_type=refresh_token`, { method: "POST", headers: { apikey: ANON, "content-type": "application/json" }, body: JSON.stringify({ refresh_token: rt }) });
  check(r.status === 400 || r.status === 401, "after sign-out the refresh token no longer works", `HTTP ${r.status}`);
}

console.log("── RLS: books and collaborators");
{
  const { data } = await anon.from("books").select("id");
  check(Array.isArray(data) && data.length === 0, "anonymous REST sees no books");
  const { error } = await anon.from("books").insert({ user_id: U.alice.id, title: "anon book" });
  check(Boolean(error), "anonymous REST cannot insert a book", error?.code);
  const own = await A.c.from("books").select("id");
  check(own.data?.length === 1 && own.data[0].id === aliceBook, "alice sees exactly her own book");
  const cross = await B.c.from("books").select("id").eq("id", aliceBook);
  check(cross.data?.length === 0, "bob cannot read alice's book");
  const upd = await B.c.from("books").update({ title: "hacked" }).eq("id", aliceBook).select("id");
  check((upd.data?.length ?? 0) === 0, "bob cannot update alice's book (0 rows)");
  const del = await B.c.from("books").delete().eq("id", aliceBook).select("id");
  check((del.data?.length ?? 0) === 0, "bob cannot delete alice's book (0 rows)");
  const spoof = await B.c.from("books").insert({ user_id: U.alice.id, title: "spoofed owner" });
  check(Boolean(spoof.error), "bob cannot create a book owned by alice (with-check)", spoof.error?.code);
  const cRead = await C.c.from("books").select("id").eq("id", aliceBook);
  check(cRead.data?.length === 1, "carol (editor) reads alice's shared book");
  const cUpd = await C.c.from("books").update({ title: "Synthetic book of alice" }).eq("id", aliceBook).select("id");
  check(cUpd.data?.length === 1, "carol (editor) can update the shared book");
  const dRead = await D.c.from("books").select("id").eq("id", aliceBook);
  check(dRead.data?.length === 1, "dave (viewer) reads the shared book");
  const dUpd = await D.c.from("books").update({ title: "viewer edit" }).eq("id", aliceBook).select("id");
  check((dUpd.data?.length ?? 0) === 0, "dave (viewer) cannot update it");
  const cDel = await C.c.from("books").delete().eq("id", aliceBook).select("id");
  check((cDel.data?.length ?? 0) === 0, "carol (editor) cannot delete alice's book");
  const cOther = await C.c.from("books").select("id").eq("id", bobBook);
  check(cOther.data?.length === 0, "carol cannot read bob's (unshared) book");
  const adm = await ADM.c.from("books").select("id");
  check(adm.data?.length === 2, "the app admin reads all books (admin policy)");
  const bRpc = await B.c.rpc("admin_list_users");
  check(Boolean(bRpc.error), "a non-admin cannot call admin_list_users", bRpc.error?.code);
  const aRpc = await ADM.c.rpc("admin_list_users");
  check(!aRpc.error && Array.isArray(aRpc.data) && aRpc.data.length === 5, "the admin can call admin_list_users", aRpc.error?.message);
  const mem = await B.c.from("book_members").select("user_id").eq("book_id", aliceBook);
  check(mem.data?.length === 0, "bob cannot list the members of alice's book");
}

console.log("── AI credits (usage ledger)");
let aliceEvent;
{
  const direct = await A.c.from("usage_events").select("id");
  check(Boolean(direct.error), "usage_events cannot be read directly by a user (no grant)", direct.error?.code);
  const anonCredit = await anon.rpc("consume_ai_credit", { credit_kind: "ai_image", credit_units: 1 });
  check(Boolean(anonCredit.error), "anonymous cannot consume an AI credit", anonCredit.error?.code);
  const before = Number(sql(`select count(*) from public.usage_events where user_id='${U.alice.id}' and not refunded`));
  const r = await A.c.rpc("consume_ai_credit", { credit_kind: "ai_image", credit_units: 1 });
  aliceEvent = r.data?.event_id;
  check(!r.error && r.data?.allowed === true && aliceEvent, "alice consumes 1 AI image credit (event recorded)", r.error?.message);
  const after = Number(sql(`select count(*) from public.usage_events where user_id='${U.alice.id}' and not refunded`));
  check(after === before + 1, "exactly one usage event was added");
  const bad = await A.c.rpc("consume_ai_credit", { credit_kind: "ai_image", credit_units: 50 });
  check(Boolean(bad.error), "an out-of-range credit request is refused");
  const steal = await B.c.rpc("refund_ai_credit", { credit_event: aliceEvent, refund_units: null });
  const stillCharged = sql(`select refunded from public.usage_events where id=${aliceEvent}`);
  check(stillCharged === "f", "bob cannot refund alice's credit event", steal.error?.code ?? "no effect");
  const ref = await A.c.rpc("refund_ai_credit", { credit_event: aliceEvent, refund_units: null });
  check(!ref.error && sql(`select refunded from public.usage_events where id=${aliceEvent}`) === "t", "alice's own refund marks the event refunded", ref.error?.message);
}

console.log("── Private Storage (book-private)");
const priv = (c) => c.storage.from("book-private");
const alicePath = `${U.alice.id}/staging-${Date.now()}.png`;
{
  const up = await priv(A.c).upload(alicePath, png, { contentType: "image/png", upsert: false });
  check(!up.error, "alice uploads into her own private folder", up.error?.message);
  const cross = await priv(B.c).upload(`${U.alice.id}/bob-was-here.png`, png, { contentType: "image/png" });
  check(Boolean(cross.error), "bob cannot upload into alice's private folder", cross.error?.message);
  const anonUp = await priv(anon).upload(`${U.alice.id}/anon.png`, png, { contentType: "image/png" });
  check(Boolean(anonUp.error), "anonymous cannot upload to the private bucket", anonUp.error?.message);
  const wrongType = await priv(A.c).upload(`${U.alice.id}/note-${Date.now()}.txt`, Buffer.from("hello"), { contentType: "text/plain" });
  check(Boolean(wrongType.error), "a non-image file is refused by the private bucket (mime allow-list)", wrongType.error?.message);
  const own = await priv(A.c).download(alicePath);
  check(!own.error && own.data && (await own.data.arrayBuffer()).byteLength === png.length, "alice downloads her own private picture");
  const bobDl = await priv(B.c).download(alicePath);
  check(Boolean(bobDl.error), "bob cannot download alice's private picture");
  const anonDl = await priv(anon).download(alicePath);
  check(Boolean(anonDl.error), "anonymous cannot download it");
  const pub = await call(`${API}/storage/v1/object/public/book-private/${alicePath}`);
  check(pub.status >= 400, "no public fallback: the public URL of a private picture fails", `HTTP ${pub.status}`);
  const bobList = await priv(B.c).list(U.alice.id);
  check((bobList.data?.length ?? 0) === 0, "bob lists nothing in alice's private folder");
  const bobSign = await priv(B.c).createSignedUrl(alicePath, 60);
  check(Boolean(bobSign.error) || !bobSign.data?.signedUrl, "bob cannot mint a signed URL for alice's picture", bobSign.error?.message);
  const signed = await priv(A.c).createSignedUrl(alicePath, 2);
  check(!signed.error && signed.data?.signedUrl, "alice mints a 2-second signed URL");
  const now1 = await call(signed.data.signedUrl);
  check(now1.status === 200, "the signed URL works immediately (no auth header needed)", `HTTP ${now1.status}`);
  const tampered = signed.data.signedUrl.replace(/token=([^&]+)/, (m, t) => `token=${t.slice(0, -4)}AAAA`);
  const bad = await call(tampered);
  check(bad.status >= 400, "a tampered signed URL fails", `HTTP ${bad.status}`);
  await new Promise((r) => setTimeout(r, 4000));
  const later = await call(signed.data.signedUrl);
  check(later.status >= 400, "the signed URL has EXPIRED after 4 s", `HTTP ${later.status}`);
  const bobDel = await priv(B.c).remove([alicePath]);
  const stillThere = await priv(A.c).download(alicePath);
  check(!stillThere.error, "bob cannot delete alice's private picture", bobDel.error?.message ?? `removed ${bobDel.data?.length ?? 0}`);
  const pubBucket = await A.c.storage.from("book-images").upload(`${U.bob.id}/alice-into-bob.png`, png, { contentType: "image/png" });
  check(Boolean(pubBucket.error), "alice cannot upload into bob's folder of the public bucket");
  const isPublic = sql(`select public from storage.buckets where id='book-private'`);
  check(isPublic === "f", "the book-private bucket is still private");
}

console.log("── Picture-book sessions (real client calls, as src/lib/pictureBookSessions.ts makes them)");
const sessions = (c) => c.from("picture_book_sessions");
let sid;
{
  const state = { v: 1, step: "story", setup: { idea: "synthetic idea" }, plan: null, sheets: {}, drafts: {}, finals: {}, jobs: {}, attempts: {} };
  const created = await sessions(A.c).insert({ title: "Synthetic session", state }).select("id").single();
  sid = created.data?.id;
  check(!created.error && sid, "create: alice starts a session (user_id defaults to auth.uid())", created.error?.message);
  check(sql(`select user_id from public.picture_book_sessions where id='${sid}'`) === U.alice.id, "the session is owned by alice");
  const saved = await sessions(A.c).update({ state: { ...state, step: "cast" }, updated_at: new Date().toISOString() }).eq("id", sid);
  check(!saved.error, "autosave: alice updates the state", saved.error?.message);
  const listed = await sessions(A.c).select("id, title, state, updated_at").eq("status", "active").order("updated_at", { ascending: false }).limit(10);
  check(listed.data?.[0]?.id === sid && listed.data[0].state.step === "cast", "pause/resume: the open session lists with its saved step");
  const bobSees = await sessions(B.c).select("id").eq("id", sid);
  check(bobSees.data?.length === 0, "bob cannot see alice's session");
  const bobUpd = await sessions(B.c).update({ title: "x" }).eq("id", sid).select("id");
  check((bobUpd.data?.length ?? 0) === 0, "bob cannot change alice's session");
  const bobSpoof = await sessions(B.c).insert({ user_id: U.alice.id, title: "spoof", state: {} });
  check(Boolean(bobSpoof.error), "bob cannot create a session owned by alice");
  const anonSees = await sessions(anon).select("id");
  check((anonSees.data?.length ?? 0) === 0, "anonymous sees no sessions");
  const big = await sessions(A.c).insert({ title: "too big", state: { blob: "x".repeat(600_000) } });
  check(Boolean(big.error), "a state over the size limit (inline pictures) is refused by the DB", big.error?.code);
  const arr = await sessions(A.c).insert({ title: "bad", state: [] });
  check(Boolean(arr.error), "a non-object state is refused");
  const badStatus = await sessions(A.c).update({ status: "paused" }).eq("id", sid);
  check(Boolean(badStatus.error), "an unknown status is refused");
  // Concurrent autosaves from two tabs: both succeed, the last write wins, nothing corrupts.
  const writes = await Promise.all([1, 2, 3, 4].map((n) => sessions(A.c).update({ state: { ...state, step: "drafts", n }, updated_at: new Date().toISOString() }).eq("id", sid)));
  check(writes.every((w) => !w.error), "4 concurrent autosaves all succeed");
  const n = Number(sql(`select state->>'n' from public.picture_book_sessions where id='${sid}'`));
  check([1, 2, 3, 4].includes(n), "the stored state is one complete write (no merge corruption)", `n=${n}`);
  const closed = await sessions(A.c).update({ status: "done" }).eq("id", sid);
  const open = await sessions(A.c).select("id").eq("status", "active");
  check(!closed.error && !(open.data ?? []).some((r) => r.id === sid), "closing (done) removes it from the open list");
}

console.log("── Image-job ledger (ai_image_jobs)");
{
  const jobs = (c) => c.from("ai_image_jobs");
  const key = `${sid}:page:1:0`;
  const first = await jobs(A.c).insert({ job_key: key, status: "running", request_hash: "hash-a" });
  check(!first.error, "alice claims a job key", first.error?.message);
  const dup = await jobs(A.c).insert({ job_key: key, status: "running", request_hash: "hash-a" });
  check(dup.error && /23505|duplicate/.test(`${dup.error.code} ${dup.error.message}`), "a second claim of the same key is a unique violation (→ 409 busy in claimJob)", dup.error?.code);
  const bobSame = await jobs(B.c).insert({ job_key: key, status: "running" });
  check(!bobSame.error, "bob's identical key is independent (keys are per user)", bobSame.error?.message);
  const bobRead = await jobs(B.c).select("job_key, status").eq("job_key", key);
  check(bobRead.data?.length === 1, "bob reads only his own row for that key");
  const anonRead = await jobs(anon).select("job_key");
  check((anonRead.data?.length ?? 0) === 0, "anonymous reads no jobs");
  const badStatus = await jobs(A.c).insert({ job_key: `${sid}:page:2:0`, status: "weird" });
  check(Boolean(badStatus.error), "an unknown job status is refused");
  const longKey = await jobs(A.c).insert({ job_key: "k".repeat(200), status: "running" });
  check(Boolean(longKey.error), "an over-long job key is refused");
  const bigResult = await jobs(A.c).update({ status: "done", result: { inline: "x".repeat(20_000) } }).eq("job_key", key);
  check(Boolean(bigResult.error), "an inline picture in a job result is refused (size check)");
}

console.log("── Style library (user_styles / style_favorites), as src/lib/styleStore.ts calls them");
{
  const style = { id: "custom-staging1", name: "Synthetic Style", version: 1, direction: "soft pencil", updatedAt: new Date().toISOString() };
  const up1 = await A.c.from("user_styles").upsert({ id: style.id, name: style.name, version: 1, style, updated_at: style.updatedAt }, { onConflict: "user_id,id" });
  check(!up1.error, "save a custom style (upsert on user_id,id)", up1.error?.message);
  const up2 = await A.c.from("user_styles").upsert({ id: style.id, name: style.name, version: 2, style: { ...style, version: 2, direction: "bolder pencil" }, updated_at: new Date().toISOString() }, { onConflict: "user_id,id" });
  const v = sql(`select version||':'||(style->>'direction') from public.user_styles where user_id='${U.alice.id}' and id='custom-staging1'`);
  check(!up2.error && v === "2:bolder pencil", "saving again stores version 2 in place", v);
  const badId = await A.c.from("user_styles").insert({ id: "watercolor", name: "x", style: {} });
  check(Boolean(badId.error), "a custom style cannot take a library preset's id");
  const big = await A.c.from("user_styles").insert({ id: "custom-bigstyle", name: "big", style: { blob: "x".repeat(20_000) } });
  check(Boolean(big.error), "an oversize style is refused");
  // Bob may have rows of his own from an earlier run (the check below creates one): what matters is that none of alice's are visible.
  const bobStyles = await B.c.from("user_styles").select("id, user_id");
  check(!bobStyles.error && (bobStyles.data ?? []).every((r) => r.user_id === U.bob.id) && sql(`select count(*) from public.user_styles where user_id='${U.alice.id}'`) !== "0", "bob sees none of alice's styles", JSON.stringify((bobStyles.data ?? []).map((r) => r.user_id === U.bob.id ? "bob" : "OTHER")));
  const bobOverwrite = await B.c.from("user_styles").upsert({ id: style.id, name: "bob's", version: 1, style: {} }, { onConflict: "user_id,id" });
  check(!bobOverwrite.error && sql(`select name from public.user_styles where user_id='${U.alice.id}' and id='custom-staging1'`) === "Synthetic Style", "bob saving the same id creates his own row and leaves alice's untouched");
  // A known start: alice's own favorites from an earlier run are removed (as alice, through RLS).
  await A.c.from("style_favorites").delete().in("style_id", ["watercolor", "custom-staging1"]);
  const fav = await A.c.from("style_favorites").insert({ style_id: "watercolor" });
  check(!fav.error, "alice stars a library style", fav.error?.message);
  const favDup = await A.c.from("style_favorites").insert({ style_id: "watercolor" });
  check(favDup.error && /23505|duplicate/.test(`${favDup.error.code} ${favDup.error.message}`), "starring twice is a duplicate (the app treats it as already starred)");
  const favCustom = await A.c.from("style_favorites").insert({ style_id: "custom-staging1" });
  check(!favCustom.error, "alice stars her custom style");
  const favBad = await A.c.from("style_favorites").insert({ style_id: "Bad Id!" });
  check(Boolean(favBad.error), "a malformed style id cannot be starred");
  const favs = await A.c.from("style_favorites").select("style_id");
  check(favs.data?.length === 2, "alice's favorites: 2");
  const bobFavs = await B.c.from("style_favorites").select("style_id");
  check((bobFavs.data ?? []).length === 0, "bob sees none of alice's favorites");
  const unstar = await A.c.from("style_favorites").delete().eq("style_id", "watercolor");
  check(!unstar.error, "un-starring works");
  const anonStyles = await anon.from("user_styles").select("id");
  check((anonStyles.data ?? []).length === 0, "anonymous sees no styles");
}

clearTimeout(watchdog);
finish("integration-api");
