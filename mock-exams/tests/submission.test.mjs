import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  createAttempt,
  submit,
  resume,
  pause,
  createReviewSnapshot,
  restoreAttempt,
  AttemptStore,
} from "../engine/attempt.mjs";
import { sendUnsentUnits } from "../engine/submission.mjs";
import { fetchStats, loadResultStats, preloadResultStats, recordBody } from "../engine/stats.mjs";
import { calculateStats, grade } from "../engine/scoring.mjs";
export const exam = JSON.parse(
  readFileSync(new URL("../exams/001/1/exam.json", import.meta.url)),
);
export function memoryStore() {
  const data = new Map();
  const storage = {
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i],
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
  };
  return { store: new AttemptStore(storage), data, storage };
}
const ok = (count) => Response.json({ updated_count: count });
const graded = (answers = {}) => {
  const a = createAttempt(exam, "untimed");
  a.answers = answers;
  submit(exam, a);
  return a;
};

test("RPC contract: integer version, exact field names, items envelope and input limits", async () => {
  const a = graded({ "q1-ア": "0", "q2a-イ": "1" }),
    units = a.result.units.filter((u) => u.answered);
  assert.deepEqual(recordBody(exam, units), {
    p_exam_id: "001",
    p_exam_version: 1,
    p_results: [
      {
        section_id: "q1",
        scoring_id: "q1-01",
        answer: "0",
        earned_points: 2,
        max_points: 2,
      },
      {
        section_id: "q2a",
        scoring_id: "q2a-02",
        answer: "1|_",
        earned_points: 0,
        max_points: 3,
      },
    ],
  });
  const rows = await fetchStats(exam, async (url, req) => {
    assert.ok(url.endsWith("/get_mock_exam_stats"));
    assert.equal(JSON.parse(req.body).p_exam_version, 1);
    return Response.json({ items: [] });
  });
  assert.deepEqual(rows, []);
  await assert.rejects(fetchStats(exam, async () => Response.json([])));
  assert.throws(() => recordBody({ ...exam, version: "1.0.0" }, units));
  assert.throws(() => recordBody(exam, [{ ...units[0], answerKey: "AB" }]));
  assert.throws(() => recordBody(exam, [{ ...units[0], points: 2.001 }]));
  assert.throws(() => recordBody(exam, [units[0], units[0]]));
});

test("first answered units only; partial mark stays frozen; resume and review never resend", async () => {
  const { store, data } = memoryStore(),
    bodies = [],
    a = graded({ "q1-ア": "1", "q2a-イ": "1" });
  store.save(a);
  const request = async (_url, req) => {
    const body = JSON.parse(req.body);
    bodies.push(body);
    for (const raw of data.values())
      for (const u of body.p_results)
        assert.equal(
          JSON.parse(raw).statsDelivery[u.scoring_id].state,
          "sending",
        );
    return ok(body.p_results.length);
  };
  assert.equal((await sendUnsentUnits(exam, a, store, { request })).count, 2);
  resume(a);
  a.answers = { "q1-ア": "0", "q2a-イ": "1", "q2a-ウ": "5", "q1-イ": "3" };
  submit(exam, a);
  store.save(a);
  await sendUnsentUnits(exam, a, store, { request });
  assert.deepEqual(
    bodies[1].p_results.map((x) => x.scoring_id),
    ["q1-02"],
  );
  assert.equal(a.result.units.find((x) => x.id === "q2a-02").points, 3);
  const reviewed = createReviewSnapshot(a);
  assert.equal(reviewed.answers["q1-ア"], a.gradedAnswers["q1-ア"]);
  assert.ok(Object.isFrozen(reviewed.answers));
  await sendUnsentUnits(exam, a, store, { source: "review", request });
  assert.equal(bodies.length, 2);
  const reloaded = restoreAttempt(exam, store.load(a.id));
  await sendUnsentUnits(exam, reloaded, store, { request });
  assert.equal(bodies.length, 2);
  const retry = graded({ "q1-ア": "0" });
  store.save(retry);
  await sendUnsentUnits(exam, retry, store, { request });
  assert.equal(bodies.length, 3);
  assert.notEqual(a.id, retry.id);
});

