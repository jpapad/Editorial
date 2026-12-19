// Runs sql/00_ALL.sql twice on PGlite (real Postgres, in-process) with a
// minimal stand-in for Supabase's auth schema, then exercises the RLS
// policies and functions as different users. Catches SQL that won't run
// or can't be re-run before it reaches the Supabase SQL Editor.
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";

let failures = 0;
const check = (cond, name, detail = "") => {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures++;
};

const db = new PGlite();
await db.exec(`
  create role anon; create role authenticated;
  create schema auth;
  create table auth.users (id uuid primary key, email text, created_at timestamptz default now(), last_sign_in_at timestamptz, email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to authenticated, anon;
`);

const all = fs.readFileSync(new URL("../sql/00_ALL.sql", import.meta.url), "utf8");
for (const run of [1, 2]) {
  try {
    await db.exec(all);
    check(true, `00_ALL.sql runs (${run === 1 ? "fresh database" : "again, on top of itself"})`);
  } catch (e) {
    check(false, `00_ALL.sql run ${run}`, `${e.message}${e.position ? ` (line ${all.slice(0, e.position).split("\n").length})` : ""}`);
    process.exit(1);
  }
}

const admin = "11111111-1111-4111-8111-111111111111";
const alice = "22222222-2222-4222-8222-222222222222";
const bob = "33333333-3333-4333-8333-333333333333";
await db.exec(`
  insert into auth.users (id, email) values ('${admin}', 'admin@x.gr'), ('${alice}', 'alice@x.gr'), ('${bob}', 'bob@x.gr');
  insert into public.app_admins values ('${admin}');
  grant select, insert, update, delete on public.books to authenticated;
`);
async function as(uid, sql) {
  await db.exec(uid ? `set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);` : `set role anon; select set_config('request.jwt.claim.sub', '', false);`);
  try {
    return (await db.query(sql)).rows;
  } finally {
    await db.exec("reset role");
  }
}
const fails = async (uid, sql) => as(uid, sql).then(() => false, () => true);

await as(alice, `insert into public.books (user_id, title, pages) values ('${alice}', 'Alice book', '[{"id":"p1","fillDataUrl":"x","completedAt":"y"},{"id":"p2","isBlankBack":true}]')`);
check((await as(alice, "select count(*)::int n from public.books"))[0].n === 1, "owner sees their book");
check((await as(bob, "select count(*)::int n from public.books"))[0].n === 0, "another user does not");
check((await as(admin, "select count(*)::int n from public.books"))[0].n === 1, "supervisor sees every book");
check(await fails(bob, `insert into public.books (user_id, title) values ('${alice}', 'forged')`), "can't create a book as someone else");
await as(alice, `update public.books set user_id = '${bob}'`).catch(() => {});
check((await as(alice, "select count(*)::int n from public.books"))[0].n === 1, "can't give a book away to another user");

check((await as(admin, "select * from public.admin_list_users()")).length === 3, "supervisor lists users");
check(await fails(bob, "select * from public.admin_list_users()"), "non-supervisor can't list users");
check(await fails(admin, `select public.admin_set_supervisor('${admin}', false)`), "supervisor can't remove their own access");

const consume = async () => (await as(bob, "select public.consume_ai_credit('ai_image', 8) r"))[0].r;
const c1 = await consume(), c2 = await consume(), c3 = await consume();
check(c1.allowed && c2.allowed && !c3.allowed && c3.used === 16, "AI limit: 20/month default, 8+8 allowed, third refused", JSON.stringify(c3));
await as(bob, `select public.refund_ai_credit(${c2.event_id})`);
check((await as(bob, "select public.my_ai_usage() r"))[0].r.used === 8, "refund gives the credit back");
check((await as(admin, "select public.my_ai_usage() r"))[0].r.limit === null, "supervisors have no AI limit");
await as(admin, `select public.admin_set_ai_limit('${bob}', 100)`);
check((await consume()).allowed, "raised limit takes effect");
check(await fails(bob, `select public.admin_set_ai_limit('${bob}', 1000)`), "users can't raise their own limit");

const token = (await as(alice, "insert into public.book_shares (book_id) select id from public.books limit 1 returning token"))[0].token;
const shared = (await as(null, `select public.get_shared_book('${token}') r`))[0].r;
check(shared.pages.length === 1 && !("fillDataUrl" in shared.pages[0]) && !("completedAt" in shared.pages[0]), "share link: anonymous child gets clean pages, no blank backs", JSON.stringify(shared.pages));
check(await fails(bob, "insert into public.book_shares (book_id) select id from public.books limit 1") || (await as(bob, "select count(*)::int n from public.book_shares"))[0].n === 0, "can't share someone else's book");
await as(alice, `update public.book_shares set revoked_at = now() where token = '${token}'`);
check((await as(null, `select public.get_shared_book('${token}') r`))[0].r === null, "revoked link returns nothing");

await as(alice, "insert into public.page_comments (book_id, page_id, body) select id, 'p1', 'nice' from public.books limit 1");
check((await as(admin, "select author_email from public.page_comments"))[0]?.author_email === "alice@x.gr", "comment author comes from the session");
check((await as(bob, "select count(*)::int n from public.page_comments"))[0].n === 0, "outsiders can't read comments");

await as(alice, "insert into public.book_templates (title, pages) values ('Tpl', '[]')");
check((await as(bob, "select count(*)::int n from public.book_templates"))[0].n === 1, "templates visible to every signed-in user");
check((await as(null, "select count(*)::int n from public.book_templates").catch(() => [{ n: 0 }]))[0].n === 0, "templates hidden from anonymous visitors");
await as(bob, "delete from public.book_templates");
check((await as(alice, "select count(*)::int n from public.book_templates"))[0].n === 1, "others can't delete your template");
await as(admin, "delete from public.book_templates");
check((await as(alice, "select count(*)::int n from public.book_templates"))[0].n === 0, "supervisor can remove any template");

// ---- 06_user_library: my stamps and book versions belong to their owner
await as(alice, `insert into public.user_stamps (id, name, preview, objects, width, height) values ('mine-1', 'Star', 'data:x', '[]', 10, 10)`);
check((await as(alice, "select count(*)::int n from public.user_stamps"))[0].n === 1 && (await as(bob, "select count(*)::int n from public.user_stamps"))[0].n === 0, "my stamps: only their owner sees them");
check((await as(admin, "select count(*)::int n from public.user_stamps"))[0].n === 0, "…not even a supervisor");
check(await fails(bob, `insert into public.user_stamps (user_id, id, preview, objects, width, height) values ('${alice}', 'forged', 'x', '[]', 1, 1)`), "can't save a stamp into someone else's library");
await as(bob, `insert into public.user_stamps (id, preview, objects, width, height) values ('mine-1', 'x', '[]', 1, 1)`);
check((await as(bob, "select count(*)::int n from public.user_stamps"))[0].n === 1, "two users may use the same stamp id");
await as(bob, "delete from public.user_stamps");
check((await as(alice, "select count(*)::int n from public.user_stamps"))[0].n === 1, "deleting your stamps leaves other people's alone");
check(await fails(null, "select count(*) from public.user_stamps"), "anonymous visitors can't read stamps");

