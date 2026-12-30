import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

import { createReadingRoute } from "../assets/reading-route.js";

const root = new URL("../", import.meta.url);
const curriculum = JSON.parse(readFileSync(new URL("data/video-curriculum.json", root), "utf8"));
const sections = JSON.parse(readFileSync(new URL("LectureNote/sections.json", root), "utf8"));
const termGuidesSource = readFileSync(new URL("assets/term-guides.js", root), "utf8");
const registry = JSON.parse(termGuidesSource.slice(termGuidesSource.indexOf("Object.freeze(") + 14, termGuidesSource.lastIndexOf(");")));
const videoEmbedsSource = readFileSync(new URL("assets/video-embeds.js", root), "utf8");

async function withLocation(origin, fn) {
  const previous = globalThis.location;
  globalThis.location = new URL(`${origin}/archive/`);
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete globalThis.location;
    else globalThis.location = previous;
  }
}

test("videoLectures and videoTerms cover every video section and reference valid targets", async () => {
  const { videoLectures, videoTerms } = await import("../assets/reading-links.js");
  const expectedIds = [
    ...curriculum.fields.flatMap((field) => field.genres.map((genre) => genre.id)),
    ...curriculum.courses.map((course) => course.id),
  ];
  const validLectures = new Set(Object.values(sections).flatMap((field) => field.sections.map((section) => section.id)));
  const validTermSlugs = new Set(Object.values(registry).map((entry) => entry.url.replace(/^\/terms\/|\/$/g, "")));

  assert.deepEqual(Object.keys(videoLectures).sort(), [...expectedIds].sort());
  assert.deepEqual(Object.keys(videoTerms).sort(), [...expectedIds].sort());
  for (const id of expectedIds) {
    assert.ok(validLectures.has(videoLectures[id]), `${id}: unknown lecture ${videoLectures[id]}`);
    assert.ok(Array.isArray(videoTerms[id]) && videoTerms[id].length > 0, `${id}: expected related terms`);
    for (const slug of videoTerms[id]) {
      assert.ok(validTermSlugs.has(slug), `${id}: unknown term slug ${slug}`);
    }
  }
});

test("video reading selection orders next/previous sections, branches, and returns from branched nodes", async () => {
  const { createReadingSelection } = await import("../assets/reading-selection.js");

  await withLocation("https://mei-chan-nel.com", async () => {
    const selection = createReadingSelection({
      registry,
      fields: sections,
      videoCurriculum: curriculum,
      nextTerm: () => null,
      linkTerms: () => {},
      selectLectureTerm: (guides) => guides[0],
    });
    const route = createReadingRoute({
      defaultNext: (point) => selection.defaultNext(point, point.candidate),
      related: selection.related,
      previous: selection.previous,
      mock: selection.mock,
    });

    const first = selection.videos.get("information-society-morals");
    const last = selection.videos.get("programming-simulation");
    assert.equal(selection.previous(first).key, "programming-simulation");
    assert.equal(selection.defaultNext({ candidate: last }, last).key, "information-society-morals");

    const course = selection.videos.get("programming-shortest-course");
    assert.equal(selection.previous(course), null);
    assert.equal(selection.defaultNext({ candidate: course }, course).kind, "mock");
    assert.equal(selection.defaultNext({ candidate: course }, course).key, "original-q3");

    const logic = selection.videos.get("digital-logic-circuits");
    const logicPoint = route.node(logic);
    const plan = await route.choices(logicPoint);
    assert.equal(plan.primary.key, "digital-data");
    assert.equal(plan.primary.kind, "video");
    assert.deepEqual(plan.options.map((option) => option.kind), ["video", "lecture", "term", "lab"]);

    const branchedLecture = plan.options.find((option) => option.kind === "lecture");
    const lecturePoint = route.child(logicPoint, branchedLecture, plan.primary);
    lecturePoint.article = { element: { querySelectorAll: () => [] } };
    const lecturePlan = await route.choices(lecturePoint);
    assert.equal(lecturePlan.primary.key, "digital-data");
    assert.equal(lecturePlan.primary.kind, "video");

    const branchedTerm = plan.options.find((option) => option.kind === "term");
    const termPoint = route.child(logicPoint, branchedTerm, plan.primary);
    const termPlan = await route.choices(termPoint);
    assert.equal(termPlan.primary.key, "digital-data");
    assert.equal(termPlan.primary.kind, "video");
  });
});

