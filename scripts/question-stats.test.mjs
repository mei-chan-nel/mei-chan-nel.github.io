import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { normalizeQuestionStats } from "./fetch_question_stats.mjs";
import { collectCatalogEditions, normalizeMockExamStats } from "./fetch_mock_exam_stats.mjs";
import { STATS_AGE, applySubmittedAnswers, readQuestionStats } from "../assets/question-stats.mjs";
import { warmStudyData } from "../assets/study-data.mjs";

function createFakeIndexedDB() {
  const stores = new Map();
  let version = 0;

  function makeRequest(execute) {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
    queueMicrotask(() => {
      try {
        req.result = execute();
        req.onsuccess?.({ target: req });
      } catch (err) {
        req.error = err;
        req.onerror?.({ target: req });
      }
    });
    return req;
  }

  function makeDb() {
    return {
      objectStoreNames: { contains: name => stores.has(name) },
      createObjectStore(name) {
        const map = new Map();
        stores.set(name, map);
        return map;
      },
      deleteObjectStore(name) {
        stores.delete(name);
      },
      transaction(storeName) {
        const map = stores.get(storeName);
        const tx = { error: null, oncomplete: null, onabort: null };
        const store = {
          get: key => makeRequest(() => structuredClone(map.get(key))),
          put: value => makeRequest(() => {
            map.set(value.id, structuredClone(value));
            return value.id;
          }),
        };
        tx.objectStore = () => store;
        queueMicrotask(() => queueMicrotask(() => tx.oncomplete?.()));
        return tx;
      },
      close() {},
    };
  }

  return {
    open(_name, requestedVersion) {
      const req = { result: undefined, error: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        const db = makeDb();
        req.result = db;
        if (requestedVersion > version) {
          version = requestedVersion;
          req.onupgradeneeded?.({ target: req });
        }
        req.onsuccess?.({ target: req });
      });
      return req;
    },
    dump(storeName) {
      return stores.get(storeName);
    },
  };
}

test("normalizeQuestionStats strips unused metadata, sorts keys, and validates counts", () => {
  const output = normalizeQuestionStats(
    {
      questions: {
        q_b: {
          attempts: 5,
          correct: 3,
          choices: { c2: 2, c1: 3 },
          updated_at: "2026-12-22T00:00:00+09:00",
          reports: { out_of_scope: 1 },
        },
        q_a: {
          attempts: 0,
          correct: 0,
          updated_at: "2026-12-22T00:00:00+09:00",
        },
      },
    },
    { generatedAt: "2026-12-24T00:00:00.000Z", minCount: 2 },
  );

  assert.equal(output.generatedAt, "2026-12-24T00:00:00.000Z");
  assert.deepEqual(Object.keys(output.questions), ["q_a", "q_b"]);
  assert.deepEqual(output.questions.q_a, { attempts: 0, correct: 0 });
  assert.deepEqual(output.questions.q_b, { attempts: 5, correct: 3, choices: { c1: 3, c2: 2 } });
  assert.deepEqual(Object.keys(output.questions.q_b.choices), ["c1", "c2"]);

  assert.throws(() => normalizeQuestionStats({ questions: {} }, { minCount: 1 }));
  assert.throws(() => normalizeQuestionStats({ questions: [] }));
  assert.throws(() => normalizeQuestionStats({ questions: { q_1: { attempts: 2, correct: 3 } } }));
  assert.throws(() => normalizeQuestionStats({ questions: { q_1: { attempts: 2, correct: 1, choices: { c1: 3 } } } }));
});

