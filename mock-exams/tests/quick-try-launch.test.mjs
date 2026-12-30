import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  MOCK_RETURN_SCROLL_KEY,
  MOCK_WARM_HINT_KEY,
  consumeWarmHintSelection,
  exitLabelForReturnUrl,
  isArticleReturnPath,
  markReturnToEnd,
  parseQuickTryLaunchParams,
  quickTryWarmKey,
  sanitizeReturnPath,
} from "../engine/quick-try-launch.mjs";
import { consumeReturnToEnd } from "../../assets/content-reader.js";
import { quickTryHistorySignature } from "../engine/quick-try.mjs";

const ORIGIN = "https://mei-chan-nel.com";
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("sanitizeReturnPath accepts only safe same-origin learning paths", () => {
  assert.equal(
    sanitizeReturnPath("/archive/programming-shortest-course.html#q-231", ORIGIN),
    "/archive/programming-shortest-course.html#q-231",
  );
  assert.equal(
    sanitizeReturnPath("/LectureNote/programming-for.html", ORIGIN),
    "/LectureNote/programming-for.html",
  );
  assert.equal(sanitizeReturnPath("/terms/algorithm/", ORIGIN), "/terms/algorithm/");

  assert.equal(sanitizeReturnPath("https://evil.example/archive/foo.html", ORIGIN), null);
  assert.equal(sanitizeReturnPath("//evil.example/archive/foo.html", ORIGIN), null);
  assert.equal(sanitizeReturnPath("javascript:alert(1)", ORIGIN), null);
  assert.equal(sanitizeReturnPath("/mock-exams/", ORIGIN), null);
  assert.equal(sanitizeReturnPath("/about.html", ORIGIN), null);
  assert.equal(sanitizeReturnPath("", ORIGIN), null);
});

test("parseQuickTryLaunchParams parses valid autostart params and disables persistence", () => {
  const parsed = parseQuickTryLaunchParams(
    "?mode=quick&type=original&section=q3&order=section-random&autostart=1&return=%2Farchive%2Fprogramming-shortest-course.html",
    ORIGIN,
  );
  assert.deepEqual(parsed, {
    settings: {
      schemaVersion: 1,
      sectionIds: ["q3"],
      order: "section-random",
      examType: "original",
      answerStatus: "all",
    },
    persist: false,
    returnUrl: "/archive/programming-shortest-course.html",
  });

  assert.equal(parseQuickTryLaunchParams("?mode=quick&type=original", ORIGIN), null);
  assert.equal(parseQuickTryLaunchParams("?mode=section&section=q3&autostart=1", ORIGIN), null);

  const sanitized = parseQuickTryLaunchParams(
    "?mode=quick&type=invalid&section=q3&autostart=1&return=https://evil.example/",
    ORIGIN,
  );
  assert.equal(sanitized.settings.examType, "all");
  assert.equal(sanitized.returnUrl, null);
});

test("consumeWarmHintSelection returns valid matching item and clears storage", () => {
  const items = [
    { id: "001-q3-01", examId: "001", examKind: "original", sectionId: "q3", order: 1 },
    { id: "001-q3-02", examId: "001", examKind: "original", sectionId: "q3", order: 2 },
    { id: "002-q3-01", examId: "002", examKind: "original", sectionId: "q3", order: 1 },
  ];
  const settings = {
    schemaVersion: 1,
    sectionIds: ["q3"],
    order: "section-random",
    examType: "original",
    answerStatus: "all",
  };
  const historyItems = { "001-q3-01": { attempts: 1, correct: 1, lastCorrect: true } };
  const storage = memoryStorage({
    [MOCK_WARM_HINT_KEY]: JSON.stringify({
      key: quickTryWarmKey(settings),
      itemId: "002-q3-01",
      examId: "002",
      sectionId: "q3",
      groupKey: "002:q3",
      historySig: quickTryHistorySignature(historyItems),
      ts: 1000,
    }),
  });

  const sel = consumeWarmHintSelection({ items, settings, historyItems, storage, now: 2000 });
  assert.equal(sel?.item?.id, "002-q3-01");
  assert.equal(sel?.groupKey, "002:q3");
  assert.equal(sel?.roundMinAttempts, 0);
  assert.equal(storage.getItem(MOCK_WARM_HINT_KEY), null);

  // Reject stale history signature or already-attempted item when unanswered remain.
  storage.setItem(
    MOCK_WARM_HINT_KEY,
    JSON.stringify({
      key: quickTryWarmKey(settings),
      itemId: "001-q3-01",
      historySig: quickTryHistorySignature(historyItems),
      ts: 1000,
    }),
  );
  assert.equal(
    consumeWarmHintSelection({ items, settings, historyItems, storage, now: 2000 }),
    null,
  );
});

