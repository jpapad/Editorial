// Browser test of the Style Library against the STAGING app with a REAL
// Supabase session (native local stack): real login page, real user_styles /
// style_favorites tables under RLS. Every non-loopback browser request is
// aborted and counted (fail closed). No AI call is made.
//
//   source ~/pagewright-staging-native/bin/sb-env.sh && node tests/staging/browser-styles.test.mjs
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";
import { API, ANON, check, finish, sql, users } from "./lib.mjs";

const APP = process.env.PW_STAGING_APP ?? "http://127.0.0.1:3001";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(APP)) process.exit(2);
const SHOTS = path.join(os.homedir(), "pagewright-staging-native", "logs");
const watchdog = setTimeout(() => { console.log("FAIL watchdog: browser-styles exceeded 240 s"); process.exit(1); }, 240_000);
watchdog.unref();

const U = users();
// Alice's own style, version 3, saved in her account (as the gallery's editor would after three saves).
const alice = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
await alice.auth.signInWithPassword({ email: U.alice.email, password: U.alice.password });
const mine = { id: "custom-stagingui", version: 3, name: "Staging UI Style", description: "Synthetic style for staging", output: "color", basedOn: null, masterPrompt: "gentle crayon texture, warm light", negative: [], palette: { colors: ["#ff8800", "#3366cc"], prompt: "warm orange and blue" }, lighting: "soft", texture: "crayon", composition: [], quality: "draft", updatedAt: new Date().toISOString() };
await alice.from("user_styles").upsert({ id: mine.id, name: mine.name, version: 3, style: mine, updated_at: mine.updatedAt }, { onConflict: "user_id,id" });
await alice.from("style_favorites").delete().neq("style_id", "");

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const blocked = [];
await ctx.route("**/*", (route) => {
  const host = new URL(route.request().url()).hostname;
  if (host === "127.0.0.1" || host === "localhost" || host === "[::1]") return route.continue();
  blocked.push(host);
  return route.abort("blockedbyclient");
});
// English UI, as the repo's E2E harness sets it (tests/e2e/harness.mjs).
await ctx.addInitScript(() => localStorage.setItem("pagewright-lang", "en"));
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));

await p.goto(`${APP}/login`);
await p.locator("#pw-email").fill(U.alice.email);
await p.locator("#pw-password").fill(U.alice.password);
await p.locator("form button[type=submit]").click();
await p.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }).catch(() => {});
check(!new URL(p.url()).pathname.startsWith("/login"), "alice signs in through the real login page", new URL(p.url()).pathname);

await p.goto(`${APP}/studio`);
await p.getByRole("button", { name: /Picture book studio/ }).click({ timeout: 30000 });
const dialog = p.getByRole("dialog", { name: "Picture book studio" });
const gallery = dialog.getByTestId("style-gallery");
await gallery.waitFor({ timeout: 30000 });
await p.waitForTimeout(1500);
const group = gallery.getByRole("radiogroup", { name: "Illustration style" });
const cards = group.getByRole("radio");
const count = await cards.count();
// alice's own color styles that the app would show (cleanCustomStyle needs a name and a master prompt).
const ownShown = Number(sql(`select count(*) from public.user_styles where user_id='${U.alice.id}' and coalesce(style->>'masterPrompt','') <> '' and coalesce(style->>'output','color') = 'color'`));
check(count === 18 + ownShown && ownShown >= 1, "the gallery shows the 18 color library styles (10 new + 8 classic) + alice's own valid styles from her account", `${count} = 18 + ${ownShown}`);
check((await gallery.getByText("My styles and favorites are kept on this device only", { exact: false }).count()) === 0, "styles are kept in the account (sql/18 present; no device-only notice)");
check((await group.getByRole("radio", { name: "Staging UI Style" }).count()) === 1, "alice's custom style (saved in the database) is listed");
check((await gallery.getByRole("radio", { name: "Bold & Easy Coloring" }).count()) === 0, "Bold & Easy (coloring, preview unresolved) is not offered in the color picture-book gallery");
await gallery.locator("img[src^='/style-previews/']").evaluateAll((imgs) => imgs.forEach((i) => (i.loading = "eager")));
await p.waitForFunction(() => [...document.querySelectorAll("[data-preview-state]")].every((s) => s.getAttribute("data-preview-state") === "ready"), null, { timeout: 20000 }).catch(() => {});
const previews = await gallery.locator("img[src^='/style-previews/']").evaluateAll((imgs) => imgs.map((i) => ({ src: i.getAttribute("src"), w: i.naturalWidth })));
check(previews.length === 2 && previews.every((x) => x.w === 1184), "exactly the two approved AI previews load (Magical Watercolor, Cinematic 3D)", previews.map((x) => x.src.split("/").pop()).join(", "));
check((await group.getByText("AI preview", { exact: true }).count()) === 2, "the two previews are labelled 'AI preview'");
check((await gallery.getByText("Recommended").count()) > 0, "recommended styles are marked");
check(!previews.some((x) => /bold/i.test(x.src)), "no Bold & Easy preview is shown anywhere");

