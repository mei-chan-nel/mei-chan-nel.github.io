// Run against scripts/preview_site.py with Playwright installed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const base = process.env.LECTURE_TEST_URL || "http://127.0.0.1:8773";
const fields = JSON.parse(readFileSync(new URL("../LectureNote/sections.json", import.meta.url)));
const orderedSections = Object.values(fields).flatMap(field => field.sections);
const lesson = (id) => `/LectureNote/${id}.html`;
const unit = (id) => `[data-lecture-unit="${id}"]`;
let browser;

before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox"],
  });
});
after(async () => { await browser?.close(); });

async function createContext(options = {}) {
  const context = await browser.newContext({ reducedMotion: "reduce", ...options });
  await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  return context;
}

function scrollToElement(page, selector, offset = 100) {
  return page.locator(selector).evaluate((element, offset) => {
    scrollTo({ top: scrollY + element.getBoundingClientRect().top - offset, behavior: "instant" });
  }, offset);
}

test("all 57 static lessons and 5 tables of contents work with JavaScript disabled", async () => {
  const context = await createContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    for (const [name, field] of Object.entries(fields)) {
      await page.goto(base + lesson(name), { waitUntil: "domcontentloaded" });
      assert.equal(await page.locator(".section-body").count(), 0);
      assert.deepEqual(await page.locator(".lecture-toc a").evaluateAll(nodes => nodes.map(a => new URL(a.href).pathname)),
        field.sections.map(({ id }) => lesson(id)));
      for (const { id, title } of field.sections) {
        const response = await page.goto(base + lesson(id), { waitUntil: "domcontentloaded" });
        assert.ok(response.ok(), id);
        assert.equal(await page.locator(".section-body").count(), 1, id);
        assert.equal(await page.locator(".section-heading h2").textContent(), title);
        assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"), "https://mei-chan-nel.com" + lesson(id));
        assert.equal(await page.locator("video").evaluateAll(videos => videos.every(video =>
          video.hasAttribute("poster") && video.querySelector("source[src]"))), true, id);
        const position = orderedSections.findIndex(section => section.id === id);
        for (const [direction, offset] of [["previous", -1], ["next", 1]]) {
          const neighbor = orderedSections[position + offset];
          const edge = page.locator(`[data-lecture-edge="${direction}"]`);
          assert.equal(await edge.isVisible(), Boolean(neighbor));
          if (neighbor) assert.equal(await edge.locator("a").getAttribute("href"), `./${neighbor.id}.html`);
        }
      }
    }
  } finally {
    await context.close();
  }
});

test("old fragment URLs preserve the section and the position inside collapsed content", async () => {
  const context = await createContext();
  try {
    const page = await context.newPage();
    await page.goto(base + lesson("society"));
    await page.locator('script[data-site-analytics="ga4"]').waitFor({ state: "attached" });
    assert.equal(await page.locator('script[data-site-analytics="ga4"]').count(), 1);
    await page.goto(base + lesson("society") + "?from=legacy#keyword-society-reliability");
    await page.waitForURL(base + lesson("society-data") + "?from=legacy#keyword-society-reliability");
    const bounds = await page.locator("#keyword-society-reliability").boundingBox();
    assert.ok(bounds && bounds.y >= 0 && bounds.y < 700);
    assert.ok(await page.locator("#keyword-society-reliability").evaluate(el => el.closest("details").open));
    await page.goto(base + lesson("network"));
    await page.evaluate(() => { location.hash = "network-database"; });
    await page.waitForURL(base + lesson("network-database") + "#network-database");
    assert.equal(await page.locator("#network-database").count(), 1);
  } finally {
    await context.close();
  }
});

