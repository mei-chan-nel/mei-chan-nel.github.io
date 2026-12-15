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

function scrollPast(boundary) {
  return boundary.evaluate(el => {
    scrollTo({ top: scrollY + el.getBoundingClientRect().bottom + 40, behavior: "instant" });
  });
}

test("desktop reader keeps the first paint stable with late scripts and a cold reader stylesheet", async () => {
  const context = await createContext({ viewport: { width: 1440, height: 900 } });
  try {
    await context.addInitScript(() => {
      window.layoutShifts = [];
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.layoutShifts.push(entry.value);
        }
      }).observe({ type: "layout-shift", buffered: true });
    });
    const page = await context.newPage();
    // Warm the data independently of the first visit to an article.
    await page.goto(base + "/LectureNote/");
    await page.evaluate(async () => {
      const { readerData } = await import("/assets/study-data.mjs");
      await Promise.all(["sections", "videos", "questions"].map(name => readerData(name)));
    });
    await page.route(/\/(lecture|term-index|term-reader|video-reader)\.js\?/, async route => {
      await new Promise(resolve => setTimeout(resolve, 250));
      await route.continue();
    });
    await page.route("**/atlas-reader.css*", async route => {
      await new Promise(resolve => setTimeout(resolve, 400));
      await route.continue();
    });
    for (const path of [lesson("digital-image"), "/terms/", "/terms/rgb/", "/archive/network-security.html"]) {
      await page.goto(base + path, { waitUntil: "domcontentloaded" });
      await page.locator(path === "/terms/" ? "[data-term-controls]" : ".atlas-reader-stream").waitFor();
      await page.waitForFunction(() => document.fonts.status === "loaded");
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      const shifts = await page.evaluate(() => window.layoutShifts);
      assert.ok(shifts.reduce((sum, v) => sum + v, 0) < 0.01, path + " shifts: " + shifts);
    }
  } finally {
    await context.close();
  }
});

test("desktop static navigation survives a failed reader stylesheet", async () => {
  const context = await createContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage();
    await page.route("**/atlas-reader.css*", route => route.abort());
    await Promise.all([
      page.waitForEvent("requestfailed", request => request.url().includes("/atlas-reader.css")),
      page.goto(base + lesson("digital-image"), { waitUntil: "networkidle" }),
    ]);
    assert.equal(await page.locator(".atlas-reader-stream").count(), 0);
    assert.ok(await page.locator(".section-heading").isVisible());
    assert.ok(await page.locator(".section-sidebar").isVisible());
    for (const direction of ["previous", "next"]) {
      assert.ok(await page.locator(`[data-lecture-edge="${direction}"] a`).isVisible());
    }
  } finally {
    await context.close();
  }
});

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
          const neighbor = orderedSections[(position + offset + orderedSections.length) % orderedSections.length];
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
      assert.equal(await page.evaluate(() => history.length), 3, "the starting lesson has one history entry");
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

test("the first and last sections join in both directions", async () => {
  const context = await createContext();
  try {
    const page = await context.newPage();
    const first = orderedSections[0].id;
    const last = orderedSections.at(-1).id;
    await page.goto(base + lesson(first));
    const previous = page.locator('.atlas-reader-edge[data-lecture-edge="previous"]');
    await previous.waitFor({ state: "attached" });
    assert.equal(await previous.isVisible(), false);
    assert.equal(await previous.locator("a").count(), 0);
    await page.mouse.move(650, 180);
    await page.mouse.wheel(0, -180);
    await page.locator(unit(last)).first().waitFor({ state: "attached" });
    await scrollToElement(page, unit(last));
    await page.waitForURL(base + lesson(last));
    assert.equal(await page.locator(unit(last)).count(), 1);
    await page.goto(base + lesson(last));
    await scrollToElement(page, '[data-lecture-edge="next"]', 740);
    await page.locator(unit(first)).waitFor({ state: "attached" });
    await scrollToElement(page, unit(first));
    await page.waitForURL(base + lesson(first));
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

test("a fast swipe stops at the choices once, while a slow drag crosses smoothly", async () => {
  const context = await createContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "no-preference",
  });
  try {
    const page = await context.newPage();
    const touch = await context.newCDPSession(page);
    const send = (type, y) => touch.send("Input.dispatchTouchEvent", {
      type, touchPoints: y ? [{ x: 175, y }] : [],
    });
    const first = base + lesson("network-dns");
    const edge = page.locator(unit("network-dns") + " + [data-reader-preview]");
    const gap = () => edge.evaluate(node => innerHeight - node.getBoundingClientRect().bottom);
    const swipe = async (step) => {
      await send("touchStart", 740);
      for (let y = 740 - step; y >= 100; y -= step) await send("touchMove", y);
      await send("touchEnd");
    };

    await page.goto(first);
    await scrollToElement(page, unit("network-dns") + " + [data-reader-preview]", 1044);
    await page.locator(unit("network-web-mail")).waitFor({ state: "attached" });
    await swipe(80);
    await page.waitForTimeout(1200); // Include the inertial tail after touchend.
    assert.equal(page.url(), first);
    assert.ok(Math.abs(await gap() - 16) < 2);
    await swipe(80);
    await page.waitForURL(base + lesson("network-web-mail"));

    await page.goto(first);
    await scrollToElement(page, unit("network-dns") + " + [data-reader-preview]", 760);
    await page.locator(unit("network-web-mail")).waitFor({ state: "attached" });
    await swipe(12);
    assert.ok(await gap() > 200);
    const blend = await edge.evaluate(node => Number(node.style.getPropertyValue("--reader-blend")));
    assert.ok(blend > 0 && blend < 1);
    await swipe(12);
    await page.waitForURL(base + lesson("network-web-mail"));
  } finally {
    await context.close();
  }
});

test("repeated flicks stop at the native boundary without corrective scrolling or queued momentum", async () => {
  const context = await createContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "no-preference",
  });
  try {
    const page = await context.newPage();
    const touch = await context.newCDPSession(page);
    const send = (type, y) => touch.send("Input.dispatchTouchEvent", {
      type, touchPoints: y ? [{ x: 175, y }] : [],
    });
    const flick = async () => {
      await send("touchStart", 740);
      for (const y of [420, 100]) await send("touchMove", y);
      await send("touchEnd");
    };
    const first = base + lesson("network-dns");
    await page.goto(first);
    await scrollToElement(page, unit("network-dns") + " + [data-reader-preview]", 1044);
    await page.locator(unit("network-web-mail")).waitFor({ state: "attached" });
    await page.evaluate(() => {
      window.readerPositions = [scrollY];
      // Sample before the reader's scroll listener, since a correction can
      // conceal an overshoot from later listeners in the same event.
      window.addEventListener("scroll", () => window.readerPositions.push(scrollY), { capture: true });
    });
    await flick();
    const held = await page.evaluate(() => scrollY);
    const edge = page.locator(unit("network-dns") + " + [data-reader-preview]");
    assert.ok(Math.abs(await edge.evaluate(node => innerHeight - node.getBoundingClientRect().bottom) - 16) < 2);
    await flick();
    await flick();
    assert.equal(await page.evaluate(() => scrollY), held);
    await page.waitForTimeout(450);
    assert.equal(page.url(), first);
    assert.equal(await page.evaluate(() => scrollY), held);
    const positions = await page.evaluate(() => window.readerPositions);
    assert.ok(positions.every((y, i) => !i || y >= positions[i - 1]), "reader rewound the viewport");
    await flick();
    await page.waitForURL(base + lesson("network-web-mail"));
  } finally {
    await context.close();
  }
});

