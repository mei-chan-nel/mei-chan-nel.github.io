import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createReadingRoute } from "../assets/reading-route.js";
import { createReadingSelection } from "../assets/reading-selection.js";
import { createSheetEdge } from "../assets/reader-sheets.js";

const root = new URL("../", import.meta.url);
const curriculum = JSON.parse(readFileSync(new URL("data/video-curriculum.json", root), "utf8"));
const sections = JSON.parse(readFileSync(new URL("LectureNote/sections.json", root), "utf8"));
const termGuidesSource = readFileSync(new URL("assets/term-guides.js", root), "utf8");
const registry = JSON.parse(
  termGuidesSource.slice(termGuidesSource.indexOf("Object.freeze(") + 14, termGuidesSource.lastIndexOf(");")),
);

async function withLocation(origin, fn) {
  const previous = globalThis.location;
  globalThis.location = new URL(`${origin}/info1-quiz-app/app/`);
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete globalThis.location;
    else globalThis.location = previous;
  }
}

test("app summary route returns [appSummary, term, lecture, video, lab] for Term without duplicate practice app", async () => {
  await withLocation("https://mei-chan-nel.com", async () => {
    let practiceCalled = 0;
    const selection = createReadingSelection({
      registry,
      fields: sections,
      videoCurriculum: curriculum,
      nextTerm: (point, byTag) => byTag("10進数"),
      linkTerms: () => {},
      selectLectureTerm: (guides) => guides[0],
    });
    const route = createReadingRoute({
      defaultNext: (point) => selection.defaultNext(point, point.candidate),
      related: selection.related,
      previous: selection.previous,
      practice: () => {
        practiceCalled += 1;
        return { kind: "app", key: "dup", label: "確認", count: 5, url: "https://mei-chan-nel.com/info1-quiz-app/app/?challenge=1" };
      },
    });

    const summary = {
      kind: "app",
      isAppSummary: true,
      key: "app-summary",
      label: "今回の結果・解説に戻る",
      subtitle: "5問中 3問正解",
      excerpt: "今回の結果と解説へ戻ります",
      url: "https://mei-chan-nel.com/info1-quiz-app/app/",
    };
    const rootPoint = route.node(summary);
    const term = selection.terms.get("2進数");
    assert.ok(term);

    rootPoint.initialNext = term;
    const rootPlan = await route.choices(rootPoint);
    assert.equal(rootPlan.primary, term);
    assert.deepEqual(rootPlan.options, [term]);

    const termPoint = route.child(rootPoint, term, rootPlan.primary, { returnToOrigin: true });
    const termPlan = await route.choices(termPoint);
    assert.equal(termPlan.primary, summary);
    assert.equal(termPlan.options[0], summary);
    assert.equal(termPlan.options.filter((item) => item.kind === "app").length, 1);
    assert.equal(practiceCalled, 0);
    assert.deepEqual(termPlan.options.map((item) => item.kind), ["app", "term", "lecture", "video", "lab"]);
  });
});

test("app summary route returns only [appSummary] from Lab", async () => {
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
      practice: () => ({ kind: "app", key: "dup", label: "確認", count: 5, url: "https://mei-chan-nel.com/info1-quiz-app/app/?challenge=1" }),
    });

    const summary = {
      kind: "app",
      isAppSummary: true,
      key: "app-summary",
      label: "今回の結果・解説に戻る",
      url: "https://mei-chan-nel.com/info1-quiz-app/app/",
    };
    const rootPoint = route.node(summary);
    const lab = selection.lab("radix-conversion");
    assert.ok(lab);
    assert.equal(lab.url, "https://mei-chan-nel.com/lab/radix-conversion/");

    const labPoint = route.child(rootPoint, lab, lab, { returnToOrigin: true });
    const labPlan = await route.choices(labPoint);
    assert.equal(labPlan.primary, summary);
    assert.deepEqual(labPlan.options, [summary]);
  });
});

test("reader-sheets renders isAppSummary card heading, detail, and excerpt cleanly", async () => {
  class FakeElement {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = "";
      this.textContent = "";
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.hidden = false;
      this.href = "";
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }
    toggleAttribute(name, force) {
      const has = force ?? !this.attributes.has(name);
      if (has) this.attributes.set(name, "");
      else this.attributes.delete(name);
      return has;
    }
    hasAttribute(name) {
      return this.attributes.has(name);
    }
    append(...nodes) {
      this.children.push(...nodes);
    }
    replaceChildren(...nodes) {
      this.children = [...nodes];
    }
    addEventListener() {}
    get childElementCount() {
      return this.children.length;
    }
  }
  const previousDocument = globalThis.document;
  globalThis.document = { createElement: (tag) => new FakeElement(tag) };
  try {
    const edge = createSheetEdge("down", () => ({ source: Promise.resolve(null) }));
    const summary = {
      kind: "app",
      isAppSummary: true,
      key: "app-summary",
      label: "今回の結果・解説に戻る",
      subtitle: "5問中 4問正解",
      excerpt: "元の結果画面に戻り、次のおすすめを表示します",
      url: "https://mei-chan-nel.com/info1-quiz-app/app/",
    };
    edge.render([summary], summary, () => {});
    await new Promise((resolve) => setTimeout(resolve, 0));

    const link = edge.sheets.children[0];
    assert.equal(link.attributes.get("aria-label"), "学習アプリ、今回の結果・解説に戻る");
    const surface = link.children[0];
    const copy = surface.children[0];
    const type = copy.children[0];
    const title = copy.children[1];
    const preview = copy.children[2];
    assert.equal(type.children.length, 2, "no question-count detail badge for app summary return card");
    assert.equal(title.textContent, "今回の結果・解説に戻る");
    assert.equal(preview.children[0].textContent, "5問中 4問正解");
    assert.equal(preview.children[1].textContent, "元の結果画面に戻り、次のおすすめを表示します");
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});
