import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  SETTINGS_KEY,
  HISTORY_KEY,
  DELIVERY_KEY,
  SECTION_ORDER,
  defaultQuickTrySettings,
  normalizeQuickTrySettings,
  QuickTrySettingsStore,
  QuickTryHistoryStore,
  QuickTryDeliveryStore,
  selectNextQuickTryItem,
  summarizeQuickTryPool,
  gradeQuickTryItem,
  submitQuickTryStats,
  buildQuickTryDocumentHtml,
  expandQuickTryHtml,
  isQuickTryWrong,
  getWrongScoringUnitIds,
  quickTryHistoryRows,
} from "../engine/quick-try.mjs";
import { applyHistoryGrid, emptyGridState, historyDay } from "../engine/history-grid.mjs";
import { sendUnsentUnits } from "../engine/submission.mjs";
import { checkQuickTryUpdates } from "../../scripts/check_quick_try_updates.mjs";

const exam005 = JSON.parse(
  readFileSync(new URL("../exams/005/1/exam.json", import.meta.url), "utf8"),
);
const exam001 = JSON.parse(
  readFileSync(new URL("../exams/001/2/exam.json", import.meta.url), "utf8"),
);
const qt005 = JSON.parse(
  readFileSync(new URL("../quick-try/exams/005.json", import.meta.url), "utf8"),
);

function createMemoryStorage() {
  const map = new Map();
  return {
    map,
    storage: {
      get length() {
        return map.size;
      },
      key: (i) => [...map.keys()][i] ?? null,
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
    },
  };
}

function makePoolItems() {
  return [
    { id: "001-q1-01", examId: "001", examKind: "original", sectionId: "q1", order: 1 },
    { id: "001-q1-02", examId: "001", examKind: "original", sectionId: "q1", order: 2 },
    { id: "001-q2a-01", examId: "001", examKind: "original", sectionId: "q2a", order: 1 },
    { id: "001-q2b-01", examId: "001", examKind: "original", sectionId: "q2b", order: 1 },
    { id: "2025Honshi-q3-01", examId: "2025Honshi", examKind: "past", sectionId: "q3", order: 1 },
    { id: "2025Honshi-q3-02", examId: "2025Honshi", examKind: "past", sectionId: "q3", order: 2 },
  ];
}

test("QuickTrySettingsStore defaults, persists empty/subset selections, and normalizes bad payloads", () => {
  const { storage, map } = createMemoryStorage();
  const store = new QuickTrySettingsStore(storage);
  assert.deepEqual(store.load(), {
    schemaVersion: 1,
    sectionIds: [...SECTION_ORDER],
    order: "unit-random",
    examType: "all",
    answerStatus: "all",
  });

  const saved = store.save({
    sectionIds: ["q4", "q2a", "invalid"],
    order: "sequential",
    examType: "past",
    answerStatus: "wrong",
  });
  assert.deepEqual(saved, {
    schemaVersion: 1,
    sectionIds: ["q2a", "q4"],
    order: "sequential",
    examType: "past",
    answerStatus: "wrong",
  });
  assert.deepEqual(new QuickTrySettingsStore(storage).load(), saved);

  // Explicit clear-all keeps sectionIds empty cleanly
  store.save({ sectionIds: [], order: "section-random", examType: "original" });
  assert.deepEqual(store.load().sectionIds, []);

  // Corrupt primary recovers from backup
  map.set(SETTINGS_KEY, "{broken json");
  assert.equal(store.load().examType, "original");

  assert.deepEqual(normalizeQuickTrySettings(null), defaultQuickTrySettings());
});