test("wheel momentum stops at the video boundary and a new gesture can proceed", async () => {
  const context = await createContext({ viewport: { width: 1280, height: 850 } });
  try {
    const page = await context.newPage();
    const first = base + "/archive/digital-logic-circuits.html";
    await page.goto(first);
    const selector = '[data-video-article="digital-logic-circuits"] + [data-reader-preview]';
    await scrollToElement(page, selector, 910);
    await page.locator('[data-video-article="digital-data"]').waitFor({ state: "attached" });
    await page.mouse.move(640, 380);
    await page.mouse.wheel(0, 1300);
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(250);
    assert.equal(page.url(), first);
    const gap = await page.locator(selector).evaluate(node => innerHeight - node.getBoundingClientRect().bottom);
    assert.ok(Math.abs(gap - 16) < 2);
    // A separate gesture inside the viewing interval must still stop.
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(300);
    assert.equal(page.url(), first);
    assert.equal(await page.locator(selector).evaluate(node => innerHeight - node.getBoundingClientRect().bottom), gap);
    await page.mouse.wheel(0, 900);
    await page.waitForURL(base + "/archive/digital-data.html");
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
    await edge.waitFor();
    await scrollToElement(page, '[data-lecture-edge="next"]', 740);
    await edge.getByRole("button", { name: "再試行" }).waitFor();
    assert.equal(await page.locator(unit("society-data")).count(), 1);
    await edge.getByRole("button", { name: "再試行" }).click();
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
    assert.equal(await page.locator("main.term-page > [data-manual-ad]").count(), 0);
    for (const article of await page.locator("[data-term-article]").all()) {
      assert.equal(await article.locator("[data-manual-ad]").count(), 1);
      assert.equal(await article.locator(':scope > [data-manual-ad]:last-child').getAttribute("data-ad-initialized"), "true");
    }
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

test("branch candidates are prefetched, and a lab runs only when selected", async () => {
  const context = await createContext({ viewport: { width: 390, height: 850 }, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    const app = "/lab/radix-conversion/app.mjs";
    const lab = "/lab/radix-conversion/";
    const initial = "digital-conversion";
    const next = "digital-signed-float-text";
    const requests = [];
    page.on("request", request => requests.push({ path: new URL(request.url()).pathname, type: request.resourceType() }));
    await page.goto(base + lesson(initial));
    const down = page.locator(unit(initial) + ' + [data-reader-direction="down"]');
    const labCard = down.locator('[data-reader-kind="lab"]');
    await labCard.waitFor();
    const term = await down.locator('[data-reader-kind="term"]').getAttribute("href");
    for (const url of [lab, lesson(next), new URL(term).pathname]) {
      await page.waitForFunction(path => performance.getEntriesByType("resource").some(entry =>
        new URL(entry.name).pathname === path && entry.initiatorType === "fetch"), url);
    }
    assert.equal(requests.some(request => request.path === app), false);
    assert.equal(requests.some(request => request.path === lab && request.type === "document"), false);
    assert.equal(await page.locator("iframe[data-reader-lab-frame]").count(), 0);

    await labCard.tap();
    assert.equal(await labCard.getAttribute("data-reader-selected"), "");
    assert.equal(page.url(), base + lesson(initial));
    // The browser may prefetch a script, but only a confirmed choice can run it.
    assert.equal(requests.some(request => request.path === app && request.type === "script"), false);
    assert.equal(requests.some(request => request.path === lab && request.type === "document"), false);
    assert.equal(await page.locator("iframe[data-reader-lab-frame]").count(), 0);
    await labCard.tap();
    await page.waitForURL(base + lab);
    const labWindow = page.locator("iframe[data-reader-lab-frame][data-ready]");
    const frame = labWindow.contentFrame();
    const fitted = () => page.waitForFunction(() => {
      const lab = document.querySelector("iframe[data-reader-lab-frame][data-ready]");
      const body = lab?.contentDocument.body;
      return body && Math.abs(lab.clientHeight - body.getBoundingClientRect().height) <= 1;
    });
    await fitted();
    assert.equal(await labWindow.evaluate(el => el.clientWidth), 390);
    await frame.locator("#number-input").fill("31");
    await frame.locator(".convert-button").tap();
    await frame.locator("#assembly").getByText("11111", { exact: false }).first().waitFor();
    assert.equal(requests.some(request => request.path === app), true);
    await page.goBack();
    await page.waitForURL(base + lesson(initial));
    await page.goForward();
    await page.waitForURL(base + lab);
    assert.equal(await page.locator(".global-nav [aria-current=page]").textContent(), "ラボ");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    await frame.locator("#number-input").fill("12345678901234567890");
    await frame.locator(".convert-button").tap();
    await frame.locator("#assembly").getByText("12345678901234567890", { exact: false }).first().waitFor();
    await fitted();
    const expandedHeight = await labWindow.evaluate(el => el.clientHeight);
    assert.ok(expandedHeight > 2 * 850);
    const scrollBefore = await page.evaluate(() => scrollY);
    const touch = await context.newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart", touchPoints: [{ x: 185, y: 720 }],
    });
    for (const y of [700, 660, 610, 560, 500, 440]) {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove", touchPoints: [{ x: 185, y }],
      });
    }
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForFunction(y => scrollY > y + 100, scrollBefore);
    assert.equal(await labWindow.evaluate(el => el.contentWindow.scrollY), 0);
    await frame.locator("#number-input").fill("31");
    await frame.locator(".convert-button").tap();
    await fitted();
    assert.ok(await labWindow.evaluate(el => el.clientHeight) < expandedHeight);

    const labDown = page.locator('[data-reader-article="lab"] + [data-reader-direction="down"]');
    assert.deepEqual(await labDown.locator("a").evaluateAll(anchors => anchors.map(a => a.pathname)), [lesson(next)]);
    await labDown.evaluate(edge => scrollBy({
      top: edge.getBoundingClientRect().top - innerHeight * .65, behavior: "instant",
    }));
    await scrollToElement(page, unit(next));
    await page.waitForURL(base + lesson(next));
    await page.locator('[data-reader-article="lab"]').evaluate((element) => {
      scrollTo({ top: scrollY + element.getBoundingClientRect().top - 100, behavior: "instant" });
    });
    await page.waitForURL(base + lab);
    const returnEdge = page.locator(unit(initial) + " + nav");
    await returnEdge.evaluate(edge => scrollBy({
      top: edge.getBoundingClientRect().top - 460, behavior: "instant",
    }));
    await page.waitForURL(base + lesson(initial));
    assert.equal(await labCard.getAttribute("data-reader-selected"), "");
    const alternate = down.locator('[data-reader-kind="term"]');
    assert.equal(await alternate.getAttribute("href"), term);
    await alternate.tap();
    assert.equal(await alternate.getAttribute("data-reader-selected"), "");
    assert.equal(page.url(), base + lesson(initial));
    await alternate.tap();
    await page.waitForURL(term);
    assert.equal(await page.locator('iframe[data-reader-lab-frame]').count(), 0);
    assert.equal(await page.locator(unit(initial)).count(), 1);
    assert.equal(await returnEdge.locator("[data-reader-selected]").getAttribute("href"), term);
    assert.equal(await page.locator(".atlas-reader-edge + .atlas-reader-edge").count(), 0);
  } finally {
    await context.close();
  }
});

test("a nested lab returns to its immediate source's continuation", async () => {
  const context = await createContext();
  try {
    const page = await context.newPage();
    await page.goto(base + "/terms/rgb/");
    const term = page.locator('[data-reader-article="term"]').first();
    const down = page.locator('[data-reader-article="term"] + [data-reader-direction="down"]').first();
    const old = await down.locator('[data-reader-default]').getAttribute("href");
    const lectureChoice = down.locator('[data-reader-kind="lecture"]');
    await lectureChoice.click();
    assert.equal(await lectureChoice.getAttribute("data-reader-selected"), "");
    assert.equal(page.url(), base + "/terms/rgb/");
    await lectureChoice.click();
    await page.waitForURL(base + lesson("digital-image"));
    const lectureDown = page.locator(unit("digital-image") + ' + [data-reader-direction="down"]');
    assert.equal(await lectureDown.locator('[data-reader-default]').getAttribute("data-reader-kind"), "term");

    // Updating an existing read flag does not change a decided result.
    await term.locator("[data-term-read-status]").click();
    await term.evaluate(async (el) => {
      el.scrollIntoView({ block: "start", behavior: "instant" });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      scrollTo({ top: scrollY + el.getBoundingClientRect().bottom - innerHeight * .68, behavior: "instant" });
    });
    assert.equal(await down.locator('[data-reader-default]').getAttribute("href"), old);
    const labChoice = lectureDown.locator('[data-reader-kind="lab"]');
    await labChoice.click();
    assert.equal(await labChoice.getAttribute("data-reader-selected"), "");
    await labChoice.click();
    await page.waitForURL(base + "/lab/digital-image/");
    const labDown = page.locator('[data-reader-article="lab"] + [data-reader-direction="down"]');
    assert.deepEqual(await labDown.locator("a").evaluateAll(links => links.map(a => a.pathname)), [
      lesson("digital-computer"),
    ]);
    await page.locator("iframe[data-reader-lab-frame][data-ready]").waitFor();
    await page.goBack();
    await page.waitForURL(base + lesson("digital-image"));
    await page.goForward();
    await page.waitForURL(base + "/lab/digital-image/");
    await page.reload();
    await page.locator('main.lab-content-page').waitFor();
    assert.equal(await page.locator("[data-reader-article]").count(), 0);
    assert.equal(await page.locator("[data-reader-candidate]").count(), 0);
    assert.equal(new URL(page.url()).pathname, "/lab/digital-image/");
  } finally {
    await context.close();
  }
});