const aliceBook = (await as(alice, "select id from public.books limit 1"))[0].id;
await as(alice, `insert into public.book_versions (id, book_id, title, page_count, signature, pages) values ('v1', '${aliceBook}', 'Alice book', 2, 'sig', '[]')`);
check((await as(alice, "select count(*)::int n from public.book_versions"))[0].n === 1 && (await as(bob, "select count(*)::int n from public.book_versions"))[0].n === 0, "versions: only their owner sees them");
check(await fails(bob, `insert into public.book_versions (id, book_id, pages) values ('v2', '${aliceBook}', '[]')`), "can't attach a version to someone else's book");
await db.exec(`insert into public.books (id, user_id, title) values ('44444444-4444-4444-8444-444444444444', '${alice}', 'Temp')`);
await as(alice, `insert into public.book_versions (id, book_id, pages) values ('v3', '44444444-4444-4444-8444-444444444444', '[]')`);
await db.exec(`delete from public.books where id = '44444444-4444-4444-8444-444444444444'`);
check((await as(alice, "select count(*)::int n from public.book_versions"))[0].n === 1, "deleting a book removes its versions");

// ---- 08_user_media: the media catalogue is private, and only for files in your own folder
await as(alice, `insert into public.user_media (path, url, name) values ('${alice}/abc.png', 'https://x/abc.png', 'Cow')`);
check((await as(alice, "select count(*)::int n from public.user_media"))[0].n === 1 && (await as(bob, "select count(*)::int n from public.user_media"))[0].n === 0 && (await as(admin, "select count(*)::int n from public.user_media"))[0].n === 0, "media: only its owner sees it");
check(await fails(bob, `insert into public.user_media (path, url) values ('${alice}/abc.png', 'https://x/abc.png')`), "can't catalogue a file from someone else's folder");
check(await fails(bob, `insert into public.user_media (user_id, path, url) values ('${alice}', '${alice}/z.png', 'u')`), "can't add to someone else's library");
check(await fails(alice, `insert into public.user_media (path, url) values ('${alice}/abc.png', 'https://x/abc.png')`), "the same picture can't be listed twice");
check(await fails(alice, `insert into public.user_media (path, url, source) values ('${alice}/q.png', 'u', 'stolen')`), "source is 'upload' or 'ai' only");
await as(bob, "delete from public.user_media");
check((await as(alice, "select count(*)::int n from public.user_media"))[0].n === 1, "others can't delete your pictures");

// ---- plans and bought credits (sql/09_billing.sql)
const usage = async (uid) => (await as(uid, "select public.my_ai_usage() r"))[0].r;
const take = async (uid, n) => (await as(uid, `select public.consume_ai_credit('ai_image', ${n}) r`))[0].r;
check((await usage(alice)).plan === "free" && (await usage(alice)).limit === 20 && (await usage(alice)).extra === 0, "a new account is on Free: 20 a month, no bought credits");
check(await fails(alice, `insert into public.subscriptions (user_id, plan) values ('${alice}', 'studio')`), "users can't give themselves a plan");
check(await fails(alice, `insert into public.credit_purchases (user_id, credits, stripe_session_id) values ('${alice}', 999, 'cs_fake')`), "users can't add credits themselves");
await db.exec(`insert into public.subscriptions (user_id, plan, status) values ('${alice}', 'pro', 'active')`);
check((await usage(alice)).plan === "pro" && (await usage(alice)).limit === 300, "an active Pro subscription raises the limit to 300");
await db.exec(`update public.subscriptions set status = 'canceled' where user_id = '${alice}'`);
check((await usage(alice)).plan === "free" && (await usage(alice)).limit === 20, "a cancelled subscription falls back to Free");
check((await as(bob, "select count(*)::int n from public.subscriptions"))[0].n === 0 && (await as(alice, "select count(*)::int n from public.subscriptions"))[0].n === 1, "each user reads only their own subscription");
await db.exec(`insert into public.credit_purchases (user_id, credits, stripe_session_id) values ('${alice}', 10, 'cs_1')`);
check((await db.query(`insert into public.credit_purchases (user_id, credits, stripe_session_id) values ('${alice}', 10, 'cs_1') on conflict (stripe_session_id) do nothing returning id`)).rows.length === 0, "the same Stripe session can't add credits twice");
const a1 = await take(alice, 10), a2 = await take(alice, 10);
check(a1.allowed && a2.allowed && (await usage(alice)).used === 20 && (await usage(alice)).extra === 10, "the monthly allowance is used first", JSON.stringify(await usage(alice)));
const a3 = await take(alice, 6);
check(a3.allowed && a3.extra === 4 && (await usage(alice)).used === 20, "then bought credits", JSON.stringify(a3));
const a4 = await take(alice, 6);
check(!a4.allowed && a4.extra === 4, "and when both run out, the request is refused", JSON.stringify(a4));
await as(alice, `select public.refund_ai_credit(${a3.event_id})`);
check((await usage(alice)).extra === 10, "a refund gives bought credits back too");

// ---- classes and families (sql/10_kid_groups.sql)
const kidBook = (await as(alice, `insert into public.books (user_id, title, pages) values ('${alice}', 'Farm', '[{"id":"k1","fillDataUrl":"owner","objects":[]},{"id":"k2","objects":[]},{"id":"kb","isBlankBack":true}]') returning id`))[0].id;
const bobBook = (await as(bob, `insert into public.books (user_id, title) values ('${bob}', 'Bob only') returning id`))[0].id;
const grp = (await as(alice, "insert into public.kid_groups (name) values ('Class 2B') returning id, code"))[0];
check(/^[A-HJ-KM-NP-Z2-9]{6}$/.test(grp.code), "a group gets a 6-letter code without look-alike characters", grp.code);
const [maria] = await as(alice, `insert into public.kid_members (group_id, name, avatar) values ('${grp.id}', 'Μαρία', 3) returning id, pin, token`);
await as(alice, `insert into public.kid_members (group_id, name) values ('${grp.id}', 'Νίκος')`);
check(maria.pin.length === 2 && maria.pin.every((n) => n >= 0 && n <= 8), "each child gets a two-picture password");
await as(alice, `insert into public.kid_group_books (group_id, book_id) values ('${grp.id}', '${kidBook}')`);
check(await fails(alice, `insert into public.kid_group_books (group_id, book_id) values ('${grp.id}', '${bobBook}')`), "can't give someone else's book to your class");
check(await fails(bob, `insert into public.kid_members (group_id, name) values ('${grp.id}', 'Intruder')`), "can't add children to someone else's group");
check((await as(bob, "select count(*)::int n from public.kid_members"))[0].n === 0 && (await as(null, "select count(*)::int n from public.kid_groups").catch(() => [{ n: -1 }]))[0].n <= 0, "others (and anonymous visitors) can't read groups or children");

