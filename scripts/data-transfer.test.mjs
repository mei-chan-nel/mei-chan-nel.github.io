import test from "node:test";
import assert from "node:assert/strict";
import {
  GROUPS,
  history,
  mergeGroup,
  gradedAfter,
} from "../assets/transfer/model.mjs";
import {
  groupHeads,
  pack,
  emptyManifest,
  Conflict,
} from "../assets/transfer/cloud.mjs";
import { capture, QUIZ, TERMS } from "../assets/transfer/local.mjs";
import { synchronize } from "../assets/transfer/sync.mjs";
import { stateKey } from "../assets/transfer/changes.mjs";

class Memory {
  map = new Map();
  get length() {
    return this.map.size;
  }
  key(i) {
    return [...this.map.keys()][i];
  }
  getItem(k) {
    return this.map.get(k) ?? null;
  }
  setItem(k, v) {
    this.map.set(k, String(v));
  }
  removeItem(k) {
    this.map.delete(k);
  }
}
const tuple = [3, 2, 1, 100, "011"],
  newer = [3, 1, 0, 110, "010"],
  shorter = [2, 0, 0, 999, "00"];
test("compact selection, both concatenation orders, ties and exact duplicates", () => {
  assert.deepEqual(history(tuple, shorter), tuple);
  assert.deepEqual(history(newer, tuple), newer);
  assert.deepEqual(history(newer, tuple, "count-cloud"), tuple);
  assert.deepEqual(history([3, 0, 0, 100, "000"], tuple), tuple);
  assert.deepEqual(history(newer, tuple, "cloud-first"), [
    6,
    3,
    0,
    110,
    "011010",
  ]);
  assert.deepEqual(history(newer, tuple, "device-first"), [
    6,
    3,
    1,
    100,
    "010011",
  ]);
  assert.deepEqual(history(tuple, tuple, "cloud-first"), tuple);
  assert.deepEqual(history([5, 3, -1, 0, ""], shorter, "device-first"), [
    7,
    3,
    0,
    999,
    "00",
  ]);
});
test("boolean removals and cloud overwrite omit removed keys; saved work keeps distinct concurrent edits once", async () => {
  const flags = await mergeGroup(
    "favorite",
    { x: true },
    { x: true, y: true },
    { changes: { y: { action: "delete" } } },
  );
  assert.deepEqual(Object.keys(flags), ["x"]);
  const a = { id: "a", updatedAt: 3, draft: { source: "x=1" } },
    b = { ...a, updatedAt: 2, draft: { source: "x=2" } };
  const both = await mergeGroup("programs", { a }, { a: b }, { initial: true });
  assert.equal(Object.keys(both).length, 2);
  assert.deepEqual(
    await mergeGroup("programs", { a }, both, { initial: true }),
    both,
  );
  assert.equal(
    (
      await mergeGroup(
        "programs",
        { a },
        { a: b },
        { changes: { a: { action: "put", base: 2 } } },
      )
    ).a,
    a,
  );
  const latest = { id: "x", updatedAt: 100, revision: 0 };
  const old = { id: "y", updatedAt: 50, revision: 0 };
  assert.equal(
    (
      await mergeGroup(
        "pauses",
        { e: old },
        { e: latest },
        { changes: { e: { action: "put" } } },
      )
    ).e,
    latest,
  );
  assert.ok(gradedAfter({ ...latest, revision: 1 }, latest));
  assert.ok(!gradedAfter({ ...old, revision: 2 }, latest));
});
class Remote {
  manifestValue = emptyManifest();
  groups = {};
  writes = 0;
  reads = 0;
  async manifest() {
    return structuredClone(this.manifestValue);
  }
  async read(g) {
    this.reads++;
    return structuredClone(this.groups[g] || {});
  }
  async commit(m, groups, packed, generation) {
    if (this.fail) throw Error("offline");
    this.writes++;
    const heads = { ...m.heads };
    for (const g of groups) {
      const data = {};
      for (const id of Object.keys(groupHeads(heads, g))) delete heads[id];
      for (const [id, bytes] of Object.entries(packed.blocks).filter(([id]) =>
        id.startsWith(g + "-"),
      )) {
        heads[id] = packed.heads[id];
        const obj = JSON.parse(new TextDecoder().decode(bytes));
        if (Array.isArray(obj)) for (const k of obj) data[k] = true;
        else Object.assign(data, obj);
      }
      this.groups[g] = data;
    }
    return (this.manifestValue = { v: 1, heads, generation });
  }
}
function device(cloud) {
  const s = new Memory(),
    uid = "test",
    ctx = { storage: s, uid, cloud, guard: () => {} };
  return {
    s,
    run: (opts = {}) =>
      synchronize(ctx, GROUPS, { manager: true, force: true, ...opts }),
    ctx,
    learn: (r, day = "20261203") =>
      s.setItem(QUIZ, JSON.stringify({ v: 1, q: { q: [...r, 1] }, d: [day] })),
  };
}
test("first use, one-sided and identical data, consent gate, failure, concat retry, compact metadata and regular sync", async () => {
  const cloud = new Remote(),
    a = device(cloud);
  await a.run();
  assert.equal(cloud.writes, 0);
  a.learn(tuple);
  await a.run();
  const b = device(cloud);
  await b.run();
  assert.deepEqual(capture(b.s).learning.q, tuple);
  const c = device(cloud);
  c.learn(tuple);
  const n = cloud.writes;
  await c.run();
  assert.equal(cloud.writes, n);
  const d = device(cloud);
  d.learn(newer, "20261204");
  const plan = await d.run();
  assert.equal(plan.status, "choice");
  assert.equal((await synchronize(d.ctx, ["learning"])).status, "initial");
  assert.equal(cloud.writes, n);
  cloud.fail = true;
  await assert.rejects(
    d.run({ choice: { learning: "cloud-first" }, view: plan.view }),
  );
  assert.deepEqual(capture(d.s).learning.q, newer);
  cloud.fail = false;
  await d.run({ choice: { learning: "cloud-first" }, view: plan.view });
  const joined = [6, 3, 0, 110, "011010"];
  assert.deepEqual(cloud.groups.learning.q, joined);
  assert.equal(JSON.parse(d.s.getItem(QUIZ)).q.q.length, 6);
  assert.deepEqual(Object.keys(capture(d.s).days).sort(), [
    "20261203",
    "20261204",
  ]);
  assert.doesNotMatch(
    d.s.getItem(stateKey("test")),
    /011010|backup|events|20261203/,
  );
  const writes = cloud.writes;
  await d.run();
  assert.equal(cloud.writes, writes);
  const later = [7, 4, 1, 500, "0110101"];
  b.learn(later);
  await b.run();
  assert.deepEqual(cloud.groups.learning.q, later);
});
test("changes during preview invalidate it; reset protects old clients and deleted flags are physically absent", async () => {
  const cloud = new Remote(),
    a = device(cloud),
    b = device(cloud);
  a.learn(tuple);
  await a.run();
  b.learn(newer);
  const plan = await b.run();
  a.learn([4, 3, 1, 200, "0111"]);
  await a.run();
  await assert.rejects(
    b.run({ choice: { learning: "cloud" }, view: plan.view }),
    Conflict,
  );
  cloud.manifestValue = { ...emptyManifest(), generation: "cleared" };
  cloud.groups = {};
  assert.equal((await a.run()).status, "reset");
  assert.deepEqual(capture(a.s).learning.q, [4, 3, 1, 200, "0111"]);
});
test("resume after a committed concat whose acknowledgment was lost never appends it twice", async () => {
  const cloud = new Remote(),
    a = device(cloud),
    b = device(cloud);
  a.learn(tuple);
  await a.run();
  b.learn(newer);
  const preview = await b.run(),
    commit = cloud.commit.bind(cloud);
  cloud.commit = async (...args) => {
    await commit(...args);
    throw Error("lost response");
  };
  await assert.rejects(
    b.run({ choice: { learning: "device-first" }, view: preview.view }),
  );
  cloud.commit = commit;
  await b.run();
  assert.deepEqual(capture(b.s).learning.q, [6, 3, 1, 100, "010011"]);
});
test("flags, display preferences, draft program, live exam and reading progress remain separate", async () => {
  const s = new Memory();
  s.setItem(
    TERMS,
    JSON.stringify({
      v: 1,
      terms: { term: { read: true, coverage: [[0, 1]], time: 9000 } },
    }),
  );
  s.setItem("mei-program-studio:v1:draft", '{"source":"private draft"}');
  s.setItem(
    "study-atlas:mock-exams:v1:attempt:a",
    JSON.stringify({
      schemaVersion: 1,
      id: "a",
      status: "active",
      answers: { q: "running" },
    }),
  );
  const data = capture(s),
    stored = await pack(data);
  assert.equal(Object.keys(data.read).length, 1);
  assert.doesNotMatch(
    JSON.stringify(data),
    /private draft|coverage|9000|running/,
  );
  assert.deepEqual(Object.keys(stored.blocks), ["read-0"]);
});