test("selectNextQuickTryItem keeps intra-section sequential order, q2a/q2b separate, avoids repeats, and honors skip/quit/round-reset", () => {
  const items = makePoolItems();
  const settings = { sectionIds: [...SECTION_ORDER], order: "unit-random", examType: "all" };
  const historyItems = {};

  // Even when random picks index 0 repeatedly or high values, head per group is always min order
  const first = selectNextQuickTryItem({
    items,
    settings,
    historyItems,
    sessionState: { lastGroupKey: "001:q1" },
    random: () => 0,
  });
  assert.notEqual(first.groupKey, "001:q1");
  assert.equal(first.item.order, 1);

  // Treat q2a and q2b independently
  const q2Picked = selectNextQuickTryItem({
    items,
    settings: { ...settings, sectionIds: ["q2a", "q2b"] },
    historyItems: { "001-q2a-01": { attempts: 1 } },
    random: () => 0,
  });
  assert.equal(q2Picked.item.id, "001-q2b-01");

  // Skipping 2025Honshi-q3-01 picks another group without unlocking 2025Honshi-q3-02
  const afterSkip = selectNextQuickTryItem({
    items: items.filter((i) => i.examKind === "past" || i.sectionId === "q2a"),
    settings,
    historyItems: {},
    sessionState: { skippedIds: new Set(["2025Honshi-q3-01"]), lastAction: "skip" },
    random: () => 0,
  });
  assert.equal(afterSkip.item.id, "001-q2a-01");

  // If only 2025Honshi:q3 remains and its head was skipped, never bypasses q3-01 to q3-02!
  const onlyQ3AfterSkip = selectNextQuickTryItem({
    items: items.filter((i) => i.sectionId === "q3"),
    settings,
    historyItems: {},
    sessionState: { skippedIds: new Set(["2025Honshi-q3-01"]), lastItemId: "2025Honshi-q3-01" },
    random: () => 0,
  });
  assert.equal(onlyQ3AfterSkip.item.id, "2025Honshi-q3-01");

  // After answering 2025Honshi-q3-01, head advances to 2025Honshi-q3-02
  const nextInQ3 = selectNextQuickTryItem({
    items: items.filter((i) => i.sectionId === "q3"),
    settings,
    historyItems: { "2025Honshi-q3-01": { attempts: 1 } },
    random: () => 0,
  });
  assert.equal(nextInQ3.item.id, "2025Honshi-q3-02");

  // Sequential mode exhausts 001 q1 -> q2a -> q2b -> 2025Honshi q3
  let seq = selectNextQuickTryItem({
    items,
    settings: { ...settings, order: "sequential" },
    historyItems: { "001-q1-01": { attempts: 1 } },
  });
  assert.equal(seq.item.id, "001-q1-02");

  // section-random stays on activeGroupKey when unskipped head exists
  const secStay = selectNextQuickTryItem({
    items,
    settings: { ...settings, order: "section-random" },
    historyItems: { "2025Honshi-q3-01": { attempts: 1 } },
    sessionState: { activeGroupKey: "2025Honshi:q3", lastGroupKey: "2025Honshi:q3", lastAction: "grade" },
    random: () => 0,
  });
  assert.equal(secStay.item.id, "2025Honshi-q3-02");

  // Round-wrap & condition change min-attempts rule
  const allSolvedOnce = Object.fromEntries(items.map((it) => [it.id, { attempts: 1 }]));
  const wrapped = selectNextQuickTryItem({
    items,
    settings: { ...settings, order: "sequential" },
    historyItems: allSolvedOnce,
  });
  assert.equal(wrapped.roundWrapped, true);
  assert.equal(wrapped.roundMinAttempts, 1);
  assert.equal(wrapped.item.id, "001-q1-01");

  // Switching condition to include an item with 0 attempts targets only min-attempts (0) first
  const conditionChanged = selectNextQuickTryItem({
    items,
    settings: { ...settings, order: "sequential" },
    historyItems: { ...allSolvedOnce, "001-q2b-01": { attempts: 0 } },
  });
  assert.equal(conditionChanged.roundMinAttempts, 0);
  assert.equal(conditionChanged.remainingCount, 1);
  assert.equal(conditionChanged.item.id, "001-q2b-01");
});