test("lecture branch samples unique links from the loaded lesson body", async () => {
  const context = await createContext();
  try {
    await context.addInitScript(() => { Math.random = () => .6; });
    const page = await context.newPage();
    const initial = "society-data";
    await page.route(url => url.pathname === lesson(initial), async route => {
      const response = await route.fetch();
      const links = `<div class="section-body"><a href="/terms/bit/">ビット</a>
        <a href="/terms/bit/#term-heading">別のビットのリンク</a>
        <a href="/terms/rgb/index.html">RGB</a></div>`;
      const html = (await response.text()).replace(
        /<!-- lecture-body:start -->[\s\S]*?<!-- lecture-body:end -->/,
        links,
      );
      await route.fulfill({ response, body: html });
    });
    await page.goto(base + lesson(initial));
    const candidates = page.locator(unit(initial) + " + nav [data-reader-candidate]");
    await candidates.first().waitFor();
    assert.deepEqual(await candidates.evaluateAll(links => links.map(a => a.pathname)), [
      "/terms/rgb/", lesson("society-media"), "/info1-quiz-app/app/",
    ]);
  } finally {
    await context.close();
  }
});

test("a second occurrence of the same lesson retains independent fragment IDs", async () => {
  const context = await createContext();
  try {
    const page = await context.newPage();
    const first = orderedSections[0].id;
    await page.goto(base + lesson(first));
    for (const { id } of orderedSections) {
      await page.locator(unit(id)).first().waitFor({ state: "attached" });
      await page.locator(unit(id) + ' + nav [data-reader-default]').first().evaluate((edge) => {
        scrollTo({ top: scrollY + edge.getBoundingClientRect().top - innerHeight * .75, behavior: "instant" });
      });
    }
    const repeated = page.locator(unit(first)).nth(1);
    await repeated.waitFor({ state: "attached" });
    const ids = await page.locator(unit(first) + " [id]").evaluateAll(nodes => nodes.map(node => node.id));
    assert.ok(ids.length > 2);
    assert.equal(new Set(ids).size, ids.length);
    await repeated.evaluate((element) => {
      scrollTo({ top: scrollY + element.getBoundingClientRect().top - 100, behavior: "instant" });
    });
    await page.waitForURL(base + lesson(first));
    assert.equal(await page.locator("#section-nav [aria-current]").getAttribute("data-section-id"), first);
  } finally {
    await context.close();
  }
});