test("the advanced cloud preference applies to conflicts, while a cloud reset replaces the whole area", async () => {
  const local = { onlyHere: shorter, q: newer },
    cloud = { onlyThere: tuple, q: tuple };
  const result = await mergeGroup("learning", local, cloud, {
    initial: true,
    mode: "history-cloud",
  });
  assert.deepEqual(
    { ...result },
    { onlyHere: shorter, onlyThere: tuple, q: tuple },
  );
  assert.deepEqual(
    await mergeGroup("learning", local, cloud, {
      initial: true,
      mode: "cloud",
    }),
    cloud,
  );
});

test("the pause marker starts small, preserves only an outstanding checkpoint on resume, and ignores live edits", async (t) => {
  const { compact, checkpoint, preservePendingPause } =
    await import("../mock-exams/engine/checkpoint.mjs");
  const { mark, pending, OWNER } =
    await import("../assets/transfer/changes.mjs");
  const { resume, submit } = await import("../mock-exams/engine/attempt.mjs");
  const { readExams, ATTEMPT } =
    await import("../mock-exams/engine/transfer.mjs");
  const { readFile } = await import("node:fs/promises");
  const exam = JSON.parse(
    await readFile(
      new URL("../mock-exams/exams/001/2/exam.json", import.meta.url),
    ),
  );
  const store = new Memory(),
    uid = "test";
  store.setItem(OWNER, uid);
  const previousWindow = globalThis.window,
    previousStorage = Object.getOwnPropertyDescriptor(
      globalThis,
      "localStorage",
    ),
    previousChanges = globalThis.StudyAtlasChanges;
  Object.defineProperty(globalThis, "localStorage", {
    value: store,
    configurable: true,
  });
  globalThis.window = { dispatchEvent() {} };
  globalThis.StudyAtlasChanges = {
    mark,
    pendingPause: (key) =>
      pending(store, uid).find((op) => op.group === "pauses" && op.key === key),
  };
  t.after(() => {
    if (previousStorage === undefined) delete globalThis.localStorage;
    else Object.defineProperty(globalThis, "localStorage", previousStorage);
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousChanges === undefined) delete globalThis.StudyAtlasChanges;
    else globalThis.StudyAtlasChanges = previousChanges;
  });
  const a = {
    id: "run",
    schemaVersion: 1,
    examId: exam.id,
    examVersion: exam.version,
    mode: "untimed",
    sectionIds: [exam.sections[0].id],
    createdAt: 100,
    updatedAt: 300,
    status: "paused",
    elapsedMs: 200,
    startedAt: null,
    revision: 0,
    flags: [],
    answers: { "q1-ア": "0" },
  };
  checkpoint(a);
  assert.equal(pending(store, uid)[0].pause, undefined);
  preservePendingPause(a);
  const checkpointRecord = structuredClone(compact(a, "paused"));
  resume(a, false, 400);
  a.answers["q1-ア"] = "1";
  store.setItem(ATTEMPT + a.id, JSON.stringify(a));
  assert.deepEqual(
    readExams(store, pending(store, uid)).pauses[exam.id],
    checkpointRecord,
  );
  submit(exam, a, 500);
  checkpoint(a);
  store.setItem(ATTEMPT + a.id, JSON.stringify(a));
  assert.equal(
    readExams(store, pending(store, uid)).pauses[exam.id],
    undefined,
  );
  assert.equal(a.gradeUpdatedAt, undefined);
  const graded = compact(a, "graded");
  resume(a, false, 600);
  a.answers["q1-ア"] = "2";
  a.updatedAt = 620;
  assert.deepEqual(compact(a, "graded"), graded);
});