test("video-embeds loads youtube-nocookie iframes on panel open and unloads on close", () => {
  class FakeHTMLDetailsElement {
    constructor(classList = [], frames = []) {
      this.classList = { contains: (name) => classList.includes(name) };
      this.open = false;
      this._container = { hidden: true };
      this._frames = frames;
    }

    matches(selector) {
      return selector === "details.video-answer-panel";
    }

    querySelector(selector) {
      return selector === ".video-answer-videos" ? this._container : null;
    }

    querySelectorAll(selector) {
      return selector === ".video-frame[data-video-id]" ? this._frames : [];
    }
  }

  function makeFrame(id, videoId, videoTitle) {
    return {
      id,
      hidden: true,
      dataset: { videoId, videoTitle },
      children: [],
      replaceChildren(...nodes) {
        this.children = nodes;
      },
    };
  }

  const singlePanel = new FakeHTMLDetailsElement(["video-answer-panel"], [
    makeFrame("reader-1-video-90-1", "pRRrQmioo-Q", "090 論理積回路"),
  ]);
  const multiPanel = new FakeHTMLDetailsElement(["video-answer-panel"], [
    makeFrame("video-231-1", "R9ySRH071NQ", "231-2"),
    makeFrame("video-231-2", "BPCQU1rGD4k", "231-1"),
  ]);
  multiPanel.open = true;

  const listeners = [];
  const document = {
    readyState: "complete",
    addEventListener(type, listener, capture) {
      listeners.push({ type, listener, capture });
    },
    createElement(tag) {
      assert.equal(tag, "iframe");
      return {};
    },
    querySelectorAll(selector) {
      assert.equal(selector, "details.video-answer-panel[open]");
      return [multiPanel];
    },
  };
  const window = {};
  const context = vm.createContext({ window, document, HTMLDetailsElement: FakeHTMLDetailsElement });
  vm.runInContext(videoEmbedsSource, context);

  // Calling the script twice stays idempotent.
  vm.runInContext(videoEmbedsSource, context);
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0].type, "toggle");
  assert.equal(listeners[0].capture, true);

  // Pre-opened panel initializes immediately.
  assert.equal(multiPanel._container.hidden, false);
  assert.equal(multiPanel._frames[0].hidden, false);
  assert.equal(multiPanel._frames[0].children[0].src, "https://www.youtube-nocookie.com/embed/R9ySRH071NQ");
  assert.equal(multiPanel._frames[1].children[0].src, "https://www.youtube-nocookie.com/embed/BPCQU1rGD4k");

  // Namespaced panel opens on toggle event and unloads on close.
  singlePanel.open = true;
  listeners[0].listener({ target: singlePanel });
  assert.equal(singlePanel._container.hidden, false);
  assert.equal(singlePanel._frames[0].hidden, false);
  assert.equal(singlePanel._frames[0].dataset.loaded, "true");
  assert.equal(singlePanel._frames[0].children[0].src, "https://www.youtube-nocookie.com/embed/pRRrQmioo-Q");
  assert.equal(singlePanel._frames[0].children[0].loading, "lazy");
  assert.equal(singlePanel._frames[0].children[0].allowFullscreen, true);

  singlePanel.open = false;
  listeners[0].listener({ target: singlePanel });
  assert.equal(singlePanel._container.hidden, true);
  assert.equal(singlePanel._frames[0].hidden, true);
  assert.equal(singlePanel._frames[0].dataset.loaded, undefined);
  assert.equal(singlePanel._frames[0].children.length, 0);
});