// Favorite through the UI → a row in style_favorites (real RLS), then un-favorite.
const heart = gallery.getByRole("button", { name: "Favorite: Paper Craft" });
await heart.click();
await p.waitForTimeout(800);
check((await heart.getAttribute("aria-pressed")) === "true", "the heart turns on");
const favRows = sql(`select string_agg(style_id, ',') from public.style_favorites where user_id='${U.alice.id}'`);
check(favRows === "paper-craft", "the favorite is saved in alice's account", favRows);
await gallery.getByRole("button", { name: "Favorites", exact: true }).click();
await p.waitForTimeout(400);
check((await group.getByRole("radio").count()) === 1 && (await group.getByRole("radio", { name: "Paper Craft" }).count()) === 1, "the Favorites filter shows exactly the starred style");
await p.screenshot({ path: path.join(SHOTS, "staging-style-gallery-favorites.png") });
await gallery.getByRole("button", { name: "All", exact: true }).click();
await gallery.getByRole("button", { name: "Favorite: Paper Craft" }).click();
await p.waitForTimeout(800);
check(sql(`select count(*) from public.style_favorites where user_id='${U.alice.id}'`) === "0", "un-favoriting removes the row");

// Bob, in a second browser context, does not see alice's style.
const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await ctx2.route("**/*", (route) => { const h = new URL(route.request().url()).hostname; if (h === "127.0.0.1" || h === "localhost") return route.continue(); blocked.push(h); return route.abort("blockedbyclient"); });
await ctx2.addInitScript(() => localStorage.setItem("pagewright-lang", "en"));
const q = await ctx2.newPage();
await q.goto(`${APP}/login`);
await q.locator("#pw-email").fill(U.bob.email);
await q.locator("#pw-password").fill(U.bob.password);
await q.locator("form button[type=submit]").click();
await q.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }).catch(() => {});
await q.goto(`${APP}/studio`);
await q.getByRole("button", { name: /Picture book studio/ }).click({ timeout: 30000 });
const g2 = q.getByRole("dialog", { name: "Picture book studio" }).getByTestId("style-gallery");
await g2.waitFor({ timeout: 30000 });
await q.waitForTimeout(1500);
check((await g2.getByRole("radio", { name: "Staging UI Style" }).count()) === 0 && (await g2.getByRole("radiogroup", { name: "Illustration style" }).getByRole("radio").count()) === 18, "bob's gallery has the 18 library styles and none of alice's");

check(errors.length === 0, "no page errors", errors.slice(0, 2).join(" | "));
console.log(`browser requests to non-loopback hosts aborted: ${blocked.length}${blocked.length ? ` (${[...new Set(blocked)].join(", ")})` : ""}`);
await browser.close();
clearTimeout(watchdog);
finish("browser-styles");