const lookup = (await as(null, `select public.kid_group_lookup('${grp.code.toLowerCase()}') r`))[0].r;
check(lookup.name === "Class 2B" && lookup.members.length === 2 && !("pin" in lookup.members[0]) && !("token" in lookup.members[0]), "the join screen lists names and avatars only — no passwords, no tokens", JSON.stringify(lookup.members[0]));
check((await as(null, "select public.kid_group_lookup('ZZZZZZ') r"))[0].r === null, "an unknown code finds nothing");
const wrongPin = [(maria.pin[0] + 1) % 9, maria.pin[1]];
check((await as(null, `select public.kid_login('${grp.code}', '${maria.id}', array[${wrongPin}]) r`))[0].r === null, "wrong pictures: no token");
const kidToken = (await as(null, `select public.kid_login('${grp.code}', '${maria.id}', array[${maria.pin}]) r`))[0].r;
check(kidToken === maria.token, "right pictures: the child's token");

const home = (await as(null, `select public.kid_home('${kidToken}') r`))[0].r;
check(home.name === "Μαρία" && home.books.length === 1 && home.books[0].pages === 2 && home.books[0].done === 0, "the child's home lists the class's books with their page count (blank backs left out)", JSON.stringify(home.books));
const kb = (await as(null, `select public.kid_book('${kidToken}', '${kidBook}') r`))[0].r;
check(kb.pages.length === 2 && !("fillDataUrl" in kb.pages[0]) && Object.keys(kb.work).length === 0, "an assigned book comes clean: no owner's coloring");
check((await as(null, `select public.kid_book('${kidToken}', '${bobBook}') r`))[0].r === null, "a book not given to the class can't be opened");

const save = (page, done, fill = "data:fill") => as(null, `select public.kid_save('${kidToken}', '${kidBook}', '${page}', '${fill}', 'data:thumb', ${done}) r`).then((r) => r[0].r);
check((await save("k1", false)) === true && (await save("k1", true)) === true, "the child saves a page, then finishes it");
check((await save("nope", false)) === false, "a page that isn't in the book is refused");
check((await as(null, `select public.kid_save(gen_random_uuid(), '${kidBook}', 'k1', 'x', null, true) r`))[0].r === false, "a made-up token saves nothing");
check((await as(null, `select public.kid_save('${kidToken}', '${bobBook}', 'k1', 'x', null, true) r`))[0].r === false, "can't save into a book the class wasn't given");
const firstDone = (await db.query(`select completed_at from public.kid_work where page_id = 'k1'`)).rows[0].completed_at;
await save("k1", false, "data:fill2");
const row = (await db.query(`select fill, completed_at from public.kid_work where page_id = 'k1'`)).rows[0];
check(row.fill === "data:fill2" && String(row.completed_at) === String(firstDone), "coloring a finished page again keeps it finished");
check((await as(null, `select public.kid_home('${kidToken}') r`))[0].r.books[0].done === 1, "progress shows on the child's home");

check((await as(alice, "select count(*)::int n from public.kid_work"))[0].n === 1 && (await as(bob, "select count(*)::int n from public.kid_work"))[0].n === 0, "the grown-up sees the child's work; nobody else does");
await as(alice, `update public.kid_work set sticker = 4, comment = 'Μπράβο!' where page_id = 'k1'`);
check(await fails(alice, `update public.kid_work set fill = 'forged' where page_id = 'k1'`), "the grown-up can add a sticker and a note, not change the drawing");
await as(bob, `update public.kid_work set comment = 'hacked'`);
const after = (await as(null, `select public.kid_home('${kidToken}') r`))[0].r;
check(after.stickers.join() === "4" && after.notes[0].comment === "Μπράβο!", "the child sees the sticker and the note (and not another user's edit)", JSON.stringify(after.notes));
await as(alice, `update public.kid_members set token = gen_random_uuid() where id = '${maria.id}'`);
check((await as(null, `select public.kid_home('${kidToken}') r`))[0].r === null, "resetting the token signs the old device out");
await as(alice, `delete from public.kid_groups where id = '${grp.id}'`);
check((await db.query("select count(*)::int n from public.kid_work")).rows[0].n === 0, "deleting the group removes its children and their work");

// ---- working together (sql/11_book_members.sql)
const teamBook = (await as(alice, `insert into public.books (user_id, title, pages) values ('${alice}', 'Team book', '[]') returning id, updated_at`))[0];
const carol = "44444444-4444-4444-8444-444444444444";
await db.exec(`insert into auth.users (id, email) values ('${carol}', 'carol@x.gr')`);
check((await as(bob, `select public.book_role('${teamBook.id}') r`))[0].r === null && (await as(bob, `select count(*)::int n from public.books where id = '${teamBook.id}'`))[0].n === 0, "before an invite, others can't see the book");
check(await fails(bob, `insert into public.book_invites (book_id) values ('${teamBook.id}')`), "only the owner makes invite links");
const editInvite = (await as(alice, `insert into public.book_invites (book_id, role) values ('${teamBook.id}', 'editor') returning token`))[0].token;
const viewInvite = (await as(alice, `insert into public.book_invites (book_id, role) values ('${teamBook.id}', 'viewer') returning token`))[0].token;
check((await as(bob, `select public.accept_book_invite('${editInvite}') r`))[0].r === teamBook.id, "opening the editor link joins the book");
await as(carol, `select public.accept_book_invite('${viewInvite}')`);
check((await as(bob, `select public.book_role('${teamBook.id}') r`))[0].r === "editor" && (await as(carol, `select public.book_role('${teamBook.id}') r`))[0].r === "viewer" && (await as(alice, `select public.book_role('${teamBook.id}') r`))[0].r === "owner", "roles: owner, editor, viewer");
check((await as(alice, `select public.accept_book_invite('${editInvite}') r`))[0].r === teamBook.id && (await as(alice, "select count(*)::int n from public.book_members where user_id = auth.uid()"))[0].n === 0, "the owner opening their own link isn't added as a member");
await as(bob, `update public.books set title = 'Edited by Bob' where id = '${teamBook.id}'`);
check((await db.query(`select title from public.books where id = '${teamBook.id}'`)).rows[0].title === "Edited by Bob", "an editor can change the book");
await as(carol, `update public.books set title = 'Edited by Carol' where id = '${teamBook.id}'`);
check((await db.query(`select title from public.books where id = '${teamBook.id}'`)).rows[0].title === "Edited by Bob" && (await as(carol, `select count(*)::int n from public.books where id = '${teamBook.id}'`))[0].n === 1, "a viewer can read it but not change it");
check(await fails(bob, `update public.books set user_id = '${bob}' where id = '${teamBook.id}'`), "an editor can't take the book over");
check(await fails(alice, `update public.books set user_id = '${bob}' where id = '${teamBook.id}'`), "and the owner can't give it away by mistake");
await as(bob, `delete from public.books where id = '${teamBook.id}'`);
check((await db.query(`select count(*)::int n from public.books where id = '${teamBook.id}'`)).rows[0].n === 1, "an editor can't delete the book");
const sharedList = await as(bob, "select * from public.books_shared_with_me()");
check(sharedList.length === 1 && sharedList[0].role === "editor" && sharedList[0].book.title === "Edited by Bob", "'Shared with me' lists the book with my role");
check((await as(carol, "select count(*)::int n from public.book_members"))[0].n === 2, "members see who else is on the book");
await as(bob, `insert into public.page_comments (book_id, page_id, body) values ('${teamBook.id}', 'p1', 'Looks great')`);
check((await as(carol, "select count(*)::int n from public.page_comments where body = 'Looks great'"))[0].n === 1, "members read and write comments on the book");
await as(bob, `update public.book_members set role = 'editor' where user_id = '${carol}'`);
check((await as(carol, `select public.book_role('${teamBook.id}') r`))[0].r === "viewer", "only the owner changes roles");
await as(alice, `update public.book_invites set revoked_at = now() where token = '${editInvite}'`);
const dan = "55555555-5555-4555-8555-555555555555";
await db.exec(`insert into auth.users (id, email) values ('${dan}', 'dan@x.gr')`);
check((await as(dan, `select public.accept_book_invite('${editInvite}') r`))[0].r === null, "a turned-off link no longer works");
await as(carol, `delete from public.book_members where user_id = '${carol}'`);
check((await as(carol, `select public.book_role('${teamBook.id}') r`))[0].r === null, "a member can leave the book");
await as(carol, `select public.accept_book_invite('${viewInvite}')`);
await as(bob, "delete from public.book_members");
const left = (await db.query(`select user_id from public.book_members where book_id = '${teamBook.id}'`)).rows.map((r) => r.user_id);
check(left.length === 1 && left[0] === carol, "a member deleting 'everyone' only removes themselves", JSON.stringify(left));