test("blank units and ungraded interruption never call RPC", async () => {
  const { store } = memoryStore();
  let calls = 0;
  const request = async () => {
    calls++;
    return ok(0);
  };
  const blank = graded();
  store.save(blank);
  await sendUnsentUnits(exam, blank, store, { request });
  const active = createAttempt(exam, "untimed");
  active.answers = { "q1-ア": "0" };
  pause(active);
  store.save(active);
  await sendUnsentUnits(exam, active, store, { request });
  assert.equal(calls, 0);
});

test("lost response is unknown and never retried after reload, backup recovery or older import", async () => {
  const { store, data } = memoryStore(),
    a = graded({ "q1-ア": "0" }),
    old = structuredClone(a);
  store.save(a);
  let calls = 0;
  await sendUnsentUnits(exam, a, store, {
    request: async () => {
      calls++;
      throw Error("response lost after commit");
    },
  });
  assert.equal(a.statsDelivery["q1-01"].state, "unknown");
  old.updatedAt = Date.now() + 100;
  store.save(old);
  assert.equal(old.statsDelivery["q1-01"].state, "unknown");
  const key = [...data.keys()].find((k) => !k.endsWith(":backup"));
  data.set(key, "corrupted");
  const copy = restoreAttempt(exam, store.load(a.id));
  await sendUnsentUnits(exam, copy, store, {
    request: async () => {
      calls++;
      return ok(1);
    },
  });
  assert.equal(calls, 1);
  assert.equal(store.list()[0].statsDelivery["q1-01"].state, "unknown");
});

test("unloading during send recovers sending as unknown; failures keep personal grade", async () => {
  for (const request of [
    async () => new Response("", { status: 500 }),
    async () => Response.json({ updated_count: 0 }),
    async () => new Response("broken"),
  ]) {
    const { store } = memoryStore(),
      a = graded({ "q1-ア": "0" });
    store.save(a);
    await sendUnsentUnits(exam, a, store, { request });
    assert.equal(store.load(a.id).statsDelivery["q1-01"].state, "unknown");
    assert.equal(store.load(a.id).result.points, 2);
  }
  const { store } = memoryStore(),
    a = graded({ "q1-ア": "0" });
  a.statsDelivery = { "q1-01": { state: "sending", attemptedAt: 1 } };
  store.save(a);
  assert.equal(
    restoreAttempt(exam, store.load(a.id)).statsDelivery["q1-01"].state,
    "unknown",
  );
});

test("storage failure blocks network; lost local acknowledgement retains durable sending fence", async () => {
  const { store, storage } = memoryStore(),
    a = graded({ "q1-ア": "0" });
  store.save(a);
  let calls = 0;
  const save = storage.setItem;
  storage.setItem = () => {
    throw Error("quota");
  };
  assert.equal(
    (
      await sendUnsentUnits(exam, a, store, {
        request: async () => {
          calls++;
          return ok(1);
        },
      })
    ).status,
    "storage-error",
  );
  assert.equal(calls, 0);
  assert.equal(store.load(a.id).result.points, 2);
  storage.setItem = save;
  const b = graded({ "q1-ア": "0" });
  store.save(b);
  await sendUnsentUnits(exam, b, store, {
    request: async () => {
      storage.setItem = () => {
        throw Error("quota after commit");
      };
      return ok(1);
    },
  });
  assert.equal(
    restoreAttempt(exam, store.load(b.id)).statsDelivery["q1-01"].state,
    "unknown",
  );
});

test("overlapping grades serialize new units, late replies preserve latest personal result", async () => {
  const { store } = memoryStore(),
    a = graded({ "q1-ア": "1" });
  store.save(a);
  let release;
  const waiting = new Promise((r) => (release = r)),
    bodies = [];
  const request = async (_url, req) => {
    const body = JSON.parse(req.body);
    bodies.push(body);
    if (bodies.length === 1) await waiting;
    return ok(body.p_results.length);
  };
  const first = sendUnsentUnits(exam, a, store, { request });
  resume(a);
  a.answers = { "q1-ア": "0", "q1-イ": "3" };
  submit(exam, a);
  store.save(a);
  const second = sendUnsentUnits(exam, a, store, { request });
  release();
  await Promise.all([first, second]);
  assert.equal(bodies.length, 2);
  assert.deepEqual(
    bodies[1].p_results.map((x) => x.scoring_id),
    ["q1-02"],
  );
  assert.equal(store.load(a.id).result.points, a.result.points);
  const stale = structuredClone(a);
  stale.statsDelivery = {};
  await sendUnsentUnits(exam, stale, store, { request });
  assert.equal(bodies.length, 2);
});

