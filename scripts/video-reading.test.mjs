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
    });

    const first = selection.videos.get("information-society-morals");
    const last = selection.videos.get("programming-simulation");
    assert.equal(selection.previous(first).key, "programming-simulation");
    assert.equal(selection.defaultNext({ candidate: last }, last).key, "information-society-morals");

    const course = selection.videos.get("programming-shortest-course");
    assert.equal(selection.previous(course), null);
    assert.equal(selection.defaultNext({ candidate: course }, course).key, "programming-variables-arrays");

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
