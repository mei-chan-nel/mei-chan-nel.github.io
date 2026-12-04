// Run against the two demos in firebase.json and scripts/preview_site.py.
// Use the real public SDK and app. Only the Google account picker is simulated.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const origin = "http://127.0.0.1:8773";
const sdk =
  process.env.FIREBASE_BROWSER_DIR ||
  path.dirname(require.resolve("firebase/package.json"));
const version = JSON.parse(
  fs.readFileSync(path.join(sdk, "package.json"), "utf8"),
).version;
assert.equal(version, "13.4.0");
const source = fs.readFileSync(
  path.join(__dirname, "../assets/transfer/firebase.mjs"),
  "utf8",
);
const demo = source.replace(
  /projectId\s*:\s*"study-atlas-info"/,
  'projectId:"demo-study-atlas"',
);
assert.notEqual(demo, source);
const adapter = `
import {firebase as init} from "./firebase.mjs?demo";
export async function firebase() {
  if (window.demoServices) return window.demoServices;
  const s = await init();
  s.authApi.connectAuthEmulator(s.auth,"http://127.0.0.1:9099",{disableWarnings:true});
  s.api.connectFirestoreEmulator(s.db,"127.0.0.1",8280);
  const credential=email=>s.authApi.GoogleAuthProvider.credential(JSON.stringify({sub:email,email,email_verified:true}));
  const authApi={...s.authApi,signInWithPopup:auth=>s.authApi.signInWithCredential(auth,credential(window.demoEmail)),
    reauthenticateWithPopup:user=>s.authApi.reauthenticateWithCredential(user,credential(user.email))};
  return window.demoServices={...s,authApi};
}`;
async function browserProfile(browser, viewport) {
  const ctx = await browser.newContext({ viewport });
  await ctx.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin === origin && u.pathname === "/assets/transfer/firebase.mjs")
      return route.fulfill({
        body: u.search === "?demo" ? demo : adapter,
        contentType: "application/javascript",
      });
    if (
      u.origin === "https://www.gstatic.com" &&
      u.pathname.startsWith("/firebasejs/" + version + "/")
    )
      return route.fulfill({
        path: path.join(sdk, path.basename(u.pathname)),
        contentType: "application/javascript",
        headers: { "access-control-allow-origin": "*" },
      });
    if (["127.0.0.1", "localhost"].includes(u.hostname))
      return route.continue();
    return route.abort();
  });
  return ctx.newPage();
}
const key = "info1LearningRecord:v1",
  terms = "studyAtlasTerms:v1";