test("legacy totals survive import without fabricated answers, and conversion releases the legacy copy", async () => {
  const cloud = new Remote(),
    legacy = device(cloud);
  const key = "info1QuizStats:v4";
  legacy.s.setItem(key, JSON.stringify({ q: { attempts: 5, correct: 3 } }));
  await legacy.run();
  assert.deepEqual(cloud.groups.learning.q, [5, 3, -1, 0, ""]);
  const second = device(cloud);
  second.learn([6, 4, 1, 150, "1"]);
  const plan = await second.run();
  await second.run({ choice: {}, view: plan.view });
  await legacy.run();
  assert.deepEqual(capture(legacy.s).learning.q, [6, 4, 1, 150, "1"]);
  assert.equal(legacy.s.getItem(key), null);
  legacy.s.setItem(
    QUIZ,
    JSON.stringify({
      v: 1,
      q: { partial: ["3", 7] },
      d: ["20261201", "invalid"],
    }),
  );
  const data = capture(legacy.s);
  assert.deepEqual(data.learning.partial, [3, 3, -1, 0, ""]);
  assert.deepEqual(Object.keys(data.days), ["20261201"]);
});

test("quicktry history syncs tuples in isolation, resolves conflicts, preserves backup, and clears cleanly", async () => {
  const { QUICK_TRY_HISTORY, clearDevice } = await import("../assets/transfer/local.mjs");
  const cloud = new Remote(),
    a = device(cloud),
    b = device(cloud);

  const qtPayload = {
    schemaVersion: 1,
    items: {
      "005-q1-01": {
        attempts: 1,
        correct: 1,
        lastCorrect: true,
        lastAnsweredAt: 100,
        history: "1",
        examId: "005",
        examVersion: 1,
        sectionId: "q1",
        scoringIds: ["q1-03"],
        lastAnswers: { "q1-ウ": "2" },
        lastPoints: 2,
        lastMaxPoints: 2,
        records: [{ answeredAt: 100, correct: true, points: 2, maxPoints: 2, answers: { "q1-ウ": "2" } }],
      },
    },
  };
  a.s.setItem(QUICK_TRY_HISTORY, JSON.stringify(qtPayload));
  a.s.setItem(`${QUICK_TRY_HISTORY}:backup`, JSON.stringify(qtPayload));

  // Scoped capture for learning must not leak quicktry
  assert.equal(capture(a.s, ["learning"]).quicktry, undefined);
  assert.deepEqual(
    { ...capture(a.s, ["quicktry"]).quicktry },
    { "005-q1-01": [1, 1, 1, 100, "1"] },
  );

  await a.run();
  await b.run();
  assert.deepEqual(
    { ...capture(b.s, ["quicktry"]).quicktry },
    { "005-q1-01": [1, 1, 1, 100, "1"] },
  );

  // Initial-connect conflict on a fresh device c prompts for choice and merges with count-cloud
  const c = device(cloud);
  c.s.setItem(
    QUICK_TRY_HISTORY,
    JSON.stringify({
      schemaVersion: 1,
      items: {
        "005-q1-01": { attempts: 2, correct: 1, lastCorrect: false, lastAnsweredAt: 200, history: "10" },
      },
    }),
  );
  a.s.setItem(
    QUICK_TRY_HISTORY,
    JSON.stringify({
      schemaVersion: 1,
      items: {
        "005-q1-01": { attempts: 2, correct: 2, lastCorrect: true, lastAnsweredAt: 250, history: "11" },
      },
    }),
  );
  await synchronize(a.ctx, ["quicktry"], { force: true });
  const plan = await c.run();
  assert.equal(plan.status, "choice");
  await c.run({ choice: { quicktry: "count-cloud" }, view: plan.view });
  assert.deepEqual({ ...capture(c.s, ["quicktry"]).quicktry }["005-q1-01"], [2, 2, 1, 250, "11"]);
  assert.ok(c.s.getItem(`${QUICK_TRY_HISTORY}:backup`));

  // Review-mode clearance (attempts=1, correct=0, lastCorrect=true, history="0") preserves lastCorrect=true over cloud sync
  const d = device(cloud);
  d.s.setItem(
    QUICK_TRY_HISTORY,
    JSON.stringify({
      schemaVersion: 1,
      items: {
        "005-q1-02": {
          attempts: 1,
          correct: 0,
          lastCorrect: true,
          wrong: false,
          lastAnsweredAt: 300,
          history: "0",
        },
      },
    }),
  );
  assert.deepEqual({ ...capture(d.s, ["quicktry"]).quicktry }["005-q1-02"], [1, 0, 1, 300, "0"]);
  const planD = await d.run();
  await d.run({ choice: { quicktry: "count-cloud" }, view: planD.view });
  const e = device(cloud);
  await e.run();
  const syncedE = JSON.parse(e.s.getItem(QUICK_TRY_HISTORY));
  assert.equal(syncedE.items["005-q1-02"].attempts, 1);
  assert.equal(syncedE.items["005-q1-02"].correct, 0);
  assert.equal(syncedE.items["005-q1-02"].lastCorrect, true);
  assert.equal(syncedE.items["005-q1-02"].wrong, false);

  c.s.setItem("info1LearningLastChoice:v1", JSON.stringify({ q1: "q1__choice_A" }));
  clearDevice(c.s, "test");
  assert.equal(c.s.getItem(QUICK_TRY_HISTORY), null);
  assert.equal(c.s.getItem(`${QUICK_TRY_HISTORY}:backup`), null);
  assert.equal(c.s.getItem("info1LearningLastChoice:v1"), null);
});