test("QuickTryHistoryStore preserves tuples/records, recovers backup, guards writable lock, and does not count skipped/quit sessions", (t) => {
  const { storage, map } = createMemoryStorage();
  const marks = [];
  let lockWritable = true;
  const prevChanges = globalThis.StudyAtlasChanges;
  globalThis.StudyAtlasChanges = {
    writable: () => lockWritable,
    mark: (...args) => marks.push(args),
  };
  t.after(() => {
    globalThis.StudyAtlasChanges = prevChanges;
  });

  const hist = new QuickTryHistoryStore(storage);
  const sampleItem = qt005.items[0];
  hist.recordResult({
    item: sampleItem,
    result: { correct: true, points: 2, maxPoints: 2 },
    answers: { "q1-ウ": "2" },
    now: 1000,
  });
  hist.recordResult({
    item: sampleItem,
    result: { correct: false, points: 0, maxPoints: 2 },
    answers: { "q1-ウ": "0" },
    now: 2000,
  });
  const entry = hist.load().items[sampleItem.id];
  assert.equal(entry.attempts, 2);
  assert.equal(entry.correct, 1);
  assert.equal(entry.lastCorrect, false);
  assert.equal(entry.history, "10");
  assert.equal(marks.length, 2);

  // Backup recovery
  map.set(HISTORY_KEY, "{bad");
  assert.equal(hist.load().items[sampleItem.id].history, "10");

  // Write guard blocks when sync lock denies writes
  lockWritable = false;
  assert.throws(() =>
    hist.recordResult({
      item: sampleItem,
      result: { correct: true, points: 2, maxPoints: 2 },
      answers: {},
      now: 3000,
    }),
  );

  // Clear keeps delivery fence intact
  lockWritable = true;
  map.set(DELIVERY_KEY, JSON.stringify({ schemaVersion: 1, records: { keep: {} } }));
  hist.clear();
  assert.deepEqual(hist.load().items, {});
  assert.ok(map.has(DELIVERY_KEY));
  assert.deepEqual(marks.at(-1), ["quicktry", "*", "clear"]);
});

test("gradeQuickTryItem grades exact, unordered, unordered-partial and formats expected answers cleanly", () => {
  const exactItem = qt005.items.find((x) => x.scoringIds.includes("q1-03"));
  const def = exam005.scoring.find((u) => u.id === "q1-03");
  const expectedVal = def.rule.patterns[0][0];
  const resExact = gradeQuickTryItem(exam005, exactItem, {
    [def.fields[0]]: expectedVal,
    "q1-エ": "0", // extra field outside item must be ignored
  });
  assert.equal(resExact.correct, true);
  assert.equal(resExact.points, def.maxPoints);
  assert.deepEqual(Object.keys(resExact.gradedAnswers), exactItem.fieldIds);

  const syntheticExam = {
    schemaVersion: 1,
    id: "005",
    version: 1,
    title: "Test",
    durationSeconds: 3600,
    sections: [{ id: "q1", title: "第1問", maxPoints: 10, problem: "p.html", solution: "s.html" }],
    fields: [
      { id: "q1-ア", sectionId: "q1", label: "ア", type: "choice", choices: [{ value: "0", text: "A" }, { value: "1", text: "B" }, { value: "2", text: "C" }] },
      { id: "q1-イ", sectionId: "q1", label: "イ", type: "choice", choices: [{ value: "0", text: "A" }, { value: "1", text: "B" }, { value: "2", text: "C" }] },
      { id: "q1-ウ", sectionId: "q1", label: "ウ", type: "choice", choices: [{ value: "0", text: "A" }, { value: "1", text: "B" }, { value: "2", text: "C" }] },
      { id: "q1-エ", sectionId: "q1", label: "エ", type: "choice", choices: [{ value: "0", text: "A" }, { value: "1", text: "B" }, { value: "2", text: "C" }] },
    ],
    scoring: [
      {
        id: "q1-01",
        sectionId: "q1",
        question: 1,
        fields: ["q1-ア", "q1-イ"],
        rule: { kind: "unordered", patterns: [["0", "2"]] },
        maxPoints: 4,
      },
      {
        id: "q1-02",
        sectionId: "q1",
        question: 2,
        fields: ["q1-ウ", "q1-エ"],
        rule: { kind: "unordered-partial", patterns: [["1", "2"]], pointsByMatches: [0, 2, 6] },
        maxPoints: 6,
      },
    ],
  };
  const syntheticItem = {
    id: "005-q1-test",
    examId: "005",
    examVersion: 1,
    sectionId: "q1",
    scoringIds: ["q1-01", "q1-02"],
    fieldIds: ["q1-ア", "q1-イ", "q1-ウ", "q1-エ"],
    questions: [1, 2],
  };
  const fullRes = gradeQuickTryItem(syntheticExam, syntheticItem, {
    "q1-ア": "2",
    "q1-イ": "0",
    "q1-ウ": "2",
    "q1-エ": "1",
  });
  assert.equal(fullRes.correct, true);
  assert.equal(fullRes.points, 10);
  assert.match(fullRes.units[0].expectedDisplay, /順不同/);
  assert.match(fullRes.units[1].expectedDisplay, /順不同/);

  const partialRes = gradeQuickTryItem(syntheticExam, syntheticItem, {
    "q1-ア": "0",
    "q1-イ": "2",
    "q1-ウ": "1",
    "q1-エ": "0",
  });
  assert.equal(partialRes.correct, false);
  assert.equal(partialRes.points, 6);
  assert.equal(partialRes.units[0].verdict, "correct");
  assert.equal(partialRes.units[1].verdict, "partial");
});