for (const width of [1280, 390]) {
  test(`bidirectional reading, stable insertion and dynamic tools at ${width}px`, async () => {
    const context = await createContext({ viewport: { width, height: 850 } });
    await context.addInitScript(() => { window.adsbygoogle = []; });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      const previous = "digital-sound";
      const initial = "digital-image";
      const next = "digital-computer";
      const prefetchPrevious = page.waitForResponse(res => res.url() === base + lesson(previous) && res.ok());
      const prefetchNext = page.waitForResponse(res => res.url() === base + lesson(next) && res.ok());
      await page.goto(base + lesson(initial), { waitUntil: "domcontentloaded" });
      await Promise.all([prefetchPrevious, prefetchNext]);
      assert.equal(await page.locator(unit(previous)).count(), 0);
      assert.equal(await page.evaluate(() => window.adsbygoogle.length), 1);
      const position = () => page.locator(unit(initial)).evaluate(el => el.getBoundingClientRect().top);
      const originalTop = await position();
      await page.mouse.move(width / 2, 200);
      await page.mouse.wheel(0, -240);
      await page.locator(unit(previous)).waitFor({ state: "attached" });
      assert.ok(Math.abs(await position() - originalTop) <= 2, "prepending moved the original chapter");
      assert.equal(new URL(page.url()).pathname, lesson(initial));
      await scrollToElement(page, unit(previous));
      await page.waitForURL(base + lesson(previous));
      assert.equal(await page.locator("#section-nav [aria-current]").getAttribute("data-section-id"), previous);
      assert.match(await page.title(), /音のデジタル化/);
      assert.ok(await page.locator(unit(previous) + " .lecture-term-link").count());
      await page.locator(unit(previous) + " .figure-zoom-trigger").first().click();
      await page.locator("dialog.figure-lightbox[open]").waitFor();
      await page.waitForFunction(() => document.querySelector(".figure-lightbox__image").naturalWidth > 0);
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("dialog.figure-lightbox[open]").count(), 0);
      await scrollToElement(page, '[data-lecture-edge="next"]', 750);
      await page.locator(unit(next)).waitFor({ state: "attached" });
      await scrollToElement(page, unit(next));
      await page.waitForURL(base + lesson(next));
      const ids = await page.locator("[data-lecture-unit] [id]").evaluateAll(nodes => nodes.map(node => node.id));
      assert.equal(new Set(ids).size, ids.length, "all mounted fragment IDs are unique");
      const units = await page.locator("[data-lecture-unit]").count();
      assert.equal(await page.locator('[data-lecture-unit] [data-ad-initialized="true"]').count(), units);
      assert.equal(await page.evaluate(() => window.adsbygoogle.length), units);
      assert.equal(await page.evaluate(() => history.length), 2, "scrolling did not add history entries");
      assert.equal(await page.locator('script[data-site-analytics="ga4"]').count(), 1);

      if (width === 390) {
        assert.equal(await page.locator(".lecture-back-to-top").isVisible(), false);
        await scrollToElement(page, unit(initial));
      } else {
        await page.locator(`#section-nav [data-section-id="${initial}"]`).click();
      }
      await page.waitForURL(base + lesson(initial));
      assert.equal(await page.locator(unit(previous)).count(), 1, "loaded contents navigation stays on the same document");
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}

test("phone layout hides the lecture chrome and keeps the standalone contents usable", async () => {
  const context = await createContext({ viewport: { width: 390, height: 850 } });
  try {
    const page = await context.newPage();
    await page.goto(base + lesson("society"));
    assert.equal(await page.locator(".course-hero").isVisible(), false);
    assert.equal(await page.locator(".section-sidebar").isVisible(), false);
    await page.locator('.lecture-toc a[href="./society-data.html"]').click();
    await page.waitForURL(base + lesson("society-data"));
    assert.equal(await page.locator(".section-heading h2").first().isVisible(), true);
    assert.equal(await page.locator(".course-hero").isVisible(), false);
    assert.equal(await page.locator(".section-sidebar").isVisible(), false);
    assert.equal(await page.locator(".mobile-lecture-position").count(), 0);
    assert.equal(await page.locator("body").evaluate(el => getComputedStyle(el).paddingBottom), "0px");
    await page.setViewportSize({ width: 1280, height: 850 });
    assert.equal(await page.locator(".course-hero").isVisible(), true);
    assert.equal(await page.locator(".section-sidebar").isVisible(), true);
  } finally {
    await context.close();
  }
});

test("scrolling stops at the first and last sections of the whole course", async () => {
  const context = await createContext();
  try {
    const page = await context.newPage();
    await page.goto(base + lesson(orderedSections[0].id));
    assert.equal(await page.locator('[data-lecture-edge="previous"]').isVisible(), false);
    await page.goto(base + lesson(orderedSections.at(-1).id));
    assert.equal(await page.locator('[data-lecture-edge="next"]').isVisible(), false);
  } finally {
    await context.close();
  }
});

test("all field boundaries connect in order and update the field and chapter navigation", async () => {
  const context = await createContext({ viewport: { width: 1280, height: 850 } });
  try {
    const page = await context.newPage();
    const fieldEntries = Object.entries(fields);
    for (let i = 1; i < fieldEntries.length; i++) {
      const [beforeField, before] = fieldEntries[i - 1];
      const [afterField, after] = fieldEntries[i];
      const last = before.sections.at(-1).id;
      const first = after.sections[0].id;
      await page.goto(base + lesson(last));
      await scrollToElement(page, '[data-lecture-edge="next"]', 740);
      await page.locator(unit(first)).waitFor({ state: "attached" });
      await scrollToElement(page, unit(first));
      await page.waitForURL(base + lesson(first));
      assert.equal(await page.locator("#hero-title").textContent(), after.label);
      assert.equal(await page.locator(".course-field-group.is-current").getAttribute("data-lecture-field"), afterField);
      assert.equal(await page.locator("#section-nav [aria-current]").getAttribute("data-section-id"), first);
      await scrollToElement(page, unit(last));
      await page.waitForURL(base + lesson(last));
      assert.equal(await page.locator(".course-field-group.is-current").getAttribute("data-lecture-field"), beforeField);
      assert.equal(await page.locator("#section-nav [aria-current]").getAttribute("data-section-id"), last);
    }
  } finally {
    await context.close();
  }
});

test("phone reading can prepend the previous field from a direct entry", async () => {
  const context = await createContext({ viewport: { width: 390, height: 850 } });
  try {
    const page = await context.newPage();
    await page.goto(base + lesson("digital-analog"));
    const position = () => page.locator(unit("digital-analog")).evaluate(el => el.getBoundingClientRect().top);
    const original = await position();
    await page.mouse.move(200, 200);
    await page.mouse.wheel(0, -240);
    await page.locator(unit("society-judgement")).waitFor({ state: "attached" });
    assert.ok(Math.abs(await position() - original) <= 2);
    await scrollToElement(page, unit("society-judgement"));
    await page.waitForURL(base + lesson("society-judgement"));
    assert.equal(await page.locator(".course-hero").isVisible(), false);
    assert.equal(await page.locator(".section-sidebar").isVisible(), false);
    assert.equal(await page.locator(".lecture-back-to-top").isVisible(), false);
    assert.equal(await page.locator(".mobile-lecture-position").count(), 0);
  } finally {
    await context.close();
  }
});

test("failed neighbor fetch can be retried without losing the current chapter", async () => {
  const context = await createContext();
  try {
    const page = await context.newPage();
    let attempts = 0;
    await page.route("**/LectureNote/society-media.html", route => {
      return ++attempts === 1 ? route.fulfill({ status: 503, body: "offline" }) : route.continue();
    });
    await page.goto(base + lesson("society-data"));
    const edge = page.locator('[data-lecture-edge="next"]');
    await edge.locator("button").waitFor();
    assert.equal(await page.locator(unit("society-data")).count(), 1);
    await edge.locator("button").click();
    await page.locator(unit("society-media")).waitFor({ state: "attached" });
    assert.equal(attempts, 2);
  } finally {
    await context.close();
  }
});

test("term guides still append forward with their own active URL and controls", async () => {
  const context = await createContext();
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(base + "/terms/rgb/");
    await page.locator(".term-reading-status").waitFor({ state: "attached" });
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    const next = page.locator(".term-following-article").first();
    await next.waitFor();
    await next.locator("[data-term-read-status]").waitFor();
    const tag = await next.locator("[data-term-page-state]").getAttribute("data-term-page-state");
    const target = await page.evaluate(tag => window.StudyAtlasTermGuides[tag].url, tag);
    await next.evaluate(el => scrollTo(0, scrollY + el.getBoundingClientRect().top - 100));
    await page.waitForURL(base + target);
    assert.equal(await page.locator('.breadcrumb [aria-current="page"]').textContent(), tag);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