test("different denominators use per-unit averages; missing data never becomes zero", () => {
  const rows = exam.scoring.map((u, i) => ({
    scoring_id: u.id,
    answered_count: i === 0 ? 100 : 2,
    correct_count: i === 0 ? 50 : 1,
    points_sum: ((i === 0 ? 100 : 2) * u.maxPoints) / 2,
  }));
  const s = calculateStats(exam, rows);
  assert.equal(s.total.points, 50);
  assert.equal(s.total.rate, 0.5);
  assert.equal(s.sections.q1.points, 10);
  assert.equal(s.sections.q2a.points, 7.5);
  assert.equal(s.units[0].average, 1);
  assert.equal(s.units[0].averageRate, 0.5);
  const missing = calculateStats(exam, rows.slice(1));
  assert.equal(missing.units[0].average, null);
  assert.equal(missing.sections.q1.points, null);
  assert.equal(missing.total.points, null);
  assert.equal(missing.sections.q2a.rate, 0.5);
  const zero = calculateStats(exam, [
    { scoring_id: "q1-01", answered_count: 0, correct_count: 0, points_sum: 0 },
  ]);
  assert.equal(zero.units[0].fullRate, null);
});

test("old development history version migrates to integer without losing answers", () => {
  const a = graded({ "q1-ア": "0" });
  a.examVersion = "1.0.0";
  const restored = restoreAttempt(exam, a);
  assert.equal(restored.examVersion, 1);
  assert.equal(restored.result.points, 2);
  assert.equal(restored.id, a.id);
});

test("discarded attempts lose personal answers and cannot be revived by late sends or imports", async () => {
  const { store } = memoryStore(),
    a = graded({ "q1-ア": "0" });
  store.save(a);
  const old = structuredClone(a);
  await sendUnsentUnits(exam, a, store, { request: async () => ok(1) });
  store.discard(a.id);
  assert.equal(store.list().length, 0);
  assert.equal(store.load(a.id).result, null);
  assert.deepEqual(store.load(a.id).answers, {});
  store.save(old);
  assert.equal(store.list().length, 0);
  assert.equal(store.load(a.id).result, null);
  let requests = 0;
  await sendUnsentUnits(exam, old, store, {
    request: async () => {
      requests++;
      return ok(1);
    },
  });
  assert.equal(requests, 0);
});

test("Sites sample histories preserve grades, never submit, and stay deleted", async () => {
  const { seedPreviewHistory } = await import("../engine/preview-history.mjs");
  const { store } = memoryStore();
  const previousLocation = globalThis.location;
  globalThis.location = new URL("https://preview.example/mock-exams/");
  let reads = 0,
    writes = 0;
  const request = async () => {
    reads++;
    return Response.json(exam);
  };
  const catalog = [
    { id: "001", version: 1, manifest: "exams/001/1/exam.json" },
  ];
  try {
    await seedPreviewHistory(catalog, store, request, Date.now());
    const samples = store.list();
    assert.equal(samples.length, 6);
    assert.equal(
      new Set(
        samples.filter((a) => a.mode === "untimed").map((a) => a.result.points),
      ).size,
      3,
    );
    for (const raw of samples) {
      const a = restoreAttempt(exam, raw);
      assert.equal(a.isSample, true);
      assert.equal(a.result.points, raw.result.points);
      assert.equal(a.gradingKind, raw.gradingKind);
      resume(a);
      a.answers[
        exam.fields.find((f) => a.sectionIds.includes(f.sectionId)).id
      ] = "0";
      submit(exam, a);
      store.save(a);
      assert.equal(
        (
          await sendUnsentUnits(exam, a, store, {
            request: async () => {
              writes++;
              return ok(1);
            },
          })
        ).status,
        "skipped",
      );
    }
    store.discard(samples[0].id);
    await seedPreviewHistory(catalog, store, request, Date.now());
    assert.equal(store.list().length, 5);
    assert.equal(reads, 1);
    assert.equal(writes, 0);
    const stale = structuredClone(samples[1]);
    delete stale.isSample;
    store.save(stale);
    assert.equal(store.load(stale.id).isSample, true);
  } finally {
    globalThis.location = previousLocation;
  }
});