test("submitQuickTryStats enforces unitIds isolation, skips blanks, respects unknown fence, and prunes old delivery records", async () => {
  const { storage } = createMemoryStorage();
  const deliveryStore = new QuickTryDeliveryStore(storage);
  const item = qt005.items.find((x) => x.scoringIds.includes("q1-03"));
  const def = exam005.scoring.find((u) => u.id === "q1-03");
  const rpcCalls = [];

  // Blank attempt sends nothing
  const blankRes = gradeQuickTryItem(exam005, item, {});
  const blankOut = await submitQuickTryStats(exam005, item, blankRes, deliveryStore, {
    request: async (url, req) => {
      rpcCalls.push(JSON.parse(req.body));
      return Response.json({ updated_count: 1 });
    },
    now: () => 1000,
  });
  assert.equal(blankOut.statusResult.status, "idle");
  assert.equal(rpcCalls.length, 0);

  // Answered attempt with unrelated section field injected sends ONLY item.scoringIds
  const res = gradeQuickTryItem(exam005, item, {
    [def.fields[0]]: def.rule.patterns[0][0],
  });
  res.gradedAnswers["q1-エ"] = "1";
  const sent = await submitQuickTryStats(exam005, item, res, deliveryStore, {
    request: async (url, req) => {
      const body = JSON.parse(req.body);
      rpcCalls.push(body);
      return Response.json({ updated_count: body.p_results.length });
    },
    now: () => 2000,
  });
  assert.equal(sent.statusResult.status, "sent");
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].p_exam_id, "005");
  assert.equal(rpcCalls[0].p_exam_version, exam005.version);
  assert.deepEqual(
    rpcCalls[0].p_results.map((r) => r.scoring_id),
    item.scoringIds,
  );

  // Re-sending same deliveryRecord does not double send
  const dup = await sendUnsentUnits(exam005, sent.deliveryRecord, deliveryStore, {
    source: "quick-try",
    unitIds: item.scoringIds,
    request: async () => {
      rpcCalls.push("unexpected");
      return Response.json({ updated_count: 1 });
    },
  });
  assert.equal(dup.status, "idle");
  assert.equal(rpcCalls.length, 1);

  // Lost network response leaves state as unknown and never retries
  const lostOut = await submitQuickTryStats(exam005, item, res, deliveryStore, {
    request: async () => {
      throw Error("network lost");
    },
    now: () => 3000,
  });
  assert.equal(lostOut.statusResult.status, "unknown");
  assert.equal(
    deliveryStore.load(lostOut.deliveryRecord.id).statsDelivery[item.scoringIds[0]].state,
    "unknown",
  );

  // Pruning keeps <= 300 terminal entries while preserving active 'sending'
  for (let i = 0; i < 310; i++) {
    deliveryStore.saveStatistics({
      id: `qt:old:${i}`,
      createdAt: i,
      updatedAt: i,
      statsDelivery: { "q1-03": { state: "sent", attemptedAt: i } },
    });
  }
  deliveryStore.saveStatistics({
    id: "qt:active-sending",
    createdAt: 1,
    updatedAt: 1,
    statsDelivery: { "q1-03": { state: "sending", attemptedAt: 1 } },
  });
  assert.ok(deliveryStore.load("qt:active-sending"));
  assert.equal(deliveryStore.load("qt:old:0"), null);
});

