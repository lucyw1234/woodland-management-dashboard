// "New version available" notice: shows only for a newer published staff.html, never reloads by itself,
// and warns before refreshing over unsaved work. Synthetic data only; all API calls are stubbed.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const req = createRequire(import.meta.url);
let pw; try { pw = req("playwright"); } catch { pw = req("playwright-core"); }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const server = http.createServer((rq, res) => {
  const name = new URL(rq.url, "http://localhost").pathname.slice(1) || "staff.html";
  const file = path.resolve(root, name);
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  res.setHeader("Content-Type", ({ ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".webp": "image/webp", ".json": "application/json" })[path.extname(file)] || "application/octet-stream");
  res.end(fs.readFileSync(file));
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const origin = "http://127.0.0.1:" + server.address().port;
const liveHtml = fs.readFileSync(path.join(root, "staff.html"), "utf8");
const current = /staff\.js\?v=([A-Za-z0-9._-]+)/.exec(liveHtml)[1];
const authStub = `export function createClient(){let s={access_token:'synthetic',user:{id:'fixture-owner',email:'fixture@example.invalid'}};return {auth:{getSession:async()=>({data:{session:s}}),onAuthStateChange(f){queueMicrotask(()=>f('INITIAL_SESSION',s));return {data:{subscription:{unsubscribe(){}}}}},signOut:async()=>{}}};}`;
const browser = await pw.chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium", args: ["--no-sandbox"] });
let published = current, errors = [];
async function open(viewport = { width: 1280, height: 860 }) {
  const page = await browser.newPage({ viewport });
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", async route => {
    const r = route.request(), u = new URL(r.url());
    if (u.hostname === "esm.sh") return route.fulfill({ status: 200, contentType: "text/javascript", headers: { "Access-Control-Allow-Origin": "*" }, body: authStub });
    if (u.origin !== origin) return route.abort();
    if (u.pathname === "/staff.html" && r.resourceType() === "fetch")
      return route.fulfill({ status: 200, contentType: "text/html", body: liveHtml.replace("staff.js?v=" + current, "staff.js?v=" + published) });
    if (u.pathname !== "/api/woodland") return route.continue();
    const a = u.searchParams.get("action");
    let json = { records: [], orders: [], products: [], customers: [], leads: [], ready_mades: [], handoffs: [], staff: [], payments: [], receipts: [], items: [] };
    if (a === "overview") json = { role: "owner", products: 2, leads: 0, handoffs: 0, orders: 58, confirmed_orders: 48, finance_foundation_enabled: false };
    return route.fulfill({ status: 200, json });
  });
  let navigations = 0;
  page.on("framenavigated", f => { if (f === page.mainFrame()) navigations++; });
  await page.goto(origin + "/staff.html"); await page.locator("#app").waitFor({ state: "visible" });
  const check = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  return { page, check, navs: () => navigations };
}
const notice = p => p.locator("#woodland-update");
try {
  // 1. Same version: no notice
  published = current;
  let { page, check } = await open();
  await check(); await page.waitForTimeout(400);
  assert.equal(await notice(page).count(), 0, "no notice when nothing new is published");
  assert.equal(await page.locator("#oc").textContent(), "58", "Overview order count unchanged");
  // 2. Newer version: notice appears, page is NOT reloaded automatically
  published = "20991231-newer";
  const t = await open(); page = t.page;
  const before = t.navs();
  await t.check(); await notice(page).waitFor({ state: "visible" });
  assert.match(await notice(page).innerText(), /New version available\. Please refresh\./);
  assert.equal(await notice(page).getAttribute("role"), "status");
  await page.waitForTimeout(1500); await t.check(); await page.waitForTimeout(300);
  assert.equal(t.navs(), before, "must never reload by itself");
  assert.equal(await page.locator("#woodland-update").count(), 1, "only one notice");
  // 3. Code-set values are not unsaved work: refresh goes straight through
  await page.evaluate(() => { const i = document.createElement("input"); i.id = "probe"; document.querySelector("form")?.append(i); i.value = "set by code"; });
  let prompted = 0;
  page.on("dialog", d => { prompted++; d.dismiss(); });
  // 4. Open dialog (e.g. order, payment, expense) => warning; dismiss keeps page
  await page.evaluate(() => { const d = document.querySelector("dialog"); d.showModal(); });
  await page.evaluate(() => document.querySelector("#woodland-update button").click());
  await page.waitForTimeout(400);
  assert.equal(prompted, 1, "warned about unsaved work"); assert.equal(t.navs(), before, "dismissing the warning keeps the page");
  await page.evaluate(() => document.querySelector("dialog[open]").close());
  // 5. Typed but unsaved form field => warning
  await page.evaluate(() => { const f = document.createElement("form"); f.id = "probe-form"; f.innerHTML = '<input id="probe-typed" name="x">'; document.body.append(f); });
  await page.locator("#probe-typed").type("half-typed note");
  await page.evaluate(() => document.querySelector("#woodland-update button").click());
  await page.waitForTimeout(300);
  assert.equal(prompted, 2, "warned about typed, unsaved field"); assert.equal(t.navs(), before);
  // 6. After the form is submitted (saved), refresh reloads without a warning
  await page.evaluate(() => { const f = document.getElementById("probe-form"); f.addEventListener("submit", e => e.preventDefault()); f.requestSubmit(); });
  await Promise.all([page.waitForEvent("framenavigated"), page.evaluate(() => document.querySelector("#woodland-update button").click())]);
  assert.equal(prompted, 2, "no warning once saved");
  await page.close();
  // 7. "Later" hides; mobile layout fits the screen
  const m = await open({ width: 390, height: 844 });
  await m.check(); await notice(m.page).waitFor({ state: "visible" });
  const box = await notice(m.page).boundingBox();
  assert(box.x >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844, "notice fits on a phone screen");
  if (process.env.UPDATE_SCREENSHOT_DIR) await m.page.screenshot({ path: path.join(process.env.UPDATE_SCREENSHOT_DIR, "update-notice-mobile.png") });
  await m.page.locator("#woodland-update .woodland-update-later").click();
  assert(await notice(m.page).isHidden(), "Later hides the notice");
  await m.page.close();
  assert.deepEqual(errors, []);
  console.log("Update notice: hidden when current, shown for newer version, never auto-reloads, warns on open dialog and typed unsaved fields, no warning after save, Later, mobile fit passed.");
} finally { await browser.close(); server.close(); }
