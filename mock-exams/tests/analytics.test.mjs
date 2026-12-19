import test from "node:test";
import assert from "node:assert/strict";
import { trackExamAction, trackQuickTryGrade } from "../analytics.mjs";

test("activity events contain only approved categories and tolerate blocked analytics", () => {
  const saved = Object.fromEntries(
    ["location", "document", "gtag"].map((k) => [
      k,
      Object.getOwnPropertyDescriptor(globalThis, k),
    ]),
  );
  const events = [];
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: new URL("https://mei-chan-nel.com/mock-exams/?private=x#uuid"),
  });
  globalThis.document = {
    referrer: "https://mei-chan-nel.com/mock-exams/?private=y#uuid",
  };
  globalThis.gtag = (...args) => events.push(args);
  try {
    for (const mode of ["timed", "untimed", "section"]) {
      const attempt = {
        mode,
        sectionIds: ["q2a"],
        id: "secret-attempt-id",
        answers: { a: "3" },
        result: { points: 99 },
      };
      trackExamAction("start", { id: "001", version: 2 }, attempt);
      trackExamAction("grade", { id: "001", version: 2 }, attempt, "interim");
      trackExamAction("pause", { id: "001", version: 2 }, attempt, "graded");
      assert.equal(events.at(-1)[2].exam_mode, mode);
      assert.equal(
        events.at(-1)[2].section_id,
        mode === "section" ? "q2a" : "all",
      );
    }
    assert.equal(events.length, 9);
    assert.doesNotMatch(
      JSON.stringify(events),
      /secret-attempt-id|answers|points|private|uuid/,
    );
    trackExamAction(
      "start",
      { id: "001", version: 2 },
      { mode: "timed", isSample: true },
    );
    assert.equal(events.length, 9);
    globalThis.gtag = () => {
      throw Error("blocked");
    };
    assert.doesNotThrow(() =>
      trackExamAction("start", { id: "001", version: 2 }, { mode: "timed" }),
    );
  } finally {
    for (const [key, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

test("trackQuickTryGrade sends sanitized aggregate params for normal, review, and retry", () => {
  const saved = Object.fromEntries(
    ["location", "document", "gtag"].map((k) => [
      k,
      Object.getOwnPropertyDescriptor(globalThis, k),
    ]),
  );
  const events = [];
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: new URL("https://mei-chan-nel.com/mock-exams/?private=x#uuid"),
  });
  globalThis.document = {
    referrer: "https://mei-chan-nel.com/mock-exams/?private=y#uuid",
  };
  globalThis.gtag = (...args) => events.push(args);
  try {
    const exam = { id: "003", version: 1 };
    const item = {
      id: "003-q3-01",
      sectionId: "q3",
      answers: { a: "1" },
      points: 3,
    };
    trackQuickTryGrade(exam, item);
    trackQuickTryGrade(exam, item, { isReviewMode: true });
    trackQuickTryGrade(exam, item, { isReviewMode: true, isSingleRetry: true });
    assert.equal(events.length, 3);
    assert.deepEqual(
      events.map((e) => [e[0], e[1], e[2].grading_type]),
      [
        ["event", "mock_exam_quick_try_grade", "normal"],
        ["event", "mock_exam_quick_try_grade", "review"],
        ["event", "mock_exam_quick_try_grade", "retry"],
      ],
    );
    for (const [, , params] of events) {
      assert.equal(params.exam_id, "003");
      assert.equal(params.exam_version, 1);
      assert.equal(params.exam_mode, "quick_try");
      assert.equal(params.section_id, "q3");
      assert.equal(params.page_location, "https://mei-chan-nel.com/mock-exams/");
      assert.equal(params.page_referrer, "https://mei-chan-nel.com/mock-exams/");
    }
    assert.doesNotMatch(
      JSON.stringify(events),
      /answers|points|private|uuid|003-q3-01/,
    );
    trackQuickTryGrade(null, item);
    trackQuickTryGrade(exam, { id: "bad" });
    assert.equal(events.length, 3);
    globalThis.gtag = () => {
      throw Error("blocked");
    };
    assert.doesNotThrow(() => trackQuickTryGrade(exam, item));
  } finally {
    for (const [key, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