// ---- error log (sql/12_app_errors.sql)
await as(null, "select public.log_app_error('client', 'TypeError: x is undefined', '/studio/editor', null, 'Safari')");
await as(null, "select public.log_app_error('client', 'TypeError: x is undefined', '/studio/editor')");
await as(null, `select public.log_app_error('client', '${"y".repeat(2000)}', '/kids')`);
await as(null, "select public.log_app_error('hacker', 'nope', '/')");
const errs = await as(admin, "select * from public.admin_recent_errors(10)");
const te = errs.find((e) => e.message.startsWith("TypeError"));
check(errs.length === 2 && te.hits === 2 && te.user_agent === "Safari", "the same error twice is one row with a count; unknown sources are ignored", JSON.stringify(errs.map((e) => [e.message.slice(0, 12), e.hits])));
check(errs.every((e) => e.message.length <= 500), "messages are cut to a bounded length");
check(await fails(bob, "select * from public.admin_recent_errors(10)") && await fails(null, "select count(*) from public.app_errors"), "only supervisors read the error log");
await as(admin, `select public.admin_clear_error(${te.id})`);
check((await as(admin, "select count(*)::int n from public.admin_recent_errors(10)"))[0].n === 1, "a supervisor clears a fixed error");

const stats = (await as(admin, "select public.admin_stats() r"))[0].r;
const userCount = (await db.query("select count(*)::int n from auth.users")).rows[0].n;
check(stats.users === userCount && stats.daily.length === 30, "admin_stats", `users ${stats.users} of ${userCount}, ${stats.daily.length} days`);

// ---- Google credit counter (sql/13_ai_spend.sql)
const credits = async () => (await as(admin, "select public.admin_ai_credits('google') r"))[0].r;
const fresh = await credits();
check(Number(fresh.budget_usd) === 300 && fresh.expires_on === "2027-03-16" && Number(fresh.spent_usd) === 0 && fresh.daily.length === 30, "the Google credit starts at $300 until 2027-03-16, nothing spent", JSON.stringify({ b: fresh.budget_usd, e: fresh.expires_on, s: fresh.spent_usd }));
const ev = (await as(admin, "select public.consume_ai_credit('ai_image', 2) r"))[0].r.event_id;
const spend = (uid, event, usd, model = "gemini-2.5-flash-image") => as(uid, `select public.record_ai_spend(${event}, '${model}', 40, 1290, ${usd}) r`).then((r) => r[0].r);
check((await spend(admin, ev, 0.039)) && (await spend(admin, ev, 0.134, "gemini-3-pro-image")), "each reserved picture records its cost");
check(!(await spend(admin, ev, 0.039)), "no more cost rows than pictures reserved");
check(!(await spend(alice, ev, 0.5)), "nobody records a cost against someone else's reservation");
check(!(await spend(admin, ev, 5)) && !(await spend(admin, 999999, 0.1)), "absurd costs and unknown reservations are refused");
check(await fails(null, `select public.record_ai_spend(${ev}, 'x', 1, 1, 0.1)`) && await fails(alice, "select count(*) from public.ai_spend"), "signed out can't record; nobody reads the table directly");
const spent = await credits();
check(Math.abs(Number(spent.spent_usd) - 0.173) < 1e-9 && spent.images === 2 && Math.abs(Number(spent.remaining_usd) - 299.827) < 1e-9 && Math.abs(Number(spent.today_usd) - 0.173) < 1e-9, "spent, left and today add up", JSON.stringify({ s: spent.spent_usd, r: spent.remaining_usd, t: spent.today_usd }));
check(spent.by_model.length === 2 && spent.by_model[0].model === "gemini-3-pro-image" && spent.daily.at(-1).images === 2, "broken down per model and per day", JSON.stringify(spent.by_model));
check(await fails(bob, "select public.admin_ai_credits('google')") && await fails(bob, "select public.admin_set_ai_credit_budget('google', 1000, null)") && await fails(bob, "select public.ai_credit_summary('google')"), "only supervisors see or change the credit");
check((await as(bob, "select public.ai_credit_ok('google') r"))[0].r === true, "with credit left, the routes may use Google");
await as(admin, "select public.admin_set_ai_credit_budget('google', 1.1, '2027-03-16')");
check((await as(bob, "select public.ai_credit_ok('google') r"))[0].r === false, "under $1 left: the routes stop using Google");
await as(admin, "select public.admin_set_ai_credit_budget('google', 300, current_date - 1)");
check((await as(bob, "select public.ai_credit_ok('google') r"))[0].r === false, "past the end date: the routes stop using Google");
check((await as(bob, "select public.ai_credit_ok('other') r"))[0].r === true, "a provider with no budget row isn't limited");
await as(admin, "select public.admin_set_ai_credit_budget('google', 300, '2027-03-16')");
check(await fails(admin, "select public.admin_set_ai_credit_budget('google', -5, null)"), "a negative budget is refused");