for (const width of [390, 1280]) {
  test(`branch screens reveal the default and lift a chosen preview at ${width}px`, async () => {
    const context = await createContext({ viewport: { width, height: 850 }, isMobile: width === 390, hasTouch: width === 390, reducedMotion: "no-preference" });
    try {
      const page = await context.newPage();
      await page.goto(base + lesson("digital-conversion"));
      const stage = page.locator(unit("digital-conversion") + ' + [data-reader-direction="down"]');
      const primary = stage.locator('[data-reader-default]');
      const lab = stage.locator('[data-reader-kind="lab"]');
      await primary.waitFor();
      assert.equal(await stage.locator('.atlas-reader-preview').count(), 5);
      await primary.locator('.atlas-reader-preview p').filter({ hasText: "補数" }).waitFor({ state: "attached" });
      await lab.locator('.atlas-reader-preview p').filter({ hasText: "途中計算" }).waitFor({ state: "attached" });
      assert.deepEqual(await stage.locator("a").evaluateAll(nodes => nodes.map(n => n.dataset.readerKind)), ["lecture", "term", "video", "lab", "app"]);
      assert.equal(await stage.getByText("次の教材", { exact: true }).count(), 0);
      assert.equal(await stage.evaluate(el => getComputedStyle(el).borderTopWidth), "0px");
      const placeStage = (y) => stage.evaluate((node, y) => {
        scrollTo({ top: scrollY + node.getBoundingClientRect().top - y, behavior: "instant" });
      }, y);
      await placeStage(605);
      await page.waitForFunction(() => {
        const edge = document.querySelector('[data-lecture-unit="digital-conversion"] + nav');
        const choices = edge.querySelector(".atlas-reader-choices");
        return edge.querySelector("[data-reader-selected]").getBoundingClientRect().top < choices.getBoundingClientRect().top - 2;
      });
      await placeStage(285);
      const next = page.locator(unit("digital-signed-float-text"));
      await page.waitForFunction(() => {
        const article = document.querySelector('[data-lecture-unit="digital-signed-float-text"]');
        return article && Number(article.style.opacity) > .05 && article.hasAttribute("data-reader-moving");
      });
      const assertAligned = () => page.waitForFunction(() => {
        const article = document.querySelector('[data-lecture-unit="digital-signed-float-text"]');
        const preview = document.querySelector('[data-lecture-unit="digital-conversion"] + nav [data-reader-selected] .atlas-reader-sheet');
        if (!article?.hasAttribute("data-reader-moving") || !preview) return false;
        const a = article.getBoundingClientRect();
        const b = preview.getBoundingClientRect();
        return Math.abs(a.top - b.top) < 1 && Math.abs(a.left - b.left) < 1 && Math.abs(a.width - b.width) < 1;
      }, null, { timeout: 4000 });
      await assertAligned();
      const opening = await next.boundingBox();
      await placeStage(100);
      await page.waitForFunction(({ width, y }) => {
        const next = document.querySelector('[data-lecture-unit="digital-signed-float-text"]').getBoundingClientRect();
        return next.width > width + 20 && next.top < y;
      }, opening);
      await assertAligned();
      assert.equal(await page.locator("iframe[data-reader-lab-frame]").count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const boundary = page.locator(unit("digital-conversion") + " + nav");
      await boundary.evaluate(el => scrollTo({ top: scrollY + el.getBoundingClientRect().bottom + 40, behavior: "instant" }));
      await page.waitForURL(base + lesson("digital-signed-float-text"));
      // Return directly to the same intermediate frame, then choose another route.
      await placeStage(285);
      await assertAligned();
      const closing = await next.boundingBox();
      for (const axis of ["x", "y", "width"]) {
        assert.ok(Math.abs(opening[axis] - closing[axis]) < 2, `reverse ${axis}`);
      }
      await placeStage(480);
      await page.waitForURL(base + lesson("digital-conversion"));
      if (width === 390) await lab.tap();
      else await lab.click();
      assert.equal(await lab.getAttribute("data-reader-selected"), "");
      assert.equal(page.url(), base + lesson("digital-conversion"));
      assert.equal(await page.locator("iframe[data-reader-lab-frame]").count(), 0);
      if (width === 390) await lab.tap();
      else await lab.click();
      await page.waitForURL(base + "/lab/radix-conversion/");
      const labPage = page.locator("iframe[data-reader-lab-frame][data-ready]");
      await labPage.contentFrame().locator("#conversion-form").waitFor();
      assert.ok(await labPage.evaluate(frame => {
        const { left, width } = frame.getBoundingClientRect();
        return Math.abs(left) < 1 && Math.abs(width - document.documentElement.clientWidth) < 1;
      }));
      assert.equal(await lab.getAttribute("data-reader-selected"), "");
      assert.equal(await page.locator(".atlas-reader-edge + .atlas-reader-edge").count(), 0);
      await page.waitForFunction(() => !document.querySelector("[data-reader-article=lab]").hasAttribute("data-reader-moving"));
      const labEdge = page.locator('[data-reader-article="lab"] + nav');
      const onlyCard = labEdge.locator('[data-reader-selected] .atlas-reader-sheet');
      await onlyCard.waitFor();
      assert.equal(await labEdge.locator("[data-reader-candidate]").count(), 1);
      assert.equal(await onlyCard.locator(".atlas-reader-preview p").isVisible(), true);
      await labEdge.evaluate(edge => scrollBy({
        top: edge.getBoundingClientRect().top - 300, behavior: "instant",
      }));
      await page.waitForFunction((viewportWidth) => {
        const edge = document.querySelector('[data-reader-article="lab"] + nav');
        const article = edge.nextElementSibling;
        const card = edge.querySelector(".atlas-reader-sheet");
        if (!article?.hasAttribute("data-reader-moving") || !card) return false;
        const pageBox = article.getBoundingClientRect();
        const cardBox = card.getBoundingClientRect();
        const grows = viewportWidth > 700
          ? pageBox.width > card.parentElement.offsetWidth + 10
          : pageBox.width >= card.parentElement.offsetWidth - 1;
        return grows
          && Math.abs(pageBox.width - cardBox.width) < 1
          && Math.abs(pageBox.top - cardBox.top) < 1;
      }, width);
      const returnSamples = await boundary.evaluate(async (edge) => {
        const samples = [];
        for (const y of [-250, -100, -40, 10, 90, 86, 92, 170, 240, 320, 450]) {
          const destination = scrollY + edge.getBoundingClientRect().top - y;
          scrollTo({ top: destination, behavior: "instant" });
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const next = edge.nextElementSibling;
          const sheet = edge.querySelector("[data-reader-selected] .atlas-reader-sheet");
          samples.push({
            drift: Math.abs(scrollY - destination),
            width: next.getBoundingClientRect().width,
            topError: next.hasAttribute("data-reader-moving")
              ? Math.abs(next.getBoundingClientRect().top - sheet.getBoundingClientRect().top) : 0,
            article: location.pathname,
          });
        }
        return samples;
      });
      for (const sample of returnSamples) {
        assert.ok(sample.drift < 2 && sample.topError < 1, JSON.stringify(sample));
      }
      assert.ok(returnSamples.at(-1).width < returnSamples[0].width * .6);
      const visited = returnSamples.map(sample => sample.article);
      assert.equal(visited[0], "/lab/radix-conversion/");
      assert.equal(visited.at(-1), lesson("digital-conversion"));
      assert.equal(visited.filter((url, index) => index && url !== visited[index - 1]).length, 1);
    } finally {
      await context.close();
    }
  });
}

test("the desktop contents belongs to the active lesson in either reading direction", async () => {
  const context = await createContext({ viewport: { width: 1280, height: 850 } });
  try {
    const page = await context.newPage();
    const sidebar = page.locator(".atlas-reader-course .section-sidebar");
    const assertLesson = async (key) => {
      await page.waitForURL(base + lesson(key));
      await sidebar.waitFor();
      assert.equal(await sidebar.locator("#section-nav [aria-current=page]").getAttribute("data-section-id"), key);
      assert.ok(await page.locator(unit(key)).evaluate((article) =>
        document.querySelector(".atlas-reader-course .section-sidebar").getBoundingClientRect().right
          < article.getBoundingClientRect().left));
      assert.equal(await page.locator(unit(key) + " .lecture-heading-link").evaluate(a => a.pathname), "/LectureNote/");
    };

    await page.goto(base + "/terms/bps/");
    const term = page.locator('[data-reader-article="term"]').first();
    const edge = term.locator("xpath=following-sibling::nav[1]");
    const lectureLink = edge.locator('[data-reader-kind="lecture"]');
    await lectureLink.waitFor();
    assert.equal(await sidebar.isVisible(), false);
    assert.equal(await term.locator(".term-heading-link").evaluate(a => a.pathname), "/terms/");
    await lectureLink.click();
    assert.equal(await lectureLink.getAttribute("data-reader-selected"), "");
    assert.equal(page.url(), base + "/terms/bps/");
    await lectureLink.click();
    await assertLesson("network-routing");
    const chapter = sidebar.locator('a[data-section-id="network-dns"]');
    await chapter.click();
    await assertLesson("network-dns");

    const lessonEdge = page.locator(unit("network-dns") + " + nav");
    const candidate = lessonEdge.locator('[data-reader-kind="term"]');
    const termURL = await candidate.getAttribute("href");
    await candidate.click();
    assert.equal(await candidate.getAttribute("data-reader-selected"), "");
    assert.equal(page.url(), base + lesson("network-dns"));
    await candidate.click();
    await page.waitForURL(termURL);
    assert.equal(await sidebar.isVisible(), false);
    const currentTerm = page.locator(unit("network-dns") + " + nav + [data-reader-article=term]");
    assert.equal(await currentTerm.locator(".term-heading-link").evaluate(a => a.pathname), "/terms/");
    await scrollToElement(page, unit("network-dns"));
    await assertLesson("network-dns");
  } finally {
    await context.close();
  }
});

test("a delayed branch keeps its cards, lift and boundary height through the handoff", async () => {
  const context = await createContext({ viewport: { width: 390, height: 850 }, hasTouch: true, reducedMotion: "no-preference" });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  try {
    await context.route("**/LectureNote/network-routing.html", async route => {
      await gate;
      await route.continue();
    });
    const page = await context.newPage();
    await page.goto(base + "/terms/bps/");
    const boundary = page.locator("[data-reader-article]").first().locator("xpath=following-sibling::nav[1]");
    const lecture = boundary.locator('[data-reader-kind="lecture"]');
    await lecture.waitFor();
    await boundary.evaluate(n => scrollBy(0, n.getBoundingClientRect().top - 360));
    await page.waitForFunction(() => document.querySelector("[data-reader-moving]"));
    const before = await lecture.evaluate(link => {
      const edge = link.closest("nav");
      const choices = edge.querySelector(".atlas-reader-choices");
      const selected = edge.querySelector("[data-reader-selected]");
      return {
        lift: selected.getBoundingClientRect().top - selected.offsetTop - choices.getBoundingClientRect().top,
        height: edge.offsetHeight,
      };
    });
    assert.ok(before.lift < -4);
    const card = await lecture.elementHandle();
    await lecture.tap();
    const afterTap = await card.evaluate(link => link.getBoundingClientRect().top - link.offsetTop - link.closest("nav").querySelector(".atlas-reader-choices").getBoundingClientRect().top);
    assert.ok(Math.abs(before.lift - afterTap) < 1);
    assert.equal(page.url(), base + "/terms/bps/");
    await page.evaluate(() => scrollBy(0, 90));
    await boundary.getByRole("status").filter({ hasText: "読み込んでいます" }).waitFor();
    assert.equal(await boundary.evaluate(n => n.offsetHeight), before.height);
    release();
    const aligned = await page.waitForFunction(() => {
      const edge = document.querySelector('[data-reader-article="term"] + nav');
      const link = edge?.querySelector('[data-reader-kind="lecture"]');
      const article = edge?.nextElementSibling;
      if (!article?.matches('[data-lecture-unit="network-routing"][data-reader-moving]')) return null;
      if (!link?.isConnected || !link.hasAttribute("data-reader-selected")) return null;
      const sheet = link.querySelector(".atlas-reader-sheet").getBoundingClientRect();
      const box = article.getBoundingClientRect();
      return Math.max(Math.abs(sheet.top - box.top), Math.abs(sheet.left - box.left), Math.abs(sheet.width - box.width));
    });
    assert.ok((await aligned.jsonValue()) < 1, "handoff drifted");
  } finally {
    release();
    await context.close();
  }
});

for (const width of [390, 1280]) {
  test(`clicking default branch card auto-scrolls through morph transition at ${width}px`, async () => {
    const context = await createContext({
      viewport: { width, height: 850 },
      isMobile: width === 390,
      hasTouch: width === 390,
      reducedMotion: "no-preference",
    });
    try {
      const page = await context.newPage();
      await page.goto(base + lesson("digital-conversion"));
      const stage = page.locator(unit("digital-conversion") + ' + [data-reader-direction="down"]');
      const primary = stage.locator("[data-reader-default]");
      const termCard = stage.locator('[data-reader-kind="term"]');
      await primary.waitFor();

      if (width === 390) {
        const boxes = await stage.locator("a").evaluateAll((links) => links.map((link) => {
          const rect = link.getBoundingClientRect();
          return {
            isDefault: link.hasAttribute("data-reader-default"),
            top: rect.top,
            width: rect.width,
          };
        }));
        assert.equal(boxes.length, 5);
        const nonDefaults = boxes.filter((box) => !box.isDefault);
        assert.ok(nonDefaults.every((box) => box.width > 150 && Math.abs(box.width - nonDefaults[0].width) < 1));
        assert.ok(boxes.find((box) => box.isDefault).width > nonDefaults[0].width * 1.4);
        const firstRow = boxes.filter((box) => box.top < Math.min(...boxes.map(b => b.top)) + 45);
        assert.equal(firstRow.length, 1);
        assert.ok(firstRow.some((box) => box.isDefault));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      }

      await stage.evaluate((node) => {
        scrollTo({ top: scrollY + node.getBoundingClientRect().top - 520, behavior: "instant" });
      });

      // Tapping/clicking an unselected card selects and slightly enlarges it without scrolling.
      const beforeTermWidth = await termCard.locator(".atlas-reader-sheet").evaluate((el) => el.getBoundingClientRect().width);
      if (width === 390) await termCard.tap();
      else await termCard.click();
      assert.equal(await termCard.getAttribute("data-reader-selected"), "");
      assert.equal(page.url(), base + lesson("digital-conversion"));
      await page.waitForFunction((w) => {
        const sheet = document.querySelector('[data-lecture-unit="digital-conversion"] + nav [data-reader-kind="term"] .atlas-reader-sheet');
        return sheet && sheet.getBoundingClientRect().width > w + 4;
      }, beforeTermWidth);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

      // Tapping/clicking the default card once re-selects it without scrolling; tapping it again auto-scrolls.
      if (width === 390) await primary.tap();
      else await primary.click();
      assert.equal(await primary.getAttribute("data-reader-selected"), "");
      assert.equal(page.url(), base + lesson("digital-conversion"));

      await page.evaluate(() => {
        window.__sawMorph = false;
        const obs = new MutationObserver(() => {
          if (document.querySelector('[data-lecture-unit="digital-signed-float-text"][data-reader-moving]')) {
            window.__sawMorph = true;
          }
        });
        obs.observe(document.body, { attributes: true, subtree: true, attributeFilter: ["data-reader-moving", "style"] });
      });

      if (width === 390) await primary.tap();
      else await primary.click();

      await page.waitForURL(base + lesson("digital-signed-float-text"));
      await page.waitForFunction(() => !document.querySelector('[data-lecture-unit="digital-signed-float-text"][data-reader-moving]'));
      assert.equal(await page.evaluate(() => window.__sawMorph), true);
    } finally {
      await context.close();
    }
  });
}

test("inline term links open inside the stream and return to the exact reading position", async () => {
  const context = await createContext({
    viewport: { width: 390, height: 850 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "no-preference",
  });
  try {
    const page = await context.newPage();
    await page.goto(base + lesson("digital-image"));
    const links = page.locator(unit("digital-image") + " .section-body a.lecture-term-link");
    await links.first().waitFor();
    assert.equal(await links.evaluateAll((els) => els.every((el) => !el.hasAttribute("target"))), true);
    assert.equal(await links.evaluateAll((els) => els.every((el) => Boolean(el.dataset.lectureTermTag))), true);

    const targetLink = links.nth(1);
    const termHref = await targetLink.getAttribute("href");
    await targetLink.evaluate((el) => {
      scrollTo({ top: scrollY + el.getBoundingClientRect().top - 220, behavior: "instant" });
    });
    const savedScrollY = await page.evaluate(() => scrollY);

    await page.evaluate(() => {
      window.__sawMorph = false;
      window.__scrollFrames = [];
      window.__transitionSamples = [];
      const obs = new MutationObserver(() => {
        if (document.querySelector('[data-reader-article="term"][data-reader-moving]')) {
          window.__sawMorph = true;
        }
      });
      obs.observe(document.body, { attributes: true, subtree: true, attributeFilter: ["data-reader-moving"] });
      window.addEventListener("scroll", () => window.__scrollFrames.push(Math.round(scrollY)), { passive: true });
      const sampleMorph = (t) => {
        const edge = document.querySelector('[data-lecture-unit="digital-image"] + nav');
        const term = document.querySelector('[data-reader-article="term"]');
        if (edge && term) {
          const blend = Number(edge.style.getPropertyValue("--reader-blend") || 0);
          const rect = term.getBoundingClientRect();
          if (blend > 0 || window.__transitionSamples.length > 0) {
            window.__transitionSamples.push({ t, blend, termTop: rect.top, moving: term.hasAttribute("data-reader-moving") });
          }
        }
        if (performance.now() - window.__morphStart < 2600) requestAnimationFrame(sampleMorph);
      };
      window.__morphStart = performance.now();
      requestAnimationFrame(sampleMorph);
    });

    await targetLink.tap();
    await page.waitForURL(new URL(termHref, base).href);
    await page.waitForFunction(() => {
      const term = document.querySelector('[data-reader-article="term"]');
      return term && !term.hasAttribute("data-reader-moving") && term.getBoundingClientRect().top < 40;
    });
    assert.equal(await page.locator(".atlas-reader-return").count(), 0);
    assert.equal(await page.evaluate(() => window.__sawMorph), true);
    const { scrollFrames, morphSamples } = await page.evaluate(() => ({
      scrollFrames: {
        finalY: Math.round(scrollY),
        frames: window.__scrollFrames,
      },
      morphSamples: window.__transitionSamples,
    }));
    const midFrames = scrollFrames.frames.filter((y) => y > savedScrollY + 40 && y < scrollFrames.finalY - 40);
    assert.ok(midFrames.length >= 2, `expected smooth multi-frame approach scroll, got ${JSON.stringify(scrollFrames)}`);
    const morphMoves = morphSamples.slice(1).map((cur, i) => ({
      dt: cur.t - morphSamples[i].t,
      dTop: cur.termTop - morphSamples[i].termTop,
      prevMoving: morphSamples[i].moving,
      curMoving: cur.moving,
    }));
    const settleHandoff = morphMoves.find((m) => m.prevMoving && !m.curMoving);
    assert.ok(settleHandoff, `expected morph to finish settling smoothly, got ${JSON.stringify(morphMoves.slice(-8))}`);
    assert.ok(Math.abs(settleHandoff.dTop) < 70, `expected smooth handoff delta (< 70px), got ${JSON.stringify(settleHandoff)}`);

    // Continuing downward past an inline term returns to the originating lecture page.
    const termEdge = page.locator('[data-reader-article="term"] + nav');
    assert.equal(await termEdge.locator('[data-reader-default]').getAttribute("href"), new URL(lesson("digital-image"), base).href);

    // Using browser Back restores the exact reading position and highlights the trigger link.
    await page.goBack();
    await page.waitForURL(base + lesson("digital-image"));
    const restoredY = await page.evaluate(() => scrollY);
    assert.ok(Math.abs(restoredY - savedScrollY) <= 3, `expected goBack to ${savedScrollY}, got ${restoredY}`);
    assert.equal(await targetLink.evaluate((el) => el.classList.contains("is-return-highlight")), true);

    // Following the term's return card brings back digital-image, which continues to the next lecture section.
    await page.goForward();
    await page.waitForURL(new URL(termHref, base).href);
    const returnCard = termEdge.locator('[data-reader-default]');
    await returnCard.evaluate((el) => scrollTo({ top: scrollY + el.getBoundingClientRect().top - 420, behavior: "instant" }));
    await returnCard.tap();
    await page.waitForFunction(() => new URL(location.href).pathname === "/LectureNote/digital-image.html"
      && document.querySelectorAll('[data-lecture-unit="digital-image"]').length === 2);
    const returnedEdge = page.locator(unit("digital-image") + " + nav").nth(1);
    assert.equal(await returnedEdge.locator('[data-reader-default]').getAttribute("href"), new URL(lesson("digital-computer"), base).href);
  } finally {
    await context.close();
  }
});

for (const width of [390, 820]) {
  test(`phone and tablet hide static chrome while providing on-demand TOC dialog at ${width}px`, async () => {
    const context = await createContext({ viewport: { width, height: 850 }, isMobile: width === 390, hasTouch: width === 390 });
    try {
      const page = await context.newPage();
      await page.goto(base + lesson("digital"));
      assert.match(await page.locator("#lecture-contents-title").textContent(), /デジタル/);
      assert.equal(await page.locator(".lecture-contents-header .lecture-heading-link").evaluate((a) => a.pathname), "/LectureNote/");

      await page.goto(base + lesson("digital-image"));
      assert.equal(await page.locator(".section-sidebar").isVisible(), false);
      assert.equal(await page.locator("body").evaluate((el) => getComputedStyle(el).paddingBottom), "0px");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await page.locator(unit("digital-image") + " .lecture-heading-field").evaluate((a) => a.pathname), "/LectureNote/digital.html");

      const trigger = page.locator(".lecture-toc-trigger:visible");
      await trigger.waitFor();

      // Header hides when scrolling down so it takes 0px during reading, and returns on scroll up.
      await page.evaluate(() => scrollTo({ top: 900, behavior: "instant" }));
      await page.waitForFunction(() => document.documentElement.classList.contains("header-is-hidden"));
      await page.evaluate(() => scrollTo({ top: 760, behavior: "instant" }));
      await page.waitForFunction(() => !document.documentElement.classList.contains("header-is-hidden"));

      await trigger.click();
      const dialog = page.locator("dialog.lecture-toc-dialog[open]");
      await dialog.waitFor();
      assert.ok(Math.abs((await page.evaluate(() => scrollY)) - 760) <= 2);
      assert.equal(await dialog.locator('[data-dialog-field="digital"]').evaluate((d) => d.open), true);
      assert.equal(await dialog.locator('[data-dialog-field="network"]').evaluate((d) => d.open), false);
      assert.equal(await dialog.locator('[data-dialog-section="digital-image"]').getAttribute("aria-current"), "page");

      await dialog.locator('[data-dialog-field="network"] summary').click();
      assert.equal(await dialog.locator('[data-dialog-field="network"]').evaluate((d) => d.open), true);
      assert.equal(await dialog.locator('[data-dialog-field="digital"]').evaluate((d) => d.open), false);
      const networkLinks = dialog.locator('[data-dialog-field="network"] .lecture-toc-dialog__links a');
      assert.equal(await networkLinks.count(), 14);
      assert.equal(await networkLinks.evaluateAll((els) => els.every((el) => el.getBoundingClientRect().height >= 44)), true);
      const tocBody = dialog.locator(".lecture-toc-dialog__body");
      const scrollMetrics = await tocBody.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }));
      assert.ok(scrollMetrics.sh > scrollMetrics.ch, `expected scrollable TOC body, got ${JSON.stringify(scrollMetrics)}`);
      const lastNetworkLink = dialog.locator('[data-dialog-section="network-integrity"]');
      await lastNetworkLink.scrollIntoViewIfNeeded();
      assert.equal(await tocBody.evaluate((bodyEl) => {
        const b = bodyEl.getBoundingClientRect();
        const l = bodyEl.querySelector('[data-dialog-section="network-integrity"]').getBoundingClientRect();
        return l.top >= b.top - 1 && l.bottom <= b.bottom + 1;
      }), true);

      await dialog.locator('[data-dialog-section="network-scope"]').click();
      await page.waitForURL(base + lesson("network-scope"));
      assert.equal(await page.locator("dialog.lecture-toc-dialog[open]").count(), 0);
    } finally {
      await context.close();
    }
  });
}