test("video entry points cover the curriculum and only link to published guides and labs", async () => {
  const { lectureVideos, termVideos, videoLabs } = await import("../assets/reading-links.js");
  const { createReadingSelection } = await import("../assets/reading-selection.js");
  const { contents } = await import("../lab/catalog.mjs");
  const { statisticsLabTitles } = await import("../assets/reading-links.js");
  const labs = new Set([...contents.map(lab => lab.id), ...Object.keys(statisticsLabTitles)]);
  const pages = curriculum.fields.flatMap(field => field.genres);
  assert.equal(pages.length, 49);
  const locations = new Map(pages.flatMap(page => page.numbers.map(n => [n, page.id])));
  assert.equal(locations.size, 330);
  const videos = JSON.parse(readFileSync(new URL("data/video-questions.json", root))).sections.flatMap(s => s.questions);
  const counts = pages.map(page => page.numbers.reduce((n, id) => n + videos.find(q => q.number === id).videos.length, 0));
  assert.equal(counts.reduce((a, b) => a + b), 333);
  assert.equal(Math.min(...counts), 4);
  assert.equal(Math.max(...counts), 10);
  for (const [key, lab] of Object.entries(videoLabs)) {
    assert.ok(pages.some(page => page.id === key), key);
    assert.ok(labs.has(lab), lab);
  }
  await withLocation("https://mei-chan-nel.com", async () => {
    const selection = createReadingSelection({ registry, fields: sections, videoCurriculum: curriculum, linkTerms() {} });
    const destination = candidate => selection.related({
      candidate, article: { element: { querySelectorAll: () => [] } },
    }).alternatives.find(item => item?.kind === "video");
    assert.equal(Object.keys(lectureVideos).length, 47);
    for (const [key, number] of Object.entries(lectureVideos)) {
      const target = destination(selection.lectures.get(key));
      if (typeof number === "string") assert.equal(target.key, "programming-shortest-course");
      else assert.equal(target.url, location.origin + "/archive/" + locations.get(number) + ".html#q-" + number);
    }
    const published = new Map([...selection.terms.values()].map(term => [new URL(term.url).pathname.split("/")[2], term]));
    for (const [slug, number] of Object.entries(termVideos)) {
      assert.ok(published.has(slug), slug);
      const target = destination(published.get(slug));
      assert.equal(target.url, location.origin + "/archive/" + locations.get(number) + ".html#q-" + number);
      assert.equal(target.question, number);
    }
    for (const slug of ["scale", "digital-divide", "ransomware", "data-science", "backup"]) {
      assert.equal(destination(published.get(slug)), undefined);
    }
    assert.equal(destination(published.get("normalization")).question, 202);
    assert.equal(destination(selection.lectures.get("network-dns")).question, 158);
  });
});

test("the app preserves a nested branch's actual default and returns its other candidates", async () => {
  const video = { kind: "video", url: "/next-video" };
  const lecture = { kind: "lecture", url: "/lesson" };
  const app = { kind: "app", url: "/app" };
  const lab = { kind: "lab", url: "/lab" };
  const route = createReadingRoute({
    defaultNext: point => point.candidate.kind === "video" ? video : { kind: "lecture", url: "/next-lesson" },
    related: () => ({ alternatives: [lecture, lab] }),
    practice: () => app,
  });
  const first = route.node({ kind: "video", url: "/video" });
  const branch = route.child(first, lecture, (await route.choices(first)).primary);
  const original = await route.choices(branch);
  const practice = route.child(branch, app, original.primary);
  const result = await route.choices(practice);
  assert.equal(result.primary, video);
  assert.deepEqual(result.options, original.options.filter(option => option !== app));
  const afterLab = await route.choices(route.child(practice, lab, result.primary));
  assert.deepEqual(afterLab.options, [video]);
});

test("question sampling varies the first question, covers subtopics and never changes the pool", async () => {
  const { sampleReaderQuestions } = await import("../assets/reading-selection.js");
  const pools = [["a", "b", "c", "d", "e"], ["f"]];
  assert.deepEqual(sampleReaderQuestions(pools, () => 0), ["a", "f", "b", "c", "d"]);
  assert.deepEqual(sampleReaderQuestions(pools, () => .99), ["f", "e", "d", "c", "b"]);
  assert.deepEqual(sampleReaderQuestions([["a"]]), ["a"]);
});

test("reader retries use other questions in the same topic before repeating available questions", async () => {
  const { sampleReaderRetry } = await import("../assets/reading-selection.js");
  const groups = [["a", "b", "c", "d", "e", "f"], ["g", "h", "i", "j", "removed"]];
  const last = ["a", "b", "c", "g", "h"];
  const available = new Set("abcdefghij");
  assert.deepEqual(sampleReaderRetry(groups, last, available, () => 0), ["d", "i", "e", "j", "f"]);
  assert.deepEqual(sampleReaderRetry(groups, last, new Set("abcdg"), () => 0), ["d", "a", "g", "b", "c"]);
  assert.deepEqual(sampleReaderRetry(groups, last, new Set("ab"), () => 0), ["b", "a"]);
  assert.deepEqual(sampleReaderRetry(groups, last, new Set("a")), ["a"]);
  assert.deepEqual(sampleReaderRetry(groups, last, new Set()), []);
});