// ---- Gemini text on the counter (sql/14_ai_text_spend.sql)
const textSpend = (uid, usd) => as(uid, `select public.record_ai_text_spend('gemini-4-carbon', 2000, 3000, ${usd}) r`).then((r) => r[0].r);
check((await textSpend(alice, 0.068)) && (await textSpend(alice, 0.002)), "a signed-in user's text requests are recorded");
check(!(await textSpend(alice, 0.9)) && await fails(null, "select public.record_ai_text_spend('x', 1, 1, 0.01)"), "over $0.50 a request, or signed out: refused");
const mixed = await credits();
check(mixed.images === 2 && mixed.text_requests === 2 && Math.abs(Number(mixed.text_usd) - 0.07) < 1e-9 && Math.abs(Number(mixed.image_usd) - 0.173) < 1e-9 && Math.abs(Number(mixed.spent_usd) - 0.243) < 1e-9, "pictures and text are counted apart, and both come off the credit", JSON.stringify({ i: mixed.images, t: mixed.text_requests, tu: mixed.text_usd, iu: mixed.image_usd, s: mixed.spent_usd }));
check(mixed.by_model.some((m) => m.model === "gemini-4-carbon" && m.kind === "text" && m.images === 2), "the per-model list says which rows are text");
await db.exec(`insert into public.ai_spend (user_id, kind, model, cost_usd, created_at) select '${bob}', 'text', 'm', 0.001, now() from generate_series(1, 120)`);
check(!(await textSpend(bob, 0.001)), "at most 120 text requests an hour per user");

// ---- Ready-made page library (sql/15_page_library.sql)
await db.exec("grant select on public.page_library to anon, authenticated; grant insert, delete on public.page_library to authenticated;");
const libRow = (cat, subj) => `insert into public.page_library (category, subject, src, width, height) values ('${cat}', '${subj}', 'https://x.supabase.co/storage/v1/object/public/book-images/a/1.svg', 864, 1184) returning id, created_by`;
const lib1 = (await as(admin, libRow("Farm", "a cow")))[0];
await as(admin, libRow("Farm", "a pig")); await as(admin, libRow("Ocean", "a whale"));
check(lib1.created_by === admin, "a supervisor adds library pages (recorded as theirs)");
check(await fails(alice, libRow("Farm", "forged")), "other users can't add library pages");
check((await as(null, "select count(*)::int n from public.page_library"))[0].n === 3 && (await as(bob, "select count(*)::int n from public.page_library"))[0].n === 3, "everyone, signed out too, browses the library");
const cats = await as(null, "select * from public.page_library_categories()");
check(cats.length === 2 && cats[0].category === "Farm" && Number(cats[0].pages) === 2, "pages per category", JSON.stringify(cats));
await as(alice, `delete from public.page_library where id = '${lib1.id}'`);
check((await as(admin, "select count(*)::int n from public.page_library"))[0].n === 3, "other users can't remove library pages");
await as(admin, `delete from public.page_library where id = '${lib1.id}'`);
check((await as(admin, "select count(*)::int n from public.page_library"))[0].n === 2, "a supervisor removes a library page");
check(await fails(admin, "insert into public.page_library (category, subject, src, width, height) values ('Farm', 'x', 'javascript:alert(1)', 1, 1)"), "only http(s) picture links are accepted");

// Series: a saved cast and look, only ever the owner's.
await as(alice, `insert into public.book_series (name, look) values ('Λένα', '{"style":"watercolor","cast":[{"id":"lena","name":"Λένα","look":"a girl"}]}')`);
check((await as(alice, "select user_id = auth.uid() mine, look->>'style' s from public.book_series"))[0]?.mine === true, "a series is saved as the user's own");
check((await as(bob, "select count(*)::int n from public.book_series"))[0].n === 0, "others don't see it");
check(await fails(bob, `insert into public.book_series (user_id, name) values ('${alice}', 'forged')`), "can't save a series as someone else");
check(await fails(alice, "insert into public.book_series (name, look) values ('x', '[]')"), "a series' look is an object");
await as(bob, "delete from public.book_series");
check((await as(alice, "select count(*)::int n from public.book_series"))[0].n === 1, "others can't delete it");

// Unfinished picture books (sql/17): only ever the owner's.
await as(alice, `insert into public.picture_book_sessions (title, state) values ('Η Λένα', '{"v":1,"step":"story"}')`);
check((await as(alice, "select user_id = auth.uid() mine, status from public.picture_book_sessions"))[0]?.mine === true && (await as(alice, "select status from public.picture_book_sessions"))[0].status === "active", "a session is saved as the user's own, active");
check((await as(bob, "select count(*)::int n from public.picture_book_sessions"))[0].n === 0, "others don't see it");
check(await fails(bob, `insert into public.picture_book_sessions (user_id, title) values ('${alice}', 'forged')`), "can't start a session as someone else");
check(await fails(alice, "insert into public.picture_book_sessions (title, state) values ('x', '[]')") && await fails(alice, "insert into public.picture_book_sessions (title, status) values ('x', 'published')"), "a session's state is an object, its status one of three");
await as(bob, "update public.picture_book_sessions set status = 'cancelled'");
check((await as(alice, "select status from public.picture_book_sessions"))[0].status === "active", "others can't close it");
check(await fails(alice, `insert into public.picture_book_sessions (title, state) values ('big', jsonb_build_object('x', repeat('a', 600000)))`), "a session can't hold pictures (its state stays small)");

// The picture-job ledger (sql/17): one row per user and key, only the owner's.
await as(alice, "insert into public.ai_image_jobs (job_key, status) values ('s:page:p0:0', 'running')");
check(await fails(alice, "insert into public.ai_image_jobs (job_key, status) values ('s:page:p0:0', 'running')"), "a key is claimed once (a second claim fails)");
await as(bob, "insert into public.ai_image_jobs (job_key, status) values ('s:page:p0:0', 'running')");
check((await as(bob, "select count(*)::int n from public.ai_image_jobs"))[0].n === 1, "the same key in another account is a separate job");
await as(bob, "update public.ai_image_jobs set status = 'done', result = '{\"asset\":{}}'");
check((await as(alice, "select status from public.ai_image_jobs"))[0].status === "running", "others can't mark your job done");
check(await fails(alice, "update public.ai_image_jobs set status = 'paid'") && await fails(alice, `insert into public.ai_image_jobs (user_id, job_key, status) values ('${bob}', 'x', 'done')`), "only the three statuses, and never as someone else");

// ---- ledger: the request a key was claimed for (phase 1A.1)
await as(alice, "update public.ai_image_jobs set request_hash = 'abc123'");
check((await as(alice, "select request_hash from public.ai_image_jobs"))[0].request_hash === "abc123", "a job remembers the request it was claimed for");