test("summarizeQuickTryPool, shared fragment expansion, and update checker work on 005", () => {
  const sum = summarizeQuickTryPool(
    {
      summary: {
        total: 37,
        byExamType: { all: 37, original: 37, past: 0 },
        byKey: { "original:q1": 7, "original:q2a": 6, "past:q1": 0 },
      },
    },
    { sectionIds: ["q1", "q2a"], order: "unit-random", examType: "original" },
  );
  assert.equal(sum.matching, 13);

  assert.equal(
    expandQuickTryHtml("<div><!-- @fragment:svg1 --></div>", { svg1: "<svg/>" }),
    "<div><svg/></div>",
  );

  const qtIndex = JSON.parse(
    readFileSync(new URL("../quick-try/index.json", import.meta.url), "utf8"),
  );
  const idxItem = qtIndex.items.find((x) => x.examId === "005");
  assert.ok(idxItem);
  assert.equal(idxItem.problemHtml, undefined);
  const fullItem = { ...idxItem, ...qt005.items.find((x) => x.id === idxItem.id) };
  const docHtml = buildQuickTryDocumentHtml({
    sectionAsset: qt005.sectionAssets[fullItem.sectionId],
    sharedFragments: qt005.sharedFragments,
    bodyHtml: fullItem.problemHtml,
    mode: "problem",
    mockExamsRootUrl: "https://example.com/mock-exams/",
  });
  const expHtml = buildQuickTryDocumentHtml({
    sectionAsset: qt005.sectionAssets[fullItem.sectionId],
    sharedFragments: qt005.sharedFragments,
    bodyHtml: fullItem.explanationHtml,
    mode: "explanation",
    mockExamsRootUrl: "https://example.com/mock-exams/",
  });
  assert.ok(docHtml.includes('data-quick-try="problem"'));
  assert.ok(docHtml.includes("data-field="));
  assert.ok(expHtml.includes("solution-unit-heading"));
  assert.ok(docHtml.includes('<base href="https://example.com/mock-exams/exams/005/1/screen/">'));

  assert.deepEqual(checkQuickTryUpdates({ examId: "005" }), []);
});