const email = "atlas-" + Date.now() + "@example.test";
async function login(p, identity = email) {
  await p.evaluate((email) => {
    window.demoEmail = email;
  }, identity);
  await p.click("#login");
}
async function status(p, label = "同期済み") {
  await p.waitForFunction(
    (label) =>
      document.querySelector("#status")?.textContent === label &&
      !document.querySelector("#sync").disabled,
    label,
    { timeout: 20000 },
  );
}
async function manual(p) {
  await p.click("#sync");
  await status(p);
}
async function write(p, k, data) {
  await p.evaluate(
    ([k, v]) => localStorage.setItem(k, JSON.stringify(v)),
    [k, data],
  );
}
async function read(p, k) {
  return p.evaluate((k) => JSON.parse(localStorage.getItem(k)), k);
}
async function management(p, button) {
  if (!(await p.locator("#management").evaluate((e) => e.open)))
    await p.locator("#management summary").click();
  await p.click(button);
  await p.click("#dialog-ok");
}
async function manifest(p) {
  return p.evaluate(async () => {
    const { api, db, auth } = window.demoServices;
    return (
      await api.getDoc(api.doc(db, "users", auth.currentUser.uid))
    ).data();
  });
}
function record(bits, time) {
  return {
    v: 1,
    q: {
      q: [
        bits.length,
        [...bits].filter((v) => v === "1").length,
        Number(bits.at(-1)),
        time,
        bits,
        1,
      ],
    },
    d: [],
  };
}
async function run() {
  const browser = await chromium.launch({
    executablePath: process.env.BROWSER_PATH || undefined,
  });
  try {
    const a = await browserProfile(browser, { width: 1280, height: 880 }),
      b = await browserProfile(browser, { width: 375, height: 812 });
    for (const p of [a, b]) {
      await p.goto(origin + "/");
      assert.deepEqual(
        await p.locator(".home-other-grid h3").allTextContents(),
        ["このサイトについて", "使い方", "データ同期", "書籍案内"],
      );
      assert.equal(await p.locator(".home-transfer-card p").count(), 0);
      const offsets = await p.locator(".home-other-card").evaluateAll((cards) =>
        cards.map((card) => {
          const icon = card
            .querySelector(".home-action-icon")
            .getBoundingClientRect();
          const title = card.querySelector("h3").getBoundingClientRect();
          return (icon.top + icon.bottom - title.top - title.bottom) / 2;
        }),
      );
      assert.ok(offsets.every((offset) => Math.abs(offset) < 1));

      await p.locator(".home-transfer-card").click();
      await p.locator("#login").waitFor();
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    const specification = a.locator(".sync-specification");
    assert.equal(
      await specification.evaluate((details) => details.open),
      false,
    );
    await specification.locator("summary").click();
    assert.equal(await specification.locator("li").count(), 5);
    assert.ok(await specification.locator("li").first().isVisible());
    await specification.locator("summary").click();
    await write(a, key, record("101", 100));
    await login(a);
    await status(a);
    await write(b, key, record("00", 200));
    await login(b);
    await status(b, "初回データ同期未完了");
    const initial = await manifest(a);
    await b.click("#cancel");
    await b.goto(origin + "/terms/");
    assert.deepEqual((await read(b, key)).q.q, record("00", 200).q.q);
    assert.deepEqual(await manifest(a), initial);
    await b.goto(origin + "/data-sync/");
    await status(b, "初回データ同期未完了");
    await b.check("#advanced");
    const modes = b.locator('select[data-groups="learning"]');
    assert.equal(await modes.locator("option").count(), 4);
    await modes.selectOption("cloud-first");
    await b.click("#accept");
    await status(b);
    await manual(a);
    assert.deepEqual((await read(a, key)).q.q, [5, 2, 0, 200, "10100", 1]);
    const same = await manifest(a);
    await manual(a);
    assert.deepEqual(await manifest(a), same);
    await b.goto(origin + "/terms/");
    await b.waitForFunction(() => !!window.demoServices?.auth.currentUser);
    const favorite = b.locator("[data-term-favorite]").first();
    await favorite.click();
    const clean = () =>
      b.waitForFunction(
        () =>
          !Object.keys(localStorage).some((k) =>
            k.startsWith("atlas-transfer:dirty:"),
          ),
      );
    await clean();
    await manual(a);
    assert.ok(
      Object.values((await read(a, terms)).terms).some((v) => v.favorite),
    );
    await b.context().setOffline(true);
    await favorite.click();
    assert.ok(
      await b.evaluate(() =>
        Object.keys(localStorage).some((k) =>
          k.startsWith("atlas-transfer:dirty:"),
        ),
      ),
    );
    await b.context().setOffline(false);
    await clean();
    await manual(a);
    assert.ok(
      Object.values((await read(a, terms)).terms).every((v) => !v.favorite),
    );
    await b.goto(origin + "/data-sync/");
    await status(b);
    await b.setViewportSize({ width: 320, height: 812 });
    for (const page of [a, b]) {
      await page.locator("#management summary").click();
      const sizes = await page
        .locator(".management-actions button")
        .evaluateAll((buttons) =>
          buttons.map((button) => {
            const { width, height, x, y } = button.getBoundingClientRect();
            const label = document.createRange();
            label.selectNodeContents(button);
            const lines = new Set(
              Array.from(label.getClientRects(), (rect) => rect.y),
            );
            return [width, height, x, y, lines.size];
          }),
        );
      assert.equal(sizes.length, 4);
      assert.ok(sizes[0][0] > 0 && sizes[0][1] > 0);
      for (const [i, [width, height, x, y, lines]] of sizes.entries()) {
        assert.equal(
          lines,
          1,
          `wrapped button ${i} at viewport ${page.viewportSize().width}`,
        );
        assert.ok(Math.abs(width - sizes[0][0]) < 1);
        assert.ok(Math.abs(height - sizes[0][1]) < 1);
        assert.equal(x, sizes[0][2]);
        if (i) assert.ok(y >= sizes[i - 1][3] + sizes[i - 1][1]);
      }
    }
    await management(a, "#erase-cloud");
    await status(a, "クラウド削除後・自動同期停止中");
    await b.click("#sync");
    await status(b, "クラウド削除後・自動同期停止中");
    assert.deepEqual((await manifest(b)).heads, {});
    assert.ok(await read(b, key));
    await a.click("#reset-merge");
    await a.click("#dialog-ok");
    await status(a);
    const originalUid = await a.evaluate(
      () => window.demoServices.auth.currentUser.uid,
    );
    await management(a, "#logout-keep");
    await a.locator("#login").waitFor();
    await login(a, "other-" + email);
    await status(a, "アカウントの切り替え待ち");
    assert.equal(
      await a.evaluate(() => window.StudyAtlasChanges.writable()),
      false,
    );
    await a.click("#switch-account");
    await a.click("#dialog-ok");
    await status(a);
    assert.equal(await read(a, key), null);
    assert.equal(await manifest(a), undefined);
    await b.click("#reset-cloud");
    await b.click("#dialog-ok");
    await status(b);
    await management(b, "#logout-remove");
    await b.locator("#login").waitFor();
    assert.equal(await read(b, key), null);
    await login(b);
    await status(b);
    assert.ok(await read(b, key));
    await management(b, "#erase-account");
    await b.locator("#login").waitFor();
    assert.equal(await read(b, key), null);
    const accounts = await (
      await fetch(
        "http://127.0.0.1:9099/emulator/v1/projects/demo-study-atlas/accounts",
      )
    ).json();
    assert.ok(!accounts.users?.some((u) => u.localId === originalUid));
    // The emulator owner credential is recognized only on the local emulator.
    const base =
      "http://127.0.0.1:8280/v1/projects/demo-study-atlas/databases/(default)/documents/users/" +
      originalUid;
    for (const suffix of [
      "",
      ...Object.keys(same.heads).map((k) => "/blocks/" + k),
    ])
      assert.equal(
        (
          await fetch(base + suffix, {
            headers: { authorization: "Bearer owner" },
          })
        ).status,
        404,
      );
    console.log(
      "PASS desktop/mobile, consent and cross-device import, offline learning, deletion fence, UID switching and reauthenticated account deletion",
    );
  } finally {
    await browser.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