// ---- 18: style library
await as(alice, `insert into public.user_styles (id, name, style) values ('custom-abcd1234', 'Θάλασσα', '{"masterPrompt":"soft sea light"}')`);
check((await as(alice, "select version, user_id = auth.uid() mine from public.user_styles"))[0]?.mine === true, "a style is saved as the user's own");
check((await as(bob, "select count(*)::int n from public.user_styles"))[0].n === 0, "others don't see your styles");
check(await fails(bob, `insert into public.user_styles (user_id, id, name, style) values ('${alice}', 'custom-zzzz1111', 'x', '{}')`), "can't save a style as someone else");
await as(bob, "update public.user_styles set name = 'stolen'");
await as(bob, "delete from public.user_styles");
check((await as(alice, "select name from public.user_styles"))[0]?.name === "Θάλασσα", "others can't change or delete your style");
await as(alice, "update public.user_styles set version = version + 1, style = '{\"masterPrompt\":\"warmer\"}'");
check((await as(alice, "select version from public.user_styles"))[0].version === 2, "saving again bumps the version");
check(await fails(alice, "insert into public.user_styles (id, name, style) values ('magical-watercolor', 'x', '{}')"), "a user's style can't take a library preset's id");
check(await fails(alice, "insert into public.user_styles (id, name, style) values ('custom-big00001', 'x', '[]')") && await fails(alice, `insert into public.user_styles (id, name, style) values ('custom-big00002', 'x', jsonb_build_object('x', repeat('a', 20000)))`), "a style is a small object");
check(await fails(alice, "insert into public.user_styles (id, name, style) values ('custom-noname01', '', '{}')"), "a style has a name");
await as(alice, "insert into public.style_favorites (style_id) values ('paper-craft')");
check(await fails(alice, "insert into public.style_favorites (style_id) values ('paper-craft')"), "a style is a favorite once");
check((await as(bob, "select count(*)::int n from public.style_favorites"))[0].n === 0, "others don't see your favorites");
check(await fails(bob, `insert into public.style_favorites (user_id, style_id) values ('${alice}', 'clay-illustration')`), "can't star for someone else");
await as(bob, "delete from public.style_favorites");
check((await as(alice, "select count(*)::int n from public.style_favorites"))[0].n === 1, "others can't remove your favorites");

// sql/19: Visual Style Bibles — a draft plus immutable approved versions.
const fp = "0123456789abcdef";
const [{ id: bible }] = await as(alice, `insert into public.visual_bibles (name, draft) values ('Fox Bible', '{"name":"Fox Bible","characters":[{"id":"fenn","name":"Fenn"}]}') returning id`);
check((await as(alice, "select user_id = auth.uid() mine, latest_version v from public.visual_bibles"))[0]?.mine === true, "a Visual Bible is saved as the user's own, with no version yet");
check((await as(bob, "select count(*)::int n from public.visual_bibles"))[0].n === 0, "others don't see your Visual Bibles");
check(await fails(bob, `insert into public.visual_bibles (user_id, name) values ('${alice}', 'forged')`), "can't create a Visual Bible as someone else");
check(await fails(alice, "insert into public.visual_bibles (name, draft) values ('x', '[]')") && await fails(alice, `insert into public.visual_bibles (name, draft) values ('x', jsonb_build_object('x', repeat('a', 300000)))`), "a Bible's draft is an object under 256 KB");
const [{ id: bobSeries }] = await as(bob, "insert into public.book_series (name) values ('Bob series') returning id");
check(await fails(alice, `update public.visual_bibles set series_id = '${bobSeries}' where id = '${bible}'`), "a Bible can't be linked to someone else's series");
const [{ id: aliceSeries }] = await as(alice, "select id from public.book_series limit 1");
await as(alice, `update public.visual_bibles set series_id = '${aliceSeries}' where id = '${bible}'`);
check((await as(alice, "select series_id::text s from public.visual_bibles"))[0].s === aliceSeries, "a Bible links to the user's own series");

const v1 = (await as(alice, `select public.approve_visual_bible('${bible}', '{"name":"Fox Bible","v":1}', '${fp}') v`))[0].v;
const v2 = (await as(alice, `select public.approve_visual_bible('${bible}', '{"name":"Fox Bible","v":2}', '${fp}') v`))[0].v;
check(v1 === 1 && v2 === 2, "approving numbers the versions 1, 2", `${v1}, ${v2}`);
check((await as(alice, "select latest_version v, draft->>'v' d from public.visual_bibles"))[0].v === 2, "the Bible knows its latest version");
check(await fails(bob, `select public.approve_visual_bible('${bible}', '{"x":1}', '${fp}')`), "someone else can't approve your Bible");
check(await fails(null, `select public.approve_visual_bible('${bible}', '{"x":1}', '${fp}')`), "signed out can't approve");
check(await fails(alice, `select public.approve_visual_bible('${bible}', '[]', '${fp}')`) && await fails(alice, `select public.approve_visual_bible('${bible}', '{}', 'not-a-fingerprint')`), "approve checks the content and the fingerprint");
check(await fails(alice, `update public.visual_bible_versions set content = '{"hacked":true}'`), "an approved version can't be changed (no update)");
check(await fails(alice, `insert into public.visual_bible_versions (bible_id, version, user_id, content, fingerprint) values ('${bible}', 99, '${alice}', '{}', '${fp}')`), "versions are added only by approving");
check(await fails(alice, "delete from public.visual_bible_versions"), "an approved version can't be deleted on its own");
check((await as(alice, "select content->>'v' v from public.visual_bible_versions where version = 1"))[0].v === "1", "version 1 is still what was approved");
check((await as(bob, "select count(*)::int n from public.visual_bible_versions"))[0].n === 0, "others don't see your versions");
await as(alice, `update public.visual_bibles set draft = '{"name":"Fox Bible","v":"draft"}'`);
check((await as(alice, "select string_agg(content->>'v', ',' order by version) v from public.visual_bible_versions"))[0].v === "1,2", "editing the draft leaves the approved versions alone");
await as(bob, "delete from public.visual_bibles");
check((await as(alice, "select count(*)::int n from public.visual_bibles"))[0].n === 1, "others can't delete your Bible");
await as(alice, "delete from public.book_series");
check((await as(alice, "select series_id from public.visual_bibles"))[0].series_id === null, "deleting the series keeps the Bible (unlinked)");
await as(alice, "delete from public.visual_bibles");
check((await as(alice, "select count(*)::int n from public.visual_bible_versions"))[0].n === 0, "deleting the Bible removes its versions");