test("desktop sidebar toggles other fields and jumps to section h3 subheadings", async () => {
  const context = await createContext({ viewport: { width: 1280, height: 850 } });
  try {
    const page = await context.newPage();
    await page.goto(base + lesson("society-copyright"));
    const sidebar = page.locator(".atlas-reader-course .section-sidebar");
    await sidebar.waitFor();

    const digitalToggle = sidebar.locator('[data-lecture-field="digital"] .course-field-toggle');
    const digitalPane = sidebar.locator('[data-lecture-field="digital"] .lecture-field-toc');
    assert.equal(await digitalToggle.getAttribute("aria-expanded"), "false");
    assert.equal(await digitalPane.isVisible(), false);
    await digitalToggle.click();
    assert.equal(await digitalToggle.getAttribute("aria-expanded"), "true");
    assert.equal(await digitalPane.isVisible(), true);
    assert.equal(new URL(page.url()).pathname, lesson("society-copyright"));

    const subitems = sidebar.locator(".section-subnav__item");
    assert.equal(await subitems.count(), 3);
    const lastText = (await subitems.last().textContent()).trim();
    await subitems.last().click();
    const targetTop = await page.locator(unit("society-copyright") + " .section-body > h3").filter({ hasText: lastText }).evaluate((el) => el.getBoundingClientRect().top);
    assert.ok(targetTop >= -10 && targetTop < 250, `expected subheading near top, got ${targetTop}`);
  } finally {
    await context.close();
  }
});

