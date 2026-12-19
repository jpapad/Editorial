// Seeds SYNTHETIC users and books into the native local staging stack through
// the real Auth admin API and real REST (RLS applies to the book inserts).
// Idempotent: existing synthetic users are reused. Passwords are random and
// stored only in ~/pagewright-staging-native/secrets/test-users.json (0600).
//
//   source ~/pagewright-staging-native/bin/sb-env.sh && node tests/staging/seed.mjs
import fs from "node:fs";
import crypto from "node:crypto";
import { API, USERS_FILE, call, rest, serviceHeaders, signIn, sql } from "./lib.mjs";

const NAMES = ["admin", "alice", "bob", "carol", "dave"];
const existing = fs.existsSync(USERS_FILE) ? JSON.parse(fs.readFileSync(USERS_FILE, "utf8")) : {};
const out = {};
for (const name of NAMES) {
  const email = `${name}@pw-staging.test`;
  let entry = existing[name];
  if (!entry) {
    const password = crypto.randomBytes(18).toString("base64url");
    const r = await call(`${API}/auth/v1/admin/users`, { method: "POST", headers: { ...serviceHeaders(), "content-type": "application/json" }, body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { synthetic: true } }) });
    if (r.status !== 200 && r.status !== 201) throw new Error(`create ${email}: HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
    entry = { id: r.body.id, email, password };
  }
  out[name] = entry;
}
fs.writeFileSync(USERS_FILE, JSON.stringify(out, null, 2), { mode: 0o600 });

// The admin is an app admin (as a project owner would do in the SQL editor).
sql(`insert into public.app_admins (user_id) values ('${out.admin.id}') on conflict do nothing`);

// Each of alice and bob owns one synthetic book, inserted through REST with their own session (RLS).
for (const name of ["alice", "bob"]) {
  const s = await signIn(out[name].email, out[name].password);
  const have = await rest(s.access_token, `books?select=id&title=eq.${encodeURIComponent(`Synthetic book of ${name}`)}`);
  if (Array.isArray(have.body) && have.body.length) { out[name].bookId = have.body[0].id; continue; }
  const r = await rest(s.access_token, "books", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify({ user_id: out[name].id, title: `Synthetic book of ${name}`, pages: [{ id: "p1", pageNumber: 1, lines: [], objects: [] }] }) });
  if (r.status !== 201) throw new Error(`book for ${name}: HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
  out[name].bookId = r.body[0].id;
}
fs.writeFileSync(USERS_FILE, JSON.stringify(out, null, 2), { mode: 0o600 });

// Collaborators on alice's book: carol edits, dave views (as the invite flow would record them).
sql(`insert into public.book_members (book_id, user_id, role, email) values
  ('${out.alice.bookId}', '${out.carol.id}', 'editor', '${out.carol.email}'),
  ('${out.alice.bookId}', '${out.dave.id}', 'viewer', '${out.dave.email}') on conflict do nothing`);

console.log(`seeded: ${NAMES.length} synthetic users (@pw-staging.test), 2 books, 1 admin, 2 collaborators`);
console.log(sql(`select count(*) from auth.users`) + " auth users · " + sql(`select count(*) from public.books`) + " books · " + sql(`select count(*) from public.book_members`) + " members");