// sql/20: art direction storyboards — immutable approved versions per book session.
console.log("── sql/20 art_direction_versions");
const [{ id: pbSession }] = await as(alice, `insert into public.picture_book_sessions (title, state) values ('Pip', '{"v":1,"step":"story"}') returning id`);
const [{ id: bobSession }] = await as(bob, `insert into public.picture_book_sessions (title, state) values ('Bob', '{"v":1,"step":"story"}') returning id`);
const sbfp = "0123456789abcdef";
const d1 = (await as(alice, `select public.approve_art_direction('${pbSession}', '{"scenes":[],"v":1}', '${sbfp}') v`))[0].v;
const d2 = (await as(alice, `select public.approve_art_direction('${pbSession}', '{"scenes":[],"v":2}', '${sbfp}') v`))[0].v;
check(d1 === 1 && d2 === 2, "approving a storyboard numbers its versions 1, 2…", `${d1}, ${d2}`);
check((await as(alice, `select public.approve_art_direction('${pbSession}', '{"v":3}', '${sbfp}') v`))[0].v === 3 && (await as(bob, `select public.approve_art_direction('${bobSession}', '{"v":1}', '${sbfp}') v`))[0].v === 1, "each book numbers its own storyboard versions");
check(await fails(bob, `select public.approve_art_direction('${pbSession}', '{"x":1}', '${sbfp}')`), "someone else can't approve your storyboard");
check(await fails(null, `select public.approve_art_direction('${pbSession}', '{"x":1}', '${sbfp}')`), "signed out can't approve a storyboard");
check(await fails(alice, `select public.approve_art_direction('${pbSession}', '[]', '${sbfp}')`) && await fails(alice, `select public.approve_art_direction('${pbSession}', '{}', 'nope')`) && await fails(alice, `select public.approve_art_direction('${pbSession}', jsonb_build_object('x', repeat('a', 300000)), '${sbfp}')`), "approve checks the content (an object under 256 KB) and the fingerprint");
check(await fails(alice, `select public.approve_art_direction('${bobSession}', '{"x":1}', '${sbfp}')`), "you can't approve a storyboard into someone else's book");
check(await fails(alice, `update public.art_direction_versions set content = '{"hacked":true}'`), "an approved storyboard can't be changed (no update)");
check(await fails(alice, `insert into public.art_direction_versions (session_id, version, user_id, content, fingerprint) values ('${pbSession}', 99, '${alice}', '{}', '${sbfp}')`), "storyboard versions are added only by approving");
check(await fails(alice, "delete from public.art_direction_versions"), "an approved storyboard can't be deleted on its own");
check((await as(alice, "select string_agg(content->>'v', ',' order by version) v from public.art_direction_versions"))[0].v === "1,2,3", "the user sees their own versions, unchanged");
check((await as(bob, "select count(*)::int n from public.art_direction_versions"))[0].n === 1, "others see only their own storyboards");
await as(alice, `update public.picture_book_sessions set state = '{"v":1,"step":"drafts"}' where id = '${pbSession}'`);
check((await as(alice, "select count(*)::int n from public.art_direction_versions"))[0].n === 3, "editing the book's session leaves the approved storyboards alone");
await as(alice, `delete from public.picture_book_sessions where id = '${pbSession}'`);
check((await as(alice, "select count(*)::int n from public.art_direction_versions"))[0].n === 0, "deleting the book's session removes its storyboards");

// sql/21: picture quality reviews — tied to one picture (id + sha256), state moved only by decisions, append-only log.
console.log("── sql/21 image_quality_reviews");
const sha = "a".repeat(64), sha2 = "b".repeat(64);
const aliceAsset = `book-images/${alice}/${sha}.png`;
const findings = (extra = []) => JSON.stringify([
  { code: "tech.decode", category: "technical", result: "passed", severity: "info", method: "automatic", message: "ok" },
  { code: "char.pip.mark", category: "character", result: "not_evaluated", severity: "major", method: "manual", message: "Pip's notch" },
  ...extra,
]).replaceAll("'", "''");
const ins = (uid, asset, sha_, f = findings(), state = "") => as(uid, `insert into public.image_quality_reviews (subject, asset_id, image_sha256, category, engine_version, findings${state ? ", state" : ""}) values ('page:1', '${asset}', '${sha_}', 'picture-book', 'qc-test', '${f}'${state ? `, '${state}'` : ""}) returning id, state`);
const [rv] = await ins(alice, aliceAsset, sha);
check(rv && rv.state === "needs_review", "a review of the user's own picture is recorded; an open manual item makes it 'needs review'", JSON.stringify(rv));
check(await fails(alice, `insert into public.image_quality_reviews (subject, asset_id, image_sha256, category, engine_version, state) values ('page:1', '${aliceAsset.replace(sha, sha2)}', '${sha2}', 'picture-book', 'qc-test', 'approved')`), "a review can't be created already approved (state isn't writable)");
check(await fails(alice, `insert into public.image_quality_reviews (subject, asset_id, image_sha256, category, engine_version) values ('page:2', '${aliceAsset.replace(sha, sha2)}', '${sha}', 'picture-book', 'qc-test')`), "the recorded hash must be the hash in the picture's id");
check(await fails(alice, `insert into public.image_quality_reviews (subject, asset_id, image_sha256, category, engine_version) values ('page:3', 'book-images/${bob}/${sha}.png', '${sha}', 'picture-book', 'qc-test')`), "no review of a picture in someone else's folder");
check(await fails(alice, `insert into public.image_quality_reviews (subject, asset_id, image_sha256, category, engine_version) values ('page:1', '${aliceAsset}', '${sha}', 'picture-book', 'qc-test')`), "one review per picture per engine version");
check((await as(bob, "select count(*)::int n from public.image_quality_reviews"))[0].n === 0, "others don't see your reviews");
check(await fails(alice, `update public.image_quality_reviews set state = 'approved' where id = '${rv.id}'`), "the state can't be set directly — only a decision moves it");
check(await fails(alice, `update public.image_quality_reviews set asset_id = '${aliceAsset.replace(sha, sha2)}', image_sha256 = '${sha2}' where id = '${rv.id}'`), "a review can't be moved to another picture");
const decide = (uid, d, cols = "", vals = "") => as(uid, `insert into public.image_review_decisions (review_id, decision${cols ? ", " + cols : ""}) values ('${rv.id}', '${d}'${vals ? ", " + vals : ""}) returning resulting_state`);
check(await fails(alice, `insert into public.image_review_decisions (review_id, decision) values ('${rv.id}', 'approve')`), "approving with an open item and no reason is refused");
check(await fails(bob, `insert into public.image_review_decisions (review_id, decision, reason) values ('${rv.id}', 'approve', 'looks fine')`), "someone else can't decide on your review");
const [ann] = await decide(alice, "annotate", "finding_code, annotation", `'char.pip.mark', '{"answer":"obscured","note":"ear behind the leaf"}'`);
const afterAnn = (await as(alice, `select f from public.image_quality_reviews r, jsonb_array_elements(r.findings) f where r.id = '${rv.id}' and f->>'code' = 'char.pip.mark'`))[0].f;
check(ann.resulting_state === "needs_review" && afterAnn.human.answer === "obscured" && afterAnn.result === "not_evaluated", "a manual answer 'obscured' is recorded — and stays undecided (obscured is not missing)", JSON.stringify(afterAnn));
await decide(alice, "annotate", "finding_code, annotation", `'char.pip.mark', '{"answer":"missing"}'`);
check((await as(alice, `select f->>'result' r from public.image_quality_reviews q, jsonb_array_elements(q.findings) f where q.id = '${rv.id}' and f->>'code' = 'char.pip.mark'`))[0].r === "failed", "'missing' fails the item");
check(await fails(alice, `insert into public.image_review_decisions (review_id, decision, finding_code, annotation) values ('${rv.id}', 'annotate', 'tech.decode', '{"answer":"present"}')`), "an automatic finding can't be 'answered' by hand");
check(await fails(alice, `insert into public.image_review_decisions (review_id, decision, finding_code) values ('${rv.id}', 'override', 'char.pip.mark')`), "an override without a reason is refused");
const [ov] = await decide(alice, "override", "finding_code, reason", `'char.pip.mark', 'the notch is hidden by the pose in this shot'`);
check(ov.resulting_state === "needs_review", "an override with a reason is recorded");
const [ap] = await decide(alice, "approve");
check(ap.resulting_state === "approved" && (await as(alice, `select state from public.image_quality_reviews where id = '${rv.id}'`))[0].state === "approved", "with nothing left open, approve works without a reason");
const [rc] = await decide(alice, "request_correction", "reason", `'Pip''s left-ear notch'`);
check(rc.resulting_state === "correction_requested", "a correction can be requested later (the log keeps every step)");
check(await fails(alice, "update public.image_review_decisions set decision = 'approve'") && await fails(alice, "delete from public.image_review_decisions"), "decisions can't be changed or deleted (append-only)");
check((await as(alice, `select string_agg(resulting_state, ',' order by id) s from public.image_review_decisions where review_id = '${rv.id}'`))[0].s === "needs_review,needs_review,needs_review,approved,correction_requested", "the log keeps the state after each decision");
// A hard technical failure: never approved, never overridden.
const [hard] = await ins(alice, aliceAsset.replace(sha, sha2), sha2, findings([{ code: "tech.blank", category: "technical", result: "failed", severity: "critical", method: "automatic", message: "empty", hard: true }]));
check(await fails(alice, `insert into public.image_review_decisions (review_id, decision, reason) values ('${hard.id}', 'approve', 'I like it anyway')`), "a hard technical failure can't be approved, even with a reason");
check(await fails(alice, `insert into public.image_review_decisions (review_id, decision, finding_code, reason) values ('${hard.id}', 'override', 'tech.blank', 'ignore it')`), "a hard technical failure can't be overridden");
check((await as(alice, `insert into public.image_review_decisions (review_id, decision) values ('${hard.id}', 'reject') returning resulting_state`))[0].resulting_state === "rejected", "it can be rejected");
await as(alice, `delete from public.image_quality_reviews where id = '${hard.id}'`);
check((await as(alice, `select count(*)::int n from public.image_review_decisions where review_id = '${hard.id}'`))[0].n === 0, "deleting a review removes its decisions with it");