test("result statistics share one static JSON read across editions for 12 hours and add only confirmed units", async () => {
  const { store, storage } = memoryStore();
  const a = graded({ "q1-ア": "0" });
  store.save(a);
  const batch1Time = Date.parse("2026-12-24T00:00:00.000Z");
  const batch2Time = Date.parse("2026-12-24T12:00:00.000Z");
  let time = batch1Time + 60000;
  let reads = 0;
  let activePayload = {
    generatedAt: new Date(batch1Time).toISOString(),
    exams: {
      "001:1": [],
      "001:2": [{ scoring_id: "q1-01", section_id: "q1", answered_count: 5, correct_count: 2, points_sum: 4 }],
    },
  };
  const now = () => time;
  const read = async (url, init) => {
    reads++;
    assert.ok(url.endsWith("/data/mock-exam-stats.json"));
    assert.equal(init.method, "GET");
    return Response.json(activePayload);
  };
  const load = (delivery, edition = exam) => loadResultStats(edition, delivery, storage, read, now);
  await Promise.all([load(), load()]);
  assert.equal(reads, 1);

  // Reading another edition within 12 hours reuses the single cached snapshot.
  const v2Rows = await load(null, { ...exam, version: 2 });
  assert.equal(v2Rows[0].answered_count, 5);
  assert.equal(reads, 1);

  time = batch1Time + 12 * 3600000; // still < 12h since savedAt (batch1Time + 60000)
  const send = () => sendUnsentUnits(exam, a, store, { request: async () => ok(1), now });
  const rows = await load(send());
  assert.deepEqual(rows, [{ scoring_id: "q1-01", section_id: "q1", answered_count: 1, correct_count: 1, points_sum: 2 }]);
  assert.deepEqual(await load(send()), rows);
  assert.deepEqual(await load({ status: "unknown", count: 1 }), rows);
  assert.equal(reads, 1);

  // Expire cache (savedAt + 12h): same generatedAt preserves local votes.
  time = batch1Time + 60000 + 12 * 3600000;
  let stale;
  const sameBatch = await loadResultStats(exam, null, storage, read, now, (previous) => { stale = previous; });
  assert.deepEqual(stale, rows);
  assert.deepEqual(sameBatch, rows);
  assert.equal(reads, 2);

  // Expire again with a newer generatedAt: replaces local counts with fresh batch.
  time += 12 * 3600000;
  activePayload = {
    generatedAt: new Date(batch2Time).toISOString(),
    exams: {
      "001:1": [{ scoring_id: "q1-01", section_id: "q1", answered_count: 3, correct_count: 2, points_sum: 4 }],
    },
  };
  const updated = await load(null);
  assert.deepEqual(updated, [{ scoring_id: "q1-01", section_id: "q1", answered_count: 3, correct_count: 2, points_sum: 4 }]);
  assert.equal(reads, 3);
});