test("consumeWarmHintSelection supports per-key hint map and preserves other keys", () => {
  const items = [
    { id: "001-q3-01", examId: "001", examKind: "original", sectionId: "q3", order: 1 },
    { id: "001-q4-01", examId: "001", examKind: "original", sectionId: "q4", order: 1 },
  ];
  const q3Settings = {
    schemaVersion: 1,
    sectionIds: ["q3"],
    order: "section-random",
    examType: "original",
    answerStatus: "all",
  };
  const q4Settings = {
    schemaVersion: 1,
    sectionIds: ["q4"],
    order: "section-random",
    examType: "original",
    answerStatus: "all",
  };
  const historySig = quickTryHistorySignature({});
  const q3Key = quickTryWarmKey(q3Settings);
  const q4Key = quickTryWarmKey(q4Settings);
  const storage = memoryStorage({
    [MOCK_WARM_HINT_KEY]: JSON.stringify({
      hints: {
        [q3Key]: { key: q3Key, itemId: "001-q3-01", examId: "001", sectionId: "q3", groupKey: "001:q3", historySig, ts: 1000 },
        [q4Key]: { key: q4Key, itemId: "001-q4-01", examId: "001", sectionId: "q4", groupKey: "001:q4", historySig, ts: 1000 },
      },
    }),
  });

  const q3Sel = consumeWarmHintSelection({ items, settings: q3Settings, historyItems: {}, storage, now: 2000 });
  assert.equal(q3Sel?.item?.id, "001-q3-01");
  const remaining = JSON.parse(storage.getItem(MOCK_WARM_HINT_KEY));
  assert.equal(Boolean(remaining?.hints?.[q3Key]), false);
  assert.equal(remaining?.hints?.[q4Key]?.itemId, "001-q4-01");

  const q4Sel = consumeWarmHintSelection({ items, settings: q4Settings, historyItems: {}, storage, now: 2000 });
  assert.equal(q4Sel?.item?.id, "001-q4-01");
  assert.equal(storage.getItem(MOCK_WARM_HINT_KEY), null);
});

test("markReturnToEnd and consumeReturnToEnd round-trip safely and consume once", () => {
  const storage = memoryStorage();
  assert.equal(markReturnToEnd("https://evil.example/archive/foo.html", { origin: ORIGIN, storage, now: 1000 }), false);
  assert.equal(storage.getItem(MOCK_RETURN_SCROLL_KEY), null);

  assert.equal(
    markReturnToEnd("/archive/programming-shortest-course.html#q-231", { origin: ORIGIN, storage, now: 1000 }),
    true,
  );
  // Wrong pathname clears the flag and returns false.
  assert.equal(consumeReturnToEnd("/archive/programming-simulation.html", { storage, now: 2000 }), false);
  assert.equal(storage.getItem(MOCK_RETURN_SCROLL_KEY), null);

  // Matching pathname returns true and consumes the flag.
  assert.equal(
    markReturnToEnd("/archive/programming-simulation.html", { origin: ORIGIN, storage, now: 1000 }),
    true,
  );
  assert.equal(consumeReturnToEnd("/archive/programming-simulation.html", { storage, now: 2000 }), true);
  assert.equal(consumeReturnToEnd("/archive/programming-simulation.html", { storage, now: 2000 }), false);

  // Expired flag is rejected.
  assert.equal(
    markReturnToEnd("/LectureNote/programming-for.html", { origin: ORIGIN, storage, now: 1000 }),
    true,
  );
  assert.equal(
    consumeReturnToEnd("/LectureNote/programming-for.html", { storage, now: 1000 + 6 * 60 * 1000 }),
    false,
  );
});