// sql/22: a share link and a classroom never carry a private picture's reference (owner id, path, signed link).
console.log("── sql/22 private references redacted from shares");
{
  const sha22 = "d".repeat(64);
  const tok = `pw-private:book-private/${alice}/${sha22}.png`;
  const signed = `http://127.0.0.1:54321/storage/v1/object/sign/book-private/${alice}/${sha22}.png?token=abc.def`;
  const pages22 = JSON.stringify([{ id: "s1", objects: [{ type: "image", src: tok }], background: { image: signed } }, { id: "s2", objects: [{ type: "image", src: "https://cdn.example/public.png" }], background: { image: `http://127.0.0.1:54321/storage/v1/object/public/book-images/${alice}/${sha22}.png` } }]);
  const [{ id: book22 }] = await as(alice, `insert into public.books (user_id, title, pages) values ('${alice}', 'Private', '${pages22}') returning id`);
  const [{ token: tok22 }] = await as(alice, `insert into public.book_shares (book_id) values ('${book22}') returning token`);
  const out = (await as(null, `select public.get_shared_book('${tok22}') r`))[0].r;
  const text = JSON.stringify(out);
  check(!text.includes(alice) || text.includes(`book-images/${alice}`), "the share link names no owner through a private reference");
  check(!text.includes(`book-private/${alice}`) && !text.includes("token=abc") && !text.includes("/object/sign/"), "no private path and no signed link in the share's data", text.slice(0, 300));
  const zero = "pw-private:book-private/00000000-0000-0000-0000-000000000000/" + "0".repeat(64) + ".png";
  check(out.pages[0].objects[0].src === zero && out.pages[0].background.image === zero, "private references become the one redacted token (the viewer shows its placeholder)");
  check(out.pages[1].objects[0].src === "https://cdn.example/public.png" && out.pages[1].background.image.includes("/object/public/book-images/"), "public pictures are untouched");
  check((await as(alice, `select pages->0->'objects'->0->>'src' s from public.books where id = '${book22}'`))[0].s === tok, "the book itself keeps its token (only what leaves is redacted)");
  check(await fails(alice, `select public.redact_private_refs('{}'::jsonb)`), "the redaction helper isn't callable directly");
  // the classroom path: a fresh child token for a group given this book
  const [{ id: g22 }] = await as(alice, "insert into public.kid_groups (name) values ('Redaction class') returning id");
  const [{ id: m22, token: k22 }] = await as(alice, `insert into public.kid_members (group_id, name) values ('${g22}', 'Kid') returning id, token`);
  await as(alice, `insert into public.kid_group_books (group_id, book_id) values ('${g22}', '${book22}')`);
  const kb22 = JSON.stringify((await as(null, `select public.kid_book('${k22}', '${book22}') r`))[0].r);
  check(kb22.includes('"pages"') && !kb22.includes(`book-private/${alice}`) && !kb22.includes("/object/sign/"), "a classroom's copy carries no private reference either", kb22.slice(0, 200));
  void m22;
}

// sql/23: a book's editorial design — one nullable jsonb column, covered by the books' own row policies.
console.log("── sql/23 books.design");
{
  const design = JSON.stringify({ version: 1, preset: "classic-storybook", styles: { body: { fontFamily: "Literata", fontSize: 24 } }, colors: { paper: "#fbf6ec" } });
  const [{ id: b23 }] = await as(alice, `insert into public.books (user_id, title, pages) values ('${alice}', 'Designed', '[]') returning id`);
  check((await as(alice, `select design from public.books where id = '${b23}'`))[0].design === null, "a book has no design until one is applied (old rows untouched)");
  await as(alice, `update public.books set design = '${design}' where id = '${b23}'`);
  check((await as(alice, `select design->>'preset' p from public.books where id = '${b23}'`))[0].p === "classic-storybook", "the owner saves a design");
  check((await as(bob, `select design from public.books where id = '${b23}'`)).length === 0, "another user can't read it (the books policies cover the column)");
  await as(bob, `update public.books set design = '{"version":1,"preset":"x"}' where id = '${b23}'`);
  check((await as(alice, `select design->>'preset' p from public.books where id = '${b23}'`))[0].p === "classic-storybook", "…nor change it");
  check(await fails(alice, `update public.books set design = '[1,2]' where id = '${b23}'`), "a design must be a JSON object");
  check(await fails(alice, `update public.books set design = jsonb_build_object('version', 1, 'blob', repeat('x', 70000)) where id = '${b23}'`), "a design is at most 64 KB");
  const shared23 = (await as(alice, `insert into public.book_shares (book_id) values ('${b23}') returning token`))[0].token;
  const out23 = (await as(null, `select public.get_shared_book('${shared23}') r`))[0].r;
  check(!("design" in out23) && Array.isArray(out23.pages), "a share link's data is unchanged (pages only; no design needed to render them)");
}

console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);