test("choices group syncs last selected choices across devices, migrates legacy strings, and resolves conflicts by timestamp/mode", async () => {
  const { QUIZ_LAST_CHOICE } = await import("../assets/transfer/local.mjs");
  const cloud = new Remote();

  // Device A has legacy string value for q1 (timestamp falls back to learning record) and tuple for q2.
  const a = device(cloud);
  a.s.setItem(
    QUIZ,
    JSON.stringify({
      v: 1,
      d: ["20261231"],
      q: {
        q1: [1, 0, 0, 1000, "0", 0],
        q2: [1, 0, 0, 2000, "0", 0],
      },
    }),
  );
  a.s.setItem(
    QUIZ_LAST_CHOICE,
    JSON.stringify({
      q1: "q1__choice_B",
      q2: ["q2__choice_C", 2000],
    }),
  );
  const resA = await a.run();
  assert.equal(resA.status, "synced");

  // Device B starts empty and receives both learning records and choices.
  const b = device(cloud);
  const resB = await b.run();
  assert.equal(resB.status, "synced");
  assert.deepEqual(JSON.parse(b.s.getItem(QUIZ_LAST_CHOICE)), {
    q1: ["q1__choice_B", 1000],
    q2: ["q2__choice_C", 2000],
  });

  // Device B answers q1 again with a newer timestamp; sync propagates the newer choice back to Device A.
  b.s.setItem(
    QUIZ_LAST_CHOICE,
    JSON.stringify({
      q1: ["q1__choice_D", 5000],
      q2: ["q2__choice_C", 2000],
    }),
  );
  b.s.setItem(
    "atlas-transfer:dirty:test:choices:q1",
    JSON.stringify({ action: "put", at: 5000 }),
  );
  assert.equal((await b.run()).status, "synced");

  assert.equal((await a.run({ force: true })).status, "synced");
  assert.deepEqual(JSON.parse(a.s.getItem(QUIZ_LAST_CHOICE)), {
    q1: ["q1__choice_D", 5000],
    q2: ["q2__choice_C", 2000],
  });

  // Device C joins with an older conflicting choice for q1 and a brand-new choice for q3.
  const c = device(cloud);
  c.s.setItem(
    QUIZ,
    JSON.stringify({
      v: 1,
      d: ["20261231"],
      q: {
        q1: [1, 0, 0, 1500, "0", 0],
        q3: [1, 0, 0, 3000, "0", 0],
      },
    }),
  );
  c.s.setItem(
    QUIZ_LAST_CHOICE,
    JSON.stringify({
      q1: ["q1__choice_OLD", 1500],
      q3: ["q3__choice_A", 3000],
    }),
  );
  const planC = await c.run();
  assert.equal(planC.status, "choice");
  await c.run({ choice: {}, view: planC.view });
  assert.deepEqual(JSON.parse(c.s.getItem(QUIZ_LAST_CHOICE)), {
    q1: ["q1__choice_D", 5000],
    q2: ["q2__choice_C", 2000],
    q3: ["q3__choice_A", 3000],
  });

  // Verify merge modes for choices align with learning history merge modes.
  assert.deepEqual(
    (await mergeGroup("choices", { q1: ["local", 100] }, { q1: ["cloud", 200] }, { initial: true, mode: "cloud-first" })).q1,
    ["local", 100],
  );
  assert.deepEqual(
    (await mergeGroup("choices", { q1: ["local", 300] }, { q1: ["cloud", 200] }, { initial: true, mode: "device-first" })).q1,
    ["cloud", 200],
  );
  assert.deepEqual(
    (await mergeGroup("choices", { q1: ["local", 300] }, { q1: ["cloud", 200] }, { initial: true, mode: "history-cloud" })).q1,
    ["cloud", 200],
  );
});