test("sanitizeReturnPath, exitLabelForReturnUrl, and isArticleReturnPath support program-trace and quiz app", () => {
  assert.equal(
    sanitizeReturnPath("/program-trace/run.html?from=programming-shortest-course#video-q-231", ORIGIN),
    "/program-trace/run.html?from=programming-shortest-course#video-q-231",
  );
  assert.equal(sanitizeReturnPath("/info1-quiz-app/app/", ORIGIN), "/info1-quiz-app/app/");
  assert.equal(
    sanitizeReturnPath("/info1-quiz-app/app/?resume=summary", ORIGIN),
    "/info1-quiz-app/app/?resume=summary",
  );

  assert.equal(exitLabelForReturnUrl("/program-trace/run.html#addition", ORIGIN), "トレースへ戻る");
  assert.equal(exitLabelForReturnUrl("/info1-quiz-app/app/", ORIGIN), "学習アプリへ戻る");
  assert.equal(exitLabelForReturnUrl("/info1-quiz-app/app/?resume=summary", ORIGIN), "学習アプリへ戻る");
  assert.equal(exitLabelForReturnUrl("/archive/programming-shortest-course.html", ORIGIN), "元の記事へ戻る");
  assert.equal(exitLabelForReturnUrl(null, ORIGIN), "演習を終了する");

  const storage = memoryStorage();
  assert.equal(isArticleReturnPath("/archive/programming-shortest-course.html", ORIGIN), true);
  assert.equal(isArticleReturnPath("/LectureNote/statistics-normal.html", ORIGIN), true);
  assert.equal(isArticleReturnPath("/program-trace/run.html#addition", ORIGIN), false);
  assert.equal(isArticleReturnPath("/info1-quiz-app/app/", ORIGIN), false);
  assert.equal(isArticleReturnPath("/info1-quiz-app/app/?resume=summary", ORIGIN), false);
  assert.equal(markReturnToEnd("/program-trace/run.html#addition", { origin: ORIGIN, storage }), false);
  assert.equal(markReturnToEnd("/info1-quiz-app/app/?resume=summary", { origin: ORIGIN, storage }), false);
  assert.equal(storage.getItem(MOCK_RETURN_SCROLL_KEY), null);
});

test("reader-lab quick-try prefetch module versions stay in sync with mock-exams", () => {
  const readerLab = fs.readFileSync(path.join(REPO_ROOT, "assets/reader-lab.js"), "utf8");
  const entryMjs = fs.readFileSync(path.join(REPO_ROOT, "mock-exams/entry.mjs"), "utf8");
  const appMjs = fs.readFileSync(path.join(REPO_ROOT, "mock-exams/app.mjs"), "utf8");

  const versionOf = (source, modulePath) => {
    const escaped = modulePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = source.match(new RegExp(`${escaped}\\?v=([^"'\\s)]+)`));
    assert.ok(match, `Missing ?v= tag for ${modulePath}`);
    return match[1];
  };

  for (const modPath of [
    "engine/quick-try.mjs",
    "engine/prefetch.mjs",
    "engine/quick-try-launch.mjs",
  ]) {
    const expected = versionOf(entryMjs, `./${modPath}`);
    assert.equal(versionOf(appMjs, `./${modPath}`), expected, `app.mjs drifted on ${modPath}`);
    assert.equal(versionOf(readerLab, modPath), expected, `reader-lab.js drifted on ${modPath}`);
  }

  const quickTryViewVersion = versionOf(appMjs, "./ui/quick-try-view.mjs");
  assert.equal(
    versionOf(readerLab, "ui/quick-try-view.mjs"),
    quickTryViewVersion,
    "reader-lab.js drifted on ui/quick-try-view.mjs",
  );
});
