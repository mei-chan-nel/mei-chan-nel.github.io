import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { createTermReadingProgress } from "../assets/term-reading-progress.js";

const window = {};
runInNewContext(readFileSync(new URL("../assets/term-state.js", import.meta.url), "utf8"), { window });
const model = window.StudyAtlasTerms;
const viewportHeight = 200;

function tracker(terms = {}) {
  let saved = JSON.stringify({ v: 1, terms });
  const storage = {
    getItem(key) {
      assert.equal(key, "studyAtlasTerms:v1");
      return saved;
    },
    setItem(key, value) {
      assert.equal(key, "studyAtlasTerms:v1");
      saved = value;
    },
  };
  return createTermReadingProgress({ model, storage, startTime: 0, onChange() {} });
}

function term(key) {
  let bodyTop = 0;
  const article = { key, element: {}, body: { getBoundingClientRect: () => ({ top: bodyTop, height: 1000 }) } };
  return {
    article,
    at(top, contentTop = top) {
      bodyTop = contentTop;
      return { article, top };
    },
  };
}

test("a visible article below the viewport top earns no time until its top reaches the edge", () => {
  const progress = tracker();
  const next = term("次の用語");
  progress.sample([next.at(100)], 0, viewportHeight);
  progress.sample([next.at(100)], 20000, viewportHeight, true);
  assert.equal(progress.get(next.article.key).time, 0);
  assert.equal(progress.get(next.article.key).read, false);

  progress.sample([next.at(0)], 20000, viewportHeight);
  progress.sample([next.at(0)], 29999, viewportHeight, true);
  assert.equal(progress.get(next.article.key).time, 9999);
  assert.equal(progress.get(next.article.key).read, false);

  progress.sample([next.at(0)], 30000, viewportHeight);
  assert.equal(progress.get(next.article.key).time, 10000);
  assert.equal(progress.get(next.article.key).read, true);
});

test("coverage combines only the displayed body ranges and marks read at 70 percent", () => {
  const progress = tracker();
  const guide = term("本文");
  for (const [time, bodyTop] of [0, -100, -800, -280].entries()) {
    progress.sample([guide.at(0, bodyTop)], time * 10, viewportHeight, true);
  }
  assert.equal(progress.get(guide.article.key).read, false);
  assert.ok(Math.abs(progress.get(guide.article.key).reach - 0.68) < 1e-9);

  progress.sample([guide.at(0, -300)], 40, viewportHeight);
  assert.equal(progress.get(guide.article.key).read, true);
  assert.ok(progress.get(guide.article.key).time < 10000);
  assert.ok(progress.get(guide.article.key).reach >= 0.7);
});

test("time is cumulative across active visits and pauses on a different or hidden article", () => {
  const progress = tracker({ First: { time: 6000, read: false, favorite: true } });
  const first = term("First");
  const next = term("Next");
  assert.equal(progress.get("First").favorite, true);
  progress.sample([first.at(0)], 0, viewportHeight);
  progress.sample([first.at(-20), next.at(100)], 2000, viewportHeight, true);
  assert.equal(progress.get("First").time, 8000);
  assert.equal(progress.get("Next").time, 0);

  progress.sample([next.at(0)], 2000, viewportHeight);
  progress.sample([], 5000, viewportHeight, true);
  progress.sample([], 30000, viewportHeight, true);
  assert.equal(progress.get("Next").time, 3000);
  assert.equal(progress.get("Next").read, false);

  progress.sample([first.at(0)], 30000, viewportHeight);
  progress.sample([first.at(0)], 32000, viewportHeight);
  assert.equal(progress.get("First").read, true);
  assert.equal(progress.get("First").favorite, true);
});

test("the published store honors a manual unread override until the term is visited again", () => {
  const progress = tracker({ LAN: { read: true, favorite: true, time: 10000, coverage: [[0, 0.7]] } });
  const lan = term("LAN");
  progress.toggleRead("LAN", lan.article.element);
  progress.sample([lan.at(0)], 0, viewportHeight);
  progress.sample([lan.at(0)], 12000, viewportHeight, true);
  assert.equal(progress.get("LAN").read, false);
  assert.equal(progress.get("LAN").time, 0);
  assert.equal(progress.get("LAN").reach, 0);

  const newVisit = term("LAN");
  progress.sample([newVisit.at(0)], 13000, viewportHeight);
  progress.sample([newVisit.at(0)], 23000, viewportHeight);
  assert.equal(progress.get("LAN").read, true);
  assert.equal(progress.get("LAN").favorite, true);
});