test("review mode excludes answers from attempts/correct stats, tracks wrongScoringIds, and filters wrong/unanswered pools", () => {
  const { storage } = createMemoryStorage();
  const hist = new QuickTryHistoryStore(storage);
  const items = makePoolItems();

  // Normal wrong attempt on multi-unit item records wrong scoring unit IDs
  const multiItem = qt005.items.find((x) => x.scoringIds.length >= 2);
  hist.recordResult({
    item: multiItem,
    result: {
      correct: false,
      points: 2,
      maxPoints: 5,
      units: [
        { id: multiItem.scoringIds[0], verdict: "correct" },
        { id: multiItem.scoringIds[1], verdict: "incorrect" },
      ],
    },
    answers: {},
    now: 1000,
  });

  let state = hist.load();
  assert.equal(isQuickTryWrong(state.items[multiItem.id]), true);
  assert.deepEqual(state.items[multiItem.id].wrongScoringIds, [multiItem.scoringIds[1]]);
  assert.deepEqual(getWrongScoringUnitIds(state), [`005:${multiItem.scoringIds[1]}`]);
  assert.equal(state.items[multiItem.id].attempts, 1);
  assert.equal(state.items[multiItem.id].correct, 0);

  // Missed again in review mode (countInStats: false) -> keeps attempts=1, correct=0, stays wrong
  hist.recordResult({
    item: multiItem,
    result: {
      correct: false,
      points: 0,
      maxPoints: 5,
      units: [
        { id: multiItem.scoringIds[0], verdict: "incorrect" },
        { id: multiItem.scoringIds[1], verdict: "incorrect" },
      ],
    },
    answers: {},
    now: 2000,
    countInStats: false,
  });
  state = hist.load();
  assert.equal(state.items[multiItem.id].attempts, 1);
  assert.equal(state.items[multiItem.id].correct, 0);
  assert.equal(isQuickTryWrong(state.items[multiItem.id]), true);
  assert.deepEqual(state.items[multiItem.id].wrongScoringIds, multiItem.scoringIds);

  // Solved correctly in review mode -> removed from wrong without adding attempts/correct!
  hist.recordResult({
    item: multiItem,
    result: {
      correct: true,
      points: 5,
      maxPoints: 5,
      units: multiItem.scoringIds.map((id) => ({ id, verdict: "correct" })),
    },
    answers: {},
    now: 3000,
    countInStats: false,
  });
  state = hist.load();
  assert.equal(state.items[multiItem.id].attempts, 1);
  assert.equal(state.items[multiItem.id].correct, 0);
  assert.equal(state.items[multiItem.id].lastCorrect, true);
  assert.equal(isQuickTryWrong(state.items[multiItem.id]), false);
  assert.deepEqual(getWrongScoringUnitIds(state), []);

  // Filtering in selectNextQuickTryItem & summarizeQuickTryPool
  const poolHistory = {
    "001-q1-01": { attempts: 1, correct: 0, lastCorrect: false },
    "001-q1-02": { attempts: 1, correct: 0, lastCorrect: false },
    "001-q2a-01": { attempts: 1, correct: 1, lastCorrect: true },
  };
  const summaryCounts = summarizeQuickTryPool(
    {
      summary: {
        total: 6,
        itemIdsByKey: {
          "original:q1": ["001-q1-01", "001-q1-02"],
          "original:q2a": ["001-q2a-01"],
          "original:q2b": ["001-q2b-01"],
          "past:q3": ["2025Honshi-q3-01", "2025Honshi-q3-02"],
        },
      },
    },
    { sectionIds: [...SECTION_ORDER], examType: "all", answerStatus: "wrong" },
    poolHistory,
  );
  assert.equal(summaryCounts.allCount, 6);
  assert.equal(summaryCounts.wrongCount, 2);
  assert.equal(summaryCounts.unansweredCount, 3);
  assert.equal(summaryCounts.matching, 2);

  // Wrong mode picks only from wrong items & rotates deferred items before repeating
  const wrongPick1 = selectNextQuickTryItem({
    items,
    settings: { sectionIds: [...SECTION_ORDER], examType: "all", order: "sequential", answerStatus: "wrong" },
    historyItems: poolHistory,
  });
  assert.equal(wrongPick1.item.id, "001-q1-01");
  assert.equal(wrongPick1.remainingCount, 2);

  // Unanswered mode picks strictly attempts===0 and returns exhausted=true when none remain
  const unansweredPick = selectNextQuickTryItem({
    items,
    settings: { sectionIds: ["q1"], examType: "original", order: "sequential", answerStatus: "unanswered" },
    historyItems: poolHistory,
  });
  assert.equal(unansweredPick.exhausted, true);
  assert.equal(unansweredPick.item, null);

  const unansweredValid = selectNextQuickTryItem({
    items,
    settings: { sectionIds: [...SECTION_ORDER], examType: "all", order: "sequential", answerStatus: "unanswered" },
    historyItems: poolHistory,
  });
  assert.equal(unansweredValid.item.id, "001-q2b-01");
  assert.equal(unansweredValid.remainingCount, 3);
});