function createFakeDom() {
  function matches(node, selector) {
    if (selector === "a[data-reader-candidate]") {
      return node.tagName === "A" && node.hasAttribute("data-reader-candidate");
    }
    if (selector === "[data-reader-selected]") {
      return node.hasAttribute("data-reader-selected");
    }
    if (selector.startsWith(".")) {
      return node.className.split(/\s+/).includes(selector.slice(1));
    }
    if (/^[a-z]+$/i.test(selector)) {
      return node.tagName === selector.toUpperCase();
    }
    return false;
  }

  class FakeElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = "";
      this.textContent = "";
      this.hidden = false;
      this.href = "";
      this.type = "";
      this.children = [];
      this._attrs = new Map();
      this._listeners = new Map();
      this.style = {
        _props: new Map(),
        setProperty: (k, v) => this.style._props.set(k, String(v)),
        removeProperty: (k) => this.style._props.delete(k),
      };
      this.dataset = new Proxy({}, {
        get: (_, key) => {
          const attr = "data-" + String(key).replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
          return this._attrs.get(attr);
        },
        set: (_, key, value) => {
          const attr = "data-" + String(key).replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
          this._attrs.set(attr, String(value));
          return true;
        },
      });
    }

    get childElementCount() {
      return this.children.length;
    }

    setAttribute(name, value) {
      this._attrs.set(name, String(value));
    }

    getAttribute(name) {
      return this._attrs.get(name) ?? null;
    }

    hasAttribute(name) {
      return this._attrs.has(name);
    }

    removeAttribute(name) {
      this._attrs.delete(name);
    }

    toggleAttribute(name, force) {
      const next = force === undefined ? !this._attrs.has(name) : Boolean(force);
      if (next) this._attrs.set(name, "");
      else this._attrs.delete(name);
      return next;
    }

    append(...nodes) {
      for (const node of nodes) {
        if (typeof node !== "string") this.children.push(node);
      }
    }

    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    }

    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }

    querySelectorAll(selector) {
      const result = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (matches(child, selector)) result.push(child);
          walk(child);
        }
      };
      walk(this);
      return result;
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
  }

  return {
    createElement: (tag) => new FakeElement(tag),
  };
}