test("a cold result cache applies confirmed additions only when the fetched batch predates submission", async () => {
  const { store: s1, storage: st1 } = memoryStore();
  const a1 = graded({ "q1-ア": "0" });
  s1.save(a1);
  const events = [];
  const t1 = Date.parse("2026-12-24T01:00:00.000Z");
  const delivery1 = sendUnsentUnits(exam, a1, s1, {
    now: () => t1,
    request: async () => {
      events.push("send");
      return ok(1);
    },
  });
  const rows1 = await loadResultStats(exam, delivery1, st1, async () => {
    events.push("read");
    return Response.json({
      generatedAt: "2026-12-24T00:00:00.000Z",
      exams: { "001:1": [{ scoring_id: "q1-01", section_id: "q1", answered_count: 1, correct_count: 0, points_sum: 0 }] },
    });
  }, () => t1);
  assert.deepEqual(events, ["send", "read"]);
  assert.equal(rows1[0].answered_count, 2);
  assert.equal(rows1[0].correct_count, 1);

  // If the fetched batch was generated AFTER attemptedAt, never double-count.
  const { store: s2, storage: st2 } = memoryStore();
  const a2 = graded({ "q1-ア": "0" });
  s2.save(a2);
  const delivery2 = sendUnsentUnits(exam, a2, s2, {
    now: () => t1,
    request: async () => ok(1),
  });
  const rows2 = await loadResultStats(exam, delivery2, st2, async () =>
    Response.json({
      generatedAt: "2026-12-24T02:00:00.000Z",
      exams: { "001:1": [{ scoring_id: "q1-01", section_id: "q1", answered_count: 1, correct_count: 1, points_sum: 2 }] },
    }),
  () => t1);
  assert.equal(rows2[0].answered_count, 1);
});

test("preloadResultStats warms the shared snapshot with low priority, respects saveData, shares concurrent reads, and preserves local votes on same batch", async () => {
  const { store, storage } = memoryStore();
  const a = graded({ "q1-ア": "0" });
  store.save(a);
  const batchTime = Date.parse("2026-12-24T00:00:00.000Z");
  let time = batchTime + 60000;
  const now = () => time;
  const calls = [];
  const payload = {
    generatedAt: new Date(batchTime).toISOString(),
    exams: {
      "001:1": [{ scoring_id: "q1-01", section_id: "q1", answered_count: 2, correct_count: 1, points_sum: 2 }],
    },
  };
  const request = async (url, init) => {
    calls.push({ url, method: init.method, cache: init.cache, priority: init.priority });
    return Response.json(payload);
  };

  // Preload while solving fetches once with low priority.
  await preloadResultStats(storage, request, now);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith("/data/mock-exam-stats.json"));
  assert.equal(calls[0].method, "GET");
  assert.equal(calls[0].priority, "low");

  // Grading uses the warmed snapshot with 0 extra fetches and adds confirmed units immediately.
  const delivery = sendUnsentUnits(exam, a, store, { now, request: async () => ok(1) });
  const rows = await loadResultStats(exam, delivery, storage, request, now);
  assert.equal(calls.length, 1);
  assert.equal(rows[0].answered_count, 3);
  assert.equal(rows[0].correct_count, 2);

  // Revalidating after 12h with the same generatedAt preserves local votes.
  time += 12 * 3600000;
  await preloadResultStats(storage, request, now);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].cache, "no-cache");
  const afterSameBatch = await loadResultStats(exam, null, storage, request, now);
  assert.equal(calls.length, 2);
  assert.equal(afterSameBatch[0].answered_count, 3);

  // Failure during preload returns null silently and does not break later loadResultStats.
  time += 12 * 3600000;
  const failed = await preloadResultStats(storage, async () => Response.error(), now);
  assert.equal(failed, null);
  assert.equal((await loadResultStats(exam, null, storage, request, now))[0].answered_count, 3);

  // Concurrent preload + loadResultStats on a cold cache share one single GET request.
  const { storage: coldStorage } = memoryStore();
  let concurrentReads = 0;
  const slowRequest = async () => {
    concurrentReads++;
    await new Promise((r) => setTimeout(r, 10));
    return Response.json(payload);
  };
  const [, loadedRows] = await Promise.all([
    preloadResultStats(coldStorage, slowRequest, now),
    loadResultStats(exam, null, coldStorage, slowRequest, now),
  ]);
  assert.equal(concurrentReads, 1);
  assert.equal(loadedRows[0].answered_count, 2);

  // saveData skips preload completely.
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let saveDataReads = 0;
  try {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { connection: { saveData: true } },
    });
    const { storage: sdStorage } = memoryStore();
    const skipped = await preloadResultStats(sdStorage, async () => {
      saveDataReads++;
      return Response.json(payload);
    }, now);
    assert.equal(skipped, null);
    assert.equal(saveDataReads, 0);
  } finally {
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
  }
});