test("question-stats caches static snapshot for 12h, preserves local votes on same batch, and refreshes on newer batch", async () => {
  const originalIndexedDB = globalThis.indexedDB;
  const originalNow = Date.now;
  let now = Date.parse("2026-12-24T01:00:00.000Z");
  globalThis.indexedDB = createFakeIndexedDB();
  Date.now = () => now;

  try {
    assert.equal(STATS_AGE, 12 * 60 * 60 * 1000);

    const calls = [];
    const batch1 = {
      generatedAt: "2026-12-24T00:00:00.000Z",
      questions: {
        a: { attempts: 4, correct: 2, choices: { x: 2, y: 2 } },
      },
    };
    const fetchBatch = payload => async (url, init) => {
      calls.push({ url, method: init.method, cache: init.cache });
      return Response.json(payload);
    };

    const first = await readQuestionStats(["a", "b"], { fetchImpl: fetchBatch(batch1) });
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.endsWith("/data/question-stats.json"));
    assert.equal(calls[0].method, "GET");
    assert.equal(calls[0].cache, "default");
    assert.equal(first.complete, true);
    assert.deepEqual(first.records.get("a"), { attempts: 4, correct: 2, choices: { x: 2, y: 2 } });
    assert.deepEqual(first.records.get("b"), { attempts: 0, correct: 0 });
    assert.equal(first.expiresAt, now + STATS_AGE);

    // Subsequent read including previously unseen ID "c" uses the cached snapshot with 0 fetches.
    now += 60 * 60 * 1000;
    const second = await readQuestionStats(["a", "b", "c"], { fetchImpl: fetchBatch(batch1) });
    assert.equal(calls.length, 1);
    assert.deepEqual(second.records.get("c"), { attempts: 0, correct: 0 });

    // Local votes increment both existing and previously 0-attempt questions without moving savedAt.
    const savedAtBeforeVote = first.savedAt;
    await applySubmittedAnswers(
      [
        { questionId: "a", selectedChoiceId: "x", isCorrect: true },
        { questionId: "b", selectedChoiceId: "z", isCorrect: false },
      ],
      now,
    );
    const afterVote = await readQuestionStats(["a", "b"], { fetchImpl: fetchBatch(batch1) });
    assert.equal(calls.length, 1);
    assert.equal(afterVote.savedAt, savedAtBeforeVote);
    assert.deepEqual(afterVote.records.get("a"), { attempts: 5, correct: 3, choices: { x: 3, y: 2 } });
    assert.deepEqual(afterVote.records.get("b"), { attempts: 1, correct: 0, choices: { z: 1 } });

    // Advance past 12h: revalidation with the SAME generatedAt keeps local votes and advances savedAt.
    now = savedAtBeforeVote + STATS_AGE;
    let cachedSeen;
    const sameBatch = await readQuestionStats(["a", "b"], {
      fetchImpl: fetchBatch(batch1),
      onCached: rows => { cachedSeen = rows; },
    });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].cache, "no-cache");
    assert.equal(cachedSeen.get("a").attempts, 5);
    assert.equal(sameBatch.savedAt, now);
    assert.equal(sameBatch.records.get("a").attempts, 5);
    assert.equal(sameBatch.records.get("b").choices.z, 1);

    // Failed partial refresh preserves the previous snapshot and returns complete: false.
    now += STATS_AGE;
    const failed = await readQuestionStats(["a"], {
      partial: true,
      fetchImpl: async () => Response.error(),
    });
    assert.equal(failed.complete, false);
    assert.equal(failed.records.get("a").attempts, 5);

    // Newer generatedAt replaces local snapshot with the server batch counts.
    const batch2 = {
      generatedAt: "2026-12-25T00:00:00.000Z",
      questions: {
        a: { attempts: 10, correct: 7, choices: { x: 7, y: 3 } },
      },
    };
    const refreshed = await readQuestionStats(["a", "b"], { fetchImpl: fetchBatch(batch2) });
    assert.equal(refreshed.complete, true);
    assert.deepEqual(refreshed.records.get("a"), { attempts: 10, correct: 7, choices: { x: 7, y: 3 } });
    assert.deepEqual(refreshed.records.get("b"), { attempts: 0, correct: 0 });
  } finally {
    globalThis.indexedDB = originalIndexedDB;
    Date.now = originalNow;
  }
});

test("warmStudyData returns immediately without fetching when navigator.connection.saveData is true", async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const originalFetch = globalThis.fetch;
  let fetches = 0;
  try {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { onLine: true, connection: { saveData: true, effectiveType: "4g" } },
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { visibilityState: "visible" },
    });
    globalThis.fetch = async () => {
      fetches++;
      throw new Error("Should not fetch in saveData mode");
    };
    await warmStudyData();
    assert.equal(fetches, 0);
  } finally {
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else delete globalThis.document;
    globalThis.fetch = originalFetch;
  }
});

test("home-icons sprite uses WebP and no PNG references remain in stylesheets", async () => {
  assert.equal(existsSync(new URL("../assets/home-icons.webp", import.meta.url)), true);
  assert.equal(existsSync(new URL("../assets/home-icons.png", import.meta.url)), false);
  for (const rel of ["../assets/home.css", "../assets/atlas-reader.css"]) {
    const css = await readFile(new URL(rel, import.meta.url), "utf8");
    assert.ok(css.includes("./home-icons.webp"), `${rel} must reference ./home-icons.webp`);
    assert.ok(!css.includes("home-icons.png"), `${rel} must not reference home-icons.png`);
  }
});

test("collectCatalogEditions and normalizeMockExamStats validate editions, strip extra fields, and sort rows", () => {
  const editions = collectCatalogEditions([
    { id: "001", version: 2, versions: [{ version: 1 }] },
    { id: "002", version: 1 },
    { id: "001", version: 2 },
  ]);
  assert.deepEqual(editions.map((e) => e.key), ["001:1", "001:2", "002:1"]);

  const normalized = normalizeMockExamStats(
    {
      "002:1": [],
      "001:1": [
        { section_id: "q2a", scoring_id: "q2a-01", answered_count: 3, correct_count: 1, points_sum: 3, extra: "drop" },
        { section_id: "q1", scoring_id: "q1-01", answered_count: 2, correct_count: 2, points_sum: 4 },
      ],
    },
    { generatedAt: "2026-12-24T00:00:00.000Z", expectedKeys: ["001:1", "002:1"] },
  );
  assert.deepEqual(Object.keys(normalized.exams), ["001:1", "002:1"]);
  assert.deepEqual(normalized.exams["001:1"], [
    { section_id: "q1", scoring_id: "q1-01", answered_count: 2, correct_count: 2, points_sum: 4 },
    { section_id: "q2a", scoring_id: "q2a-01", answered_count: 3, correct_count: 1, points_sum: 3 },
  ]);

  assert.throws(() => normalizeMockExamStats({}, { expectedKeys: ["001:1"] }));
  assert.throws(() => normalizeMockExamStats({ "001:1": [{ section_id: "q1", scoring_id: "q1-01", answered_count: 1, correct_count: 2, points_sum: 0 }] }));
  assert.throws(() => normalizeMockExamStats({ "001:1": [{ section_id: "q1", scoring_id: "q1-01", answered_count: 0, correct_count: 0, points_sum: 1 }] }));
  assert.throws(() =>
    normalizeMockExamStats({
      "001:1": [
        { section_id: "q1", scoring_id: "q1-01", answered_count: 1, correct_count: 1, points_sum: 2 },
        { section_id: "q1", scoring_id: "q1-01", answered_count: 1, correct_count: 1, points_sum: 2 },
      ],
    }),
  );
});