test("quickTryHistoryRows emits one row per graded record, omits unsolved, preserves correct items on missed retry, and supports applyHistoryGrid", () => {
  const { storage } = createMemoryStorage();
  const hist = new QuickTryHistoryStore(storage);
  const itemA = qt005.items[0];
  const itemB = qt005.items[1];
  const itemC = qt005.items[2]; // left unsolved
  const indexData = {
    items: [itemA, itemB, itemC].map((it) => ({
      ...it,
      examLabel: "No.005",
      sectionTitle: it.sectionId === "q1" ? "第1問" : "第2問A",
    })),
  };

  // Solve itemA twice normally (wrong then correct), itemB once (wrong)
  hist.recordResult({
    item: itemA,
    result: { correct: false, points: 0, maxPoints: 2, units: [{ id: itemA.scoringIds[0], verdict: "incorrect" }] },
    answers: {},
    now: Date.UTC(2026, 11, 18, 10, 0),
  });
  hist.recordResult({
    item: itemA,
    result: { correct: true, points: 2, maxPoints: 2, units: [{ id: itemA.scoringIds[0], verdict: "correct" }] },
    answers: {},
    now: Date.UTC(2026, 11, 19, 10, 0),
  });
  hist.recordResult({
    item: itemB,
    result: { correct: false, points: 1, maxPoints: 3, units: [{ id: itemB.scoringIds[0], verdict: "partial" }] },
    answers: {},
    now: Date.UTC(2026, 11, 19, 11, 0),
  });

  // Missed retry on already-correct itemA must NOT add a row, change attempts, or mark it wrong!
  hist.recordResult({
    item: itemA,
    result: { correct: false, points: 0, maxPoints: 2, units: [{ id: itemA.scoringIds[0], verdict: "incorrect" }] },
    answers: {},
    now: Date.UTC(2026, 11, 19, 12, 0),
    countInStats: false,
  });
  let state = hist.load();
  assert.equal(state.items[itemA.id].attempts, 2);
  assert.equal(state.items[itemA.id].correct, 1);
  assert.equal(isQuickTryWrong(state.items[itemA.id]), false);

  // Event-log rows: itemA (2) + itemB (1) = 3 rows, itemC omitted
  const rows = quickTryHistoryRows(indexData, state);
  assert.equal(rows.length, 3);
  assert.equal(rows.some((r) => r.itemId === itemC.id), false);
  assert.equal(rows.filter((r) => r.itemId === itemA.id).length, 2);
  assert.equal(rows[0].itemId, itemB.id);
  assert.equal(rows[0].result, "△ 部分正答");
  assert.equal(rows[1].itemId, itemA.id);
  assert.equal(rows[1].result, "〇 正解");
  assert.equal(rows[2].result, "× 不正解");

  // Excel-like grid filter & sort with custom columns
  const cols = [
    { key: "date", label: "解答日時", kind: "date", filterValue: (r) => historyDay(r.date) },
    { key: "exam", label: "試験", kind: "text" },
    { key: "question", label: "大問・設問", kind: "text" },
    { key: "result", label: "正誤", kind: "text" },
    { key: "points", label: "得点", kind: "number" },
  ];
  const gridState = emptyGridState();
  gridState.filters.result = { values: [JSON.stringify("〇 正解")], min: "", max: "" };
  const filtered = applyHistoryGrid(rows, gridState, cols);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].itemId, itemA.id);

  // Clear wrong itemB via retry (countInStats: false) -> still 3 rows, itemB no longer wrong
  hist.recordResult({
    item: itemB,
    result: { correct: true, points: 3, maxPoints: 3, units: [{ id: itemB.scoringIds[0], verdict: "correct" }] },
    answers: {},
    now: Date.UTC(2026, 11, 19, 13, 0),
    countInStats: false,
  });
  state = hist.load();
  assert.equal(state.items[itemB.id].attempts, 1);
  assert.equal(state.items[itemB.id].correct, 0);
  assert.equal(isQuickTryWrong(state.items[itemB.id]), false);
  assert.equal(quickTryHistoryRows(indexData, state).length, 3);
});