test("figure lightbox zoom controls and table horizontal scroll cues work", async () => {
  const context = await createContext({ viewport: { width: 390, height: 850 }, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    await page.goto(base + lesson("digital-image"));
    const tableShell = page.locator(unit("digital-image") + " .horizontal-scroll-cue--content:has(> .table-wrap)").first();
    await tableShell.waitFor();
    await page.waitForFunction(() => {
      const shell = document.querySelector('[data-lecture-unit="digital-image"] .horizontal-scroll-cue--content:has(> .table-wrap)');
      return shell?.classList.contains("has-overflow") && shell?.classList.contains("is-at-start");
    });
    await tableShell.locator(".table-wrap").evaluate((wrap) => { wrap.scrollLeft = 80; });
    await page.waitForFunction(() => {
      const shell = document.querySelector('[data-lecture-unit="digital-image"] .horizontal-scroll-cue--content:has(> .table-wrap)');
      return !shell?.classList.contains("is-at-start");
    });

    await page.locator(unit("digital-image") + " .figure-zoom-trigger").first().click();
    const lightbox = page.locator("dialog.figure-lightbox[open]");
    await lightbox.waitFor();
    await page.waitForFunction(() => document.querySelector(".figure-lightbox__image").naturalWidth > 0);
    assert.equal(await lightbox.locator(".figure-lightbox__zoom-level").textContent(), "100%");
    assert.equal(await lightbox.locator(".figure-lightbox__zoom-out").isDisabled(), true);
    assert.equal(await lightbox.locator(".figure-lightbox__zoom-reset").isDisabled(), true);

    await lightbox.locator(".figure-lightbox__zoom-in").click();
    assert.notEqual(await lightbox.locator(".figure-lightbox__zoom-level").textContent(), "100%");
    assert.equal(await lightbox.locator(".figure-lightbox__zoom-out").isDisabled(), false);
    assert.equal(await lightbox.locator(".figure-lightbox__zoom-reset").isDisabled(), false);

    await lightbox.locator(".figure-lightbox__zoom-reset").click();
    assert.equal(await lightbox.locator(".figure-lightbox__zoom-level").textContent(), "100%");
    await lightbox.locator(".figure-lightbox__close").click();
    assert.equal(await page.locator("dialog.figure-lightbox[open]").count(), 0);
  } finally {
    await context.close();
  }
});

test("lecture branch prioritizes unread and wrong-history terms", async () => {
  const context = await createContext({ viewport: { width: 1280, height: 850 } });
  try {
    await context.addInitScript(() => {
      localStorage.setItem("studyAtlasTerms:v1", JSON.stringify({
        v: 1,
        terms: {
          "ビット": { read: true },
          "16進数": { read: true },
          "2進数": { read: true },
        },
      }));
      localStorage.setItem("info1LearningRecord:v1", JSON.stringify({
        v: 1,
        q: {
          simple_original_048: [3, 0, 0],
        },
      }));
    });
    const page = await context.newPage();
    const tagsLoaded = page.waitForResponse((res) => res.url().endsWith("/data/term-question-tags.json") && res.ok());
    await page.goto(base + lesson("digital-analog"));
    await tagsLoaded;

    // Advance to digital-bases-bits so its relations run with loaded scores and read flags.
    const nextCard = page.locator(unit("digital-analog") + ' + nav [data-reader-default]');
    await nextCard.waitFor();
    await nextCard.click();
    await page.waitForURL(base + lesson("digital-bases-bits"));
    const termCard = page.locator(unit("digital-bases-bits") + ' + nav [data-reader-kind="term"]');
    await termCard.waitFor();
    assert.equal(new URL(await termCard.getAttribute("href")).pathname, "/terms/byte/");
  } finally {
    await context.close();
  }
});

test("non-link emphasis flows inline in bold while term links keep inline blue pill styling", async () => {
  const desktopChecks = [
    { section: "digital-adders", multiNodeTexts: ["C（上の桁へ送る繰り上がり）"], expectLinks: false, allowSoftWrap: true },
    { section: "digital-bases-bits", multiNodeTexts: ["1バイト（byte）"], expectLinks: true },
    { section: "network-addressing", multiNodeTexts: ["宛先IPアドレス"], expectLinks: true },
    { section: "network-cryptography", multiNodeTexts: ["ハイブリッド暗号の一例"], expectLinks: true },
    { section: "society-media", multiNodeTexts: ["伝送メディア"], expectLinks: true },
    { section: "society-personal-data", multiNodeTexts: ["個人情報保護法"], expectLinks: true },
  ];

  const desktopContext = await createContext({ viewport: { width: 1280, height: 900 } });
  try {
    const page = await desktopContext.newPage();
    for (const { section, multiNodeTexts, expectLinks, allowSoftWrap = false } of desktopChecks) {
      await page.goto(base + lesson(section));
      if (expectLinks) {
        await page.locator(`${unit(section)} .section-body a.lecture-term-link`).first().waitFor();
      } else {
        await page.locator(`${unit(section)} + nav [data-reader-default]`).waitFor();
      }

      const audit = await page.evaluate(({ unitSelector, multiNodeTexts, allowSoftWrap }) => {
        const container = document.querySelector(`${unitSelector} .section-body`);
        const emphNodes = [...container.querySelectorAll(".lecture-emphasis")];
        const linkNodes = [...container.querySelectorAll("a.lecture-term-link")];

        const badDisplay = [...emphNodes, ...linkNodes]
          .filter((el) => getComputedStyle(el).display !== "inline")
          .map((el) => `${el.tagName}.${el.className}:${getComputedStyle(el).display}`);

        const badNonLinkEmph = emphNodes
          .filter((el) => !el.querySelector("a.lecture-term-link"))
          .map((el) => {
            const style = getComputedStyle(el);
            return {
              text: el.textContent.trim(),
              bg: style.backgroundColor,
              color: style.color,
              weight: Number(style.fontWeight),
            };
          })
          .filter((item) => item.bg !== "rgba(0, 0, 0, 0)" || item.color === "rgb(50, 101, 150)" || item.weight < 700);

        const badLinks = linkNodes
          .map((el) => {
            const style = getComputedStyle(el);
            return {
              text: el.textContent.trim(),
              bg: style.backgroundColor,
              color: style.color,
              decoration: style.textDecorationLine,
            };
          })
          .filter((item) => item.color !== "rgb(50, 101, 150)" || item.bg === "rgba(0, 0, 0, 0)" || !item.decoration.includes("underline"));

        const stacked = multiNodeTexts.map((targetText) => {
          const match = emphNodes.find((el) => el.textContent.trim().replace(/\s+/g, " ") === targetText);
          if (!match) return { targetText, missing: true };
          const lineHeight = parseFloat(getComputedStyle(match).lineHeight);
          const clientRects = [...match.getClientRects()];
          const oversizedRects = clientRects.filter((r) => r.height >= lineHeight * 1.4).length;
          if (!allowSoftWrap) {
            const rect = match.getBoundingClientRect();
            return {
              targetText,
              height: rect.height,
              lineHeight,
              oversizedRects,
              ok: rect.height < lineHeight * 1.6 && oversizedRects === 0,
            };
          }
          const carrySpan = match.querySelector("#keyword-digital-carry");
          const closingNode = carrySpan?.nextSibling;
          if (!carrySpan || !closingNode || closingNode.nodeType !== Node.TEXT_NODE) {
            return { targetText, missingCarryParts: true };
          }
          const range = document.createRange();
          range.selectNodeContents(closingNode);
          const carryRect = carrySpan.getBoundingClientRect();
          const closingRect = range.getBoundingClientRect();
          const sameLine = Math.abs(carryRect.bottom - closingRect.bottom) < 6;
          return {
            targetText,
            oversizedRects,
            sameLine,
            ok: oversizedRects === 0 && sameLine,
          };
        }).filter((item) => item.missing || item.missingCarryParts || !item.ok);

        return {
          emphCount: emphNodes.length,
          linkCount: linkNodes.length,
          badDisplay,
          badNonLinkEmph,
          badLinks,
          stacked,
        };
      }, { unitSelector: unit(section), multiNodeTexts, allowSoftWrap });

      assert.ok(audit.emphCount > 0, `${section}: expected .lecture-emphasis nodes`);
      if (expectLinks) {
        assert.ok(audit.linkCount > 0, `${section}: expected a.lecture-term-link nodes`);
      } else {
        assert.equal(audit.linkCount, 0, `${section}: expected 0 a.lecture-term-link nodes`);
      }
      assert.deepEqual(audit.badDisplay, [], `${section}: expected display: inline`);
      assert.deepEqual(audit.badNonLinkEmph, [], `${section}: non-link emphasis should be bold without blue highlight`);
      assert.deepEqual(audit.badLinks, [], `${section}: term links should keep blue pill underline`);
      assert.deepEqual(audit.stacked, [], `${section}: multi-node emphasis should stay inline without vertical stacking`);
    }
  } finally {
    await desktopContext.close();
  }

  const mobileContext = await createContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const page = await mobileContext.newPage();

    await page.goto(base + lesson("digital-adders"));
    await page.locator(`${unit("digital-adders")} + nav [data-reader-default]`).waitFor();
    const addersMobile = await page.evaluate((unitSelector) => {
      const container = document.querySelector(`${unitSelector} .section-body`);
      const emphNodes = [...container.querySelectorAll(".lecture-emphasis")];
      const findEmph = (text) => emphNodes.find((el) => el.textContent.trim() === text);
      const inspect = (el) => {
        const s = getComputedStyle(el);
        return {
          display: s.display,
          bg: s.backgroundColor,
          color: s.color,
          weight: Number(s.fontWeight),
          hasLink: Boolean(el.querySelector("a.lecture-term-link")),
        };
      };
      return {
        linkCount: container.querySelectorAll("a.lecture-term-link").length,
        halfAdder: findEmph("半加算器") ? inspect(findEmph("半加算器")) : null,
        carry: findEmph("C（上の桁へ送る繰り上がり）") ? inspect(findEmph("C（上の桁へ送る繰り上がり）")) : null,
        sum: findEmph("S（いま計算している桁に書く数）") ? inspect(findEmph("S（いま計算している桁に書く数）")) : null,
      };
    }, unit("digital-adders"));

    assert.equal(addersMobile.linkCount, 0);
    for (const [label, stats] of [["halfAdder", addersMobile.halfAdder], ["carry", addersMobile.carry], ["sum", addersMobile.sum]]) {
      assert.ok(stats, label);
      assert.equal(stats.hasLink, false, label);
      assert.equal(stats.display, "inline", label);
      assert.equal(stats.bg, "rgba(0, 0, 0, 0)", label);
      assert.notEqual(stats.color, "rgb(50, 101, 150)", label);
      assert.ok(stats.weight >= 700, label);
    }

    await page.goto(base + lesson("network-addressing"));
    await page.locator(`${unit("network-addressing")} .section-body a.lecture-term-link`).first().waitFor();
    const networkMobile = await page.evaluate((unitSelector) => {
      const container = document.querySelector(`${unitSelector} .section-body`);
      const emphNodes = [...container.querySelectorAll(".lecture-emphasis")];
      const linkNodes = [...container.querySelectorAll("a.lecture-term-link")];
      const inspect = (el) => {
        const s = getComputedStyle(el);
        return {
          display: s.display,
          bg: s.backgroundColor,
          color: s.color,
          weight: Number(s.fontWeight),
          decoration: s.textDecorationLine,
          hasLink: Boolean(el.querySelector("a.lecture-term-link")),
        };
      };
      const ipLink = linkNodes.find((el) => el.textContent.trim() === "宛先IPアドレス");
      const bits32 = emphNodes.find((el) => el.textContent.trim() === "32ビット");
      const nat = emphNodes.find((el) => el.textContent.trim() === "NAT");
      return {
        ipLink: ipLink ? inspect(ipLink) : null,
        bits32: bits32 ? inspect(bits32) : null,
        nat: nat ? inspect(nat) : null,
      };
    }, unit("network-addressing"));

    assert.ok(networkMobile.ipLink);
    assert.equal(networkMobile.ipLink.display, "inline");
    assert.equal(networkMobile.ipLink.color, "rgb(50, 101, 150)");
    assert.notEqual(networkMobile.ipLink.bg, "rgba(0, 0, 0, 0)");
    assert.ok(networkMobile.ipLink.decoration.includes("underline"));

    for (const [label, stats] of [["bits32", networkMobile.bits32], ["nat", networkMobile.nat]]) {
      assert.ok(stats, label);
      assert.equal(stats.hasLink, false, label);
      assert.equal(stats.display, "inline", label);
      assert.equal(stats.bg, "rgba(0, 0, 0, 0)", label);
      assert.notEqual(stats.color, "rgb(50, 101, 150)", label);
      assert.ok(stats.weight >= 700, label);
    }
  } finally {
    await mobileContext.close();
  }
});

