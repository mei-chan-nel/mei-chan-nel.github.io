// Run against scripts/preview_site.py on its default port.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const { examActions, startFullExam } = require("./catalog-helpers.cjs");
const origin = "http://127.0.0.1:8773";
const url = origin + "/mock-exams/";

async function verify(browser, mode) {
  const mobile = mode !== "timed";
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1400, height: 950 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(7000);
  await page.route("**/*", (route) =>
    route.request().url().startsWith(origin + "/") ? route.continue() : route.abort(),
  );
  await page.goto(url);
  await startFullExam(page, mode === "timed" ? "timed" : "untimed", "005");
  const choice = page.frameLocator("#book-frame").locator("[data-choice-fields]:visible").first();
  await choice.waitFor();
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("study-atlas:mock-exams:v1:attempt:"))
        throw new DOMException("full", "QuotaExceededError");
      return write.call(this, key, value);
    };
    window.restoreStorage = () => { Storage.prototype.setItem = write; };
  });
  await choice.click();
  if (mode === "back") {
    await page.evaluate(() => history.back());
  } else {
    await page.locator("#run-actions").getByText("中断", { exact: true }).click();
    const action = mode === "interim" ? "ここまでを採点して中断" : "採点せずに中断";
    await page.getByText(action, { exact: true }).click();
  }
  const retry = page.getByText("保存を再試行", { exact: true });
  await retry.click();
  await retry.waitFor();
  assert.equal(await page.locator("body").getAttribute("data-view"), "workspace");
  assert.equal(await choice.getAttribute("aria-pressed"), "true");
  await page.evaluate(() => window.restoreStorage());
  await retry.click();
  if (mode === "interim") {
    await page.waitForSelector('body[data-view="results"]');
  } else {
    await page.waitForSelector('body[data-view="catalog"]');
    await page.goto(url);
    const actions = await examActions(page, "005");
    await actions.locator("[data-resume]:visible").click();
    await choice.waitFor();
    assert.equal(await choice.getAttribute("aria-pressed"), "true");
  }
  await page.close();
  console.log("PASS", mode);
}

(async () => {
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  try {
    for (const mode of ["pause", "interim", "back", "timed"]) await verify(browser, mode);
  } finally {
    await browser.close();
  }
})();