async function withDocument(doc, fn) {
  const previous = globalThis.document;
  globalThis.document = doc;
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

test("createSheetEdge places primary first, renders clean cards without extra copy, and updates selection", async () => {
  const { createSheetEdge } = await import("../assets/reader-sheets.js");
  await withDocument(createFakeDom(), async () => {
    const load = () => ({ source: new Promise(() => {}) });
    const edge = createSheetEdge("down", load);
    assert.equal(edge.nav.hidden, true);

    const primary = { kind: "lecture", key: "l2", label: "負数・小数・文字", url: "https://mei-chan-nel.com/LectureNote/digital-signed-float-text.html" };
    const term = { kind: "term", key: "16進数", label: "16進数", url: "https://mei-chan-nel.com/terms/hexadecimal/" };
    const video = { kind: "video", key: "v1", question: 73, label: "整数の基数変換", url: "https://mei-chan-nel.com/archive/digital-data.html#q-73" };
    const lab = { kind: "lab", key: "radix", label: "進数の変換", url: "https://mei-chan-nel.com/lab/radix-conversion/" };
    const app = { kind: "app", key: "q1", count: 5, label: "基数変換", url: "https://mei-chan-nel.com/info1-quiz-app/app/?challenge=q1" };

    const chosen = [];
    edge.render([term, video, primary, lab, app], primary, (opt) => chosen.push(opt));

    assert.equal(edge.nav.hidden, false);
    assert.equal(edge.nav.dataset.readerCount, "5");
    assert.equal(edge.nav.querySelector(".atlas-reader-header"), null);
    assert.equal(edge.nav.querySelector(".atlas-reader-branch-divider"), null);
    assert.equal(edge.nav.hasAttribute("data-reader-switched"), false);

    // Primary card appears first, followed by remaining options in ORDER, with only card anchors inside sheets.
    assert.equal(edge.sheets.children.length, 5);
    assert.equal(edge.sheets.children[0].dataset.readerKind, "lecture");
    assert.equal(edge.sheets.children[0].hasAttribute("data-reader-default"), true);
    assert.deepEqual(
      edge.sheets.querySelectorAll("a[data-reader-candidate]").map((a) => a.dataset.readerKind),
      ["lecture", "term", "video", "lab", "app"],
    );
    assert.equal(edge.nav.querySelector(".atlas-reader-role"), null);
    assert.equal(edge.nav.querySelector(".atlas-reader-selected-pill"), null);
    assert.equal(edge.nav.querySelector(".atlas-reader-card-action"), null);

    // Category icon, kind name, and detail badges render on the card choices.
    for (const card of edge.sheets.children) {
      assert.ok(card.querySelector(".atlas-reader-kind-icon"));
      assert.ok(card.querySelector(".atlas-reader-kind-name")?.textContent);
    }
    const cards = edge.sheets.querySelectorAll("a[data-reader-candidate]");
    assert.equal(cards[2].querySelector(".atlas-reader-choice-detail").textContent, "Q73");
    assert.equal(cards[4].querySelector(".atlas-reader-choice-detail").textContent, "5問");
    assert.equal(cards[4].querySelector(".atlas-reader-sheet-title").textContent, "基数変換の確認テスト");
    assert.equal(cards[4].getAttribute("aria-label"), "学習アプリ · 5問、基数変換の確認テスト");
    assert.equal(cards[0].querySelector(".atlas-reader-sheet-title").textContent, "負数・小数・文字");

    // Selecting a branch card updates [data-reader-selected] and aria-description consistently.
    edge.select(app);
    assert.equal(edge.nav.hasAttribute("data-reader-switched"), false);
    assert.equal(cards[0].hasAttribute("data-reader-selected"), false);
    assert.equal(cards[0].getAttribute("aria-description"), "クリックで選択");
    assert.equal(cards[4].hasAttribute("data-reader-selected"), true);
    assert.ok(cards[4].getAttribute("aria-description")?.length > 0);
    assert.notEqual(cards[4].getAttribute("aria-description"), "クリックで選択");

    // Re-selecting primary restores [data-reader-selected] and aria-description on the default card.
    edge.select(primary);
    assert.equal(cards[4].hasAttribute("data-reader-selected"), false);
    assert.equal(cards[4].getAttribute("aria-description"), "クリックで選択");
    assert.equal(cards[0].hasAttribute("data-reader-selected"), true);
    assert.ok(cards[0].getAttribute("aria-description")?.length > 0);
    assert.notEqual(cards[0].getAttribute("aria-description"), "クリックで選択");

    // Empty options hide nav cleanly.
    edge.render([], null, () => {});
    assert.equal(edge.nav.hidden, true);

    // App preview excerpt describes the randomized test.
    const appEdge = createSheetEdge("down", () => ({ source: Promise.resolve({}) }));
    appEdge.render([app], null, () => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    const appCard = appEdge.sheets.querySelector("a[data-reader-candidate]");
    assert.equal(appCard.querySelector(".atlas-reader-preview").children[1].textContent, "基数変換の問題をランダムに5問出題します");
  });
});

test("programming mock cards replace lab at 5 cards and default only on shortest course", async () => {
  const { createReadingSelection } = await import("../assets/reading-selection.js");
  const { createSheetEdge } = await import("../assets/reader-sheets.js");
  const readerQuestions = JSON.parse(readFileSync(new URL("data/reader-questions.json", root), "utf8"));

  await withLocation("https://mei-chan-nel.com", async () => {
    const selection = createReadingSelection({
      registry,
      fields: sections,
      videoCurriculum: curriculum,
      readerQuestions,
      nextTerm: () => null,
      linkTerms: () => {},
      selectLectureTerm: (guides) => guides[0],
    });
    const route = createReadingRoute({
      defaultNext: (point) => selection.defaultNext(point, point.candidate),
      related: selection.related,
      previous: selection.previous,
      practice: selection.practice,
      mock: selection.mock,
    });

    // Shortest course: mock is primary, first regular video stays as an option.
    const course = selection.videos.get("programming-shortest-course");
    const coursePlan = await route.choices(route.node(course));
    assert.equal(coursePlan.primary.kind, "mock");
    assert.equal(coursePlan.primary.label, "オリジナル模試 第3問（プログラミング）");
    assert.equal(coursePlan.options.some((o) => o.kind === "video" && o.key === "programming-variables-arrays"), true);
    assert.equal(coursePlan.options.length, 4);

    // 5-card programming video (including simulation): lab is replaced by mock, max remains 5.
    const sim = selection.videos.get("programming-simulation");
    const simPlan = await route.choices(route.node(sim));
    assert.equal(simPlan.primary.kind, "video");
    assert.equal(simPlan.options.length, 5);
    assert.equal(simPlan.options.some((o) => o.kind === "mock"), true);
    assert.equal(simPlan.options.some((o) => o.kind === "lab"), false);

    // 4-card programming video keeps lab and adds mock as 5th card.
    const radix = selection.videos.get("programming-radix");
    const radixPlan = await route.choices(route.node(radix));
    assert.equal(radixPlan.options.length, 5);
    assert.equal(radixPlan.options.some((o) => o.kind === "mock"), true);
    assert.equal(radixPlan.options.some((o) => o.kind === "lab"), true);

    // Statistics lectures get original Q4 as an option; 5-card lectures replace lab.
    const makeLecturePoint = (key) => {
      const lecture = selection.lectures.get(key);
      const pt = route.node(lecture);
      pt.article = { element: { querySelectorAll: () => [{ getAttribute: () => "/terms/algorithm/" }] } };
      return pt;
    };
    const statModelPlan = await route.choices(makeLecturePoint("statistics-modeling"));
    assert.equal(statModelPlan.primary.kind, "lecture");
    assert.equal(statModelPlan.options.length, 5);
    const statMock = statModelPlan.options.find((o) => o.kind === "mock");
    assert.equal(statMock?.key, "original-q4");
    assert.equal(statMock?.label, "オリジナル模試 第4問（データの分析）");
    assert.equal(statModelPlan.options.some((o) => o.kind === "lab"), false);

    const statNormalPt = route.node(selection.lectures.get("statistics-normal"));
    statNormalPt.article = { element: { querySelectorAll: () => [] } };
    const statNormalPlan = await route.choices(statNormalPt);
    assert.equal(statNormalPlan.options.some((o) => o.kind === "mock" && o.key === "original-q4"), true);
    assert.equal(statNormalPlan.options.length < 5, true);

    const statSummaryPt = route.node(selection.lectures.get("statistics-summary"));
    statSummaryPt.article = { element: { querySelectorAll: () => [] } };
    const statSummaryPlan = await route.choices(statSummaryPt);
    assert.equal(statSummaryPlan.options.some((o) => o.kind === "mock" && o.key === "original-q4"), true);
    assert.equal(statSummaryPlan.options.some((o) => o.kind === "lab"), true);

    // Non-programming video never gets the programming mock card.
    const logic = selection.videos.get("digital-logic-circuits");
    const logicPlan = await route.choices(route.node(logic));
    assert.equal(logicPlan.options.some((o) => o.kind === "mock"), false);

    // Return-to-origin rule still applies when branching into shortest course.
    const commonTest = selection.lectures.get("programming-common-test");
    const originNode = route.node(commonTest);
    const branchedCourse = route.child(originNode, course, selection.defaultNext({ candidate: commonTest }, commonTest));
    const branchedPlan = await route.choices(branchedCourse);
    assert.equal(branchedPlan.primary.kind, "lecture");
    assert.equal(branchedPlan.primary.key, "programming-algorithm");
    assert.equal(branchedPlan.options.some((o) => o.kind === "mock"), true);
  });

  await withDocument(createFakeDom(), async () => {
    const edge = createSheetEdge("down", () => ({ source: Promise.resolve(null) }));
    const mockOpt = {
      kind: "mock",
      key: "original-q3",
      label: "オリジナル模試 第3問（プログラミング）",
      excerpt: "オリジナル模試の第3問を1回分、小問ごとに順番に解きます",
      url: "https://mei-chan-nel.com/mock-exams/?mode=quick&type=original&section=q3&order=section-random&autostart=1",
    };
    const warmed = [];
    edge.render([mockOpt], mockOpt, () => {}, {
      resolveHref: (opt) => opt.url + "&return=%2Farchive%2Fprogramming-shortest-course.html",
      onWarm: (opt) => warmed.push(opt.key),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const link = edge.sheets.querySelector("a[data-reader-candidate]");
    assert.ok(link);
    assert.equal(link.dataset.readerKind, "mock");
    assert.equal(link.dataset.readerUrl, mockOpt.url);
    assert.equal(link.href, mockOpt.url + "&return=%2Farchive%2Fprogramming-shortest-course.html");
    assert.equal(link.querySelector(".atlas-reader-kind-name").textContent, "実戦演習");
    assert.equal(link.querySelector(".atlas-reader-sheet-title").textContent, "オリジナル模試 第3問（プログラミング）");
    assert.equal(link.querySelector(".atlas-reader-preview").children[1].textContent, "オリジナル模試の第3問を1回分、小問ごとに順番に解きます");
    assert.equal(link.getAttribute("aria-description"), "選択中・クリックで開始");
    link._listeners.get("pointerenter")?.[0]?.();
    assert.deepEqual(warmed, ["original-q3"]);
  });
});