test("bottom branch card to term continues to the next lecture section, even after inline link access", async () => {
  const context = await createContext({
    viewport: { width: 390, height: 850 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "no-preference",
  });
  try {
    const page = await context.newPage();
    await page.goto(base + lesson("digital-image"));
    const links = page.locator(unit("digital-image") + " .section-body a.lecture-term-link");
    await links.first().waitFor();

    const targetLink = links.nth(1);
    const termHref = await targetLink.getAttribute("href");
    const termPath = new URL(termHref, base).pathname;
    await targetLink.evaluate((el) => scrollTo({ top: scrollY + el.getBoundingClientRect().top - 220, behavior: "instant" }));
    await targetLink.tap();
    await page.waitForURL(new URL(termHref, base).href);
    const termEdge = page.locator('[data-reader-article="term"] + nav');
    assert.equal(await termEdge.locator('[data-reader-default]').getAttribute("href"), new URL(lesson("digital-image"), base).href);

    await page.goBack();
    await page.waitForURL(base + lesson("digital-image"));

    const stage = page.locator(unit("digital-image") + ' + [data-reader-direction="down"]');
    await stage.evaluate((node) => scrollTo({ top: scrollY + node.getBoundingClientRect().top - 520, behavior: "instant" }));
    const primaryCard = stage.locator('[data-reader-kind="lecture"]');
    const termCard = stage.locator(`a[data-reader-kind="term"][href$="${termPath}"]`);
    await primaryCard.tap();
    assert.equal(await primaryCard.getAttribute("data-reader-selected"), "");
    await termCard.tap();
    assert.equal(await termCard.getAttribute("data-reader-selected"), "");
    assert.equal(new URL(page.url()).pathname, lesson("digital-image"));

    await termCard.tap();
    await page.waitForURL(new URL(termHref, base).href);
    const bottomTermEdge = page.locator('[data-reader-article="term"] + nav');
    assert.equal(await bottomTermEdge.locator('[data-reader-default]').getAttribute("href"), new URL(lesson("digital-computer"), base).href);
  } finally {
    await context.close();
  }
});

test("archive pages reveal videos inside answer panels and branch via infinite scroll", async () => {
  const context = await createContext({ viewport: { width: 1280, height: 850 } });
  await context.addInitScript(() => { window.adsbygoogle = []; });
  try {
    const page = await context.newPage();
    await page.goto(base + "/archive/digital-logic-circuits.html");
    assert.equal(await page.locator(".video-trigger").count(), 0);
    assert.equal(await page.locator("iframe").count(), 0);

    const firstPanel = page.locator('[data-video-article="digital-logic-circuits"] .video-answer-panel').first();
    await firstPanel.locator("summary").click();
    await firstPanel.locator(".video-answer-videos iframe").waitFor();
    assert.match(await firstPanel.locator(".video-answer-videos iframe").getAttribute("src"), /^https:\/\/www\.youtube-nocookie\.com\/embed\//);

    const edge = page.locator('[data-reader-article="video"] + [data-reader-direction="down"]').first();
    await edge.locator("[data-reader-candidate]").first().waitFor();
    assert.deepEqual(
      await edge.locator("[data-reader-candidate]").evaluateAll((nodes) => nodes.map((node) => node.dataset.readerKind)),
      ["video", "term", "lecture", "lab", "app"],
    );
    assert.equal(await edge.locator("[data-reader-default]").getAttribute("data-reader-kind"), "video");

    await scrollToElement(page, '[data-lecture-edge="next"]', 740);
    await page.locator('[data-video-article="digital-data"]').waitFor({ state: "attached" });
    await scrollToElement(page, '[data-video-article="digital-data"]');
    await page.waitForURL(base + "/archive/digital-data.html");
    assert.equal(await page.locator('.breadcrumb [aria-current="page"]').textContent(), "音と画像のデジタル化");

    const appendedPanel = page.locator('[data-video-article="digital-data"] .video-answer-panel').first();
    await appendedPanel.locator("summary").click();
    await appendedPanel.locator(".video-answer-videos iframe").waitFor();

    const lectureCard = page.locator('[data-video-article="digital-data"] + nav [data-reader-kind="lecture"]');
    await lectureCard.click();
    await lectureCard.click();
    await page.waitForURL(base + lesson("digital-image"));
    const lectureDown = page.locator(unit("digital-image") + ' + [data-reader-direction="down"]');
    assert.equal(await lectureDown.locator("[data-reader-default]").getAttribute("data-reader-kind"), "video");
    assert.equal(new URL(await lectureDown.locator("[data-reader-default]").getAttribute("href")).pathname, "/archive/digital-compression.html");
  } finally {
    await context.close();
  }
});


test("term and lecture branches start at the selected video question and retain the source continuation", async () => {
  const context = await createContext({ viewport: { width: 390, height: 850 } });
  try {
    const page = await context.newPage();
    for (const [path, target, source] of [
      ["/terms/normalization/", "network-databases.html#q-202", "term"],
      [lesson("network-dns"), "network-ip-dns.html#q-158", "lecture"],
    ]) {
      await page.goto(base + path);
      const edge = page.locator(`[data-reader-article="${source}"] + nav`).first();
      const video = edge.locator('[data-reader-kind="video"]');
      await video.waitFor();
      const continuation = await edge.locator("[data-reader-default]").getAttribute("href");
      const href = base + "/archive/" + target;
      assert.equal(await video.getAttribute("href"), href);
      await video.click();
      await video.click();
      await page.waitForURL(href);
      const article = page.locator('[data-reader-article="video"]').first();
      assert.ok(await article.locator(".video-heading h1").isVisible());
      assert.equal(await article.locator("[data-manual-ad]").count(), 1);
      assert.equal(await article.locator('.video-question-list + [data-manual-ad]:last-child').getAttribute("data-ad-initialized"), "true");
      const first = article.locator(".video-question-card:visible").first();
      assert.ok((await first.getAttribute("id")).endsWith(target.split("#")[1]));
      assert.ok((await first.boundingBox()).y < 240);
      await first.locator("summary").click();
      await first.locator(".video-frame iframe").waitFor({ state: "attached" });
      const next = page.locator('[data-reader-article="video"] + nav [data-reader-default]').first();
      assert.equal(await next.getAttribute("href"), continuation);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
  } finally {
    await context.close();
  }
});

test("legacy bookmarks follow moved questions and opened answers update the term card", async () => {
  const context = await createContext();
  try {
    const page = await context.newPage();
    await page.goto(base + "/archive/network-fundamentals.html#q-158");
    await page.waitForURL(base + "/archive/network-ip-dns.html#q-158");
    await page.locator("#q-158 summary").click();
    const edge = page.locator('[data-video-article="network-ip-dns"] + nav');
    await edge.locator('[data-reader-kind="term"][href$="/terms/dns/"]').waitFor();
    await page.locator("#q-157 summary").click();
    await edge.locator('[data-reader-kind="term"][href$="/terms/domain-name/"]').waitFor();
    assert.equal(await edge.locator('[data-reader-kind="lecture"]').getAttribute("href"), base + lesson("network-addressing"));
  } finally {
    await context.close();
  }
});
