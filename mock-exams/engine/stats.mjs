export const statsConfig = {
  url: "https://yygezzpowsvpzarqdtls.supabase.co",
  publishableKey: "sb_publishable_rQmX7MCx_8W3nz-xWXQBpA_CHzdRQSk",
};
export function validateExamIdentity(exam) {
  if (
    typeof exam.id !== "string" ||
    !/^[A-Za-z0-9_-]{1,100}$/.test(exam.id) ||
    !Number.isInteger(exam.version) ||
    exam.version < 1 ||
    exam.version > 2147483647
  )
    throw Error("模試IDまたは整数の問題版が不正です");
}
export function recordBody(exam, units) {
  validateExamIdentity(exam);
  const ids = new Set();
  if (units.length > 100)
    throw Error("統計に送信する採点単位が100件を超えています");
  const p_results = units.map((u) => {
    const def = exam.scoring.find((x) => x.id === u.id);
    if (
      !def ||
      ids.has(u.id) ||
      !/^[A-Za-z0-9_-]{1,100}$/.test(u.id) ||
      !["q1", "q2a", "q2b", "q3", "q4"].includes(u.sectionId) ||
      def.sectionId !== u.sectionId ||
      !u.answered ||
      typeof u.answerKey !== "string" ||
      !u.answerKey.replace(/[|_]/g, "") ||
      !/^[0-9A-F_]([|][0-9A-F_])*$/.test(u.answerKey) ||
      u.answerKey.length > 127 ||
      !Number.isFinite(u.points) ||
      u.points < 0 ||
      u.points > def.maxPoints ||
      u.maxPoints !== def.maxPoints ||
      def.maxPoints <= 0 ||
      def.maxPoints > 100 ||
      Math.round(u.points * 100) / 100 !== u.points ||
      Math.round(def.maxPoints * 100) / 100 !== def.maxPoints
    )
      throw Error("統計に送信する採点単位が不正です");
    ids.add(u.id);
    return {
      section_id: u.sectionId,
      scoring_id: u.id,
      answer: u.answerKey,
      earned_points: u.points,
      max_points: def.maxPoints,
    };
  });
  return { p_exam_id: exam.id, p_exam_version: exam.version, p_results };
}
export function rpcOptions(body) {
  return {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: statsConfig.publishableKey,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  };
}
export async function fetchStats(exam, request = fetch) {
  validateExamIdentity(exam);
  const r = await request(
    statsConfig.url + "/rest/v1/rpc/get_mock_exam_stats",
    rpcOptions({ p_exam_id: exam.id, p_exam_version: exam.version }),
  );
  if (!r.ok) throw Error("統計を取得できませんでした");
  const body = await r.json(),
    rows = body?.items;
  return validateRows(exam, rows);
}

function validateRows(exam, rows) {
  if (!Array.isArray(rows)) throw Error("統計の応答形式が不正です");
  const seen = new Set();
  for (const row of rows) {
    const n = Number(row?.answered_count),
      correct = Number(row?.correct_count),
      points = Number(row?.points_sum);
    if (
      !row ||
      typeof row.scoring_id !== "string" ||
      seen.has(row.scoring_id) ||
      !["q1", "q2a", "q2b", "q3", "q4"].includes(row.section_id) ||
      row.answered_count == null ||
      row.correct_count == null ||
      row.points_sum == null ||
      !Number.isSafeInteger(n) ||
      n < 0 ||
      !Number.isSafeInteger(correct) ||
      correct < 0 ||
      correct > n ||
      !Number.isFinite(points) ||
      points < 0 ||
      (n === 0 && points !== 0)
    )
      throw Error("統計の値が不正です");
    seen.add(row.scoring_id);
    const unit = exam.scoring?.find((u) => u.id === row.scoring_id);
    if (unit && row.section_id !== unit.sectionId)
      throw Error("統計の大問が一致しません");
    if (unit && points > n * unit.maxPoints + 1e-9)
      throw Error("統計の得点が配点を超えています");
  }
  return rows;
}

// The diagnostic RPC and connection checks always use fetchStats directly.
// Only the results UI reuses the twice-daily static aggregate snapshot.
export const MOCK_STATS_URL = new URL("../../data/mock-exam-stats.json", import.meta.url).href;
export const MOCK_STATS_AGE = 12 * 60 * 60 * 1000;
const STORAGE_KEY = "studyAtlasMockExamStats:v1";
const NULL_STORAGE = {};
const memoryFallback = new WeakMap();
const resultQueues = new Map();

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validSnapshot(snapshot) {
  return (
    isPlainObject(snapshot) &&
    Number.isFinite(snapshot.savedAt) &&
    (snapshot.generatedAt === null || typeof snapshot.generatedAt === "string") &&
    isPlainObject(snapshot.exams)
  );
}

async function fetchStaticSnapshot(request, hasStored, now, priority = "auto") {
  const response = await request(MOCK_STATS_URL, {
    method: "GET",
    mode: "same-origin",
    cache: hasStored ? "no-cache" : "default",
    priority,
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error("統計を取得できませんでした");
  const payload = await response.json();
  if (!isPlainObject(payload?.exams)) throw Error("統計の応答形式が不正です");
  const generatedAt = typeof payload.generatedAt === "string" ? payload.generatedAt : null;
  return { savedAt: now(), generatedAt, exams: payload.exams };
}

function snapshotStore(storage) {
  const fallbackKey = storage && typeof storage === "object" ? storage : NULL_STORAGE;
  const readSnapshot = () => {
    let cached = memoryFallback.get(fallbackKey);
    try {
      const raw = storage?.getItem?.(STORAGE_KEY);
      if (raw && !cached) cached = JSON.parse(raw);
    } catch { /* The in-memory copy also works without storage. */ }
    return cached;
  };
  const writeSnapshot = (snapshot) => {
    try {
      if (!storage?.setItem) throw Error("Storage unavailable");
      storage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
      memoryFallback.delete(fallbackKey);
    } catch {
      memoryFallback.set(fallbackKey, snapshot);
    }
  };
  return { fallbackKey, readSnapshot, writeSnapshot };
}

async function withStatsLock(fallbackKey, run) {
  if (globalThis.navigator?.locks) {
    let started = false;
    try {
      return await navigator.locks.request(STORAGE_KEY, () => {
        started = true;
        return run();
      });
    } catch (error) {
      if (started) throw error;
    }
  }
  const next = (resultQueues.get(fallbackKey) ?? Promise.resolve()).then(run);
  const pending = next.catch(() => {});
  resultQueues.set(fallbackKey, pending);
  try {
    return await next;
  } finally {
    if (resultQueues.get(fallbackKey) === pending) resultQueues.delete(fallbackKey);
  }
}

function applyAdditions(rows, additions) {
  const byId = new Map(rows.map((row) => [row.scoring_id, row]));
  for (const { scoring_id, section_id, points, correct } of additions) {
    const row = byId.get(scoring_id);
    byId.set(scoring_id, {
      scoring_id,
      section_id,
      answered_count: Number(row?.answered_count ?? 0) + 1,
      correct_count: Number(row?.correct_count ?? 0) + Number(correct),
      points_sum: Math.round((Number(row?.points_sum ?? 0) + points) * 100) / 100,
    });
  }
  return [...byId.values()];
}

export async function preloadResultStats(storage, request = fetch, now = Date.now) {
  if (globalThis.navigator?.connection?.saveData) return null;
  const { fallbackKey, readSnapshot, writeSnapshot } = snapshotStore(storage);
  const initial = readSnapshot();
  if (validSnapshot(initial) && initial.savedAt <= now() && now() - initial.savedAt < MOCK_STATS_AGE) {
    return null;
  }
  try {
    return await withStatsLock(fallbackKey, async () => {
      const cached = readSnapshot();
      const hasValidCache = validSnapshot(cached) && cached.savedAt <= now();
      if (hasValidCache && now() - cached.savedAt < MOCK_STATS_AGE) return null;
      const fresh = await fetchStaticSnapshot(request, hasValidCache, now, "low");
      const sameBatch = hasValidCache && Boolean(fresh.generatedAt) && cached.generatedAt === fresh.generatedAt;
      const next = sameBatch
        ? { savedAt: fresh.savedAt, generatedAt: fresh.generatedAt, exams: cached.exams }
        : fresh;
      writeSnapshot(next);
      return next;
    });
  } catch {
    return null;
  }
}

export async function loadResultStats(exam, delivery, storage, request = fetch, now = Date.now, onCached) {
  validateExamIdentity(exam);
  const examKey = exam.id + ":" + exam.version;
  const { fallbackKey, readSnapshot, writeSnapshot } = snapshotStore(storage);
  if (onCached) {
    const previous = readSnapshot();
    if (validSnapshot(previous) && previous.savedAt <= now()) {
      try {
        onCached(validateRows(exam, previous.exams[examKey] ?? []));
      } catch { /* Ignore invalid snapshots. */ }
    }
  }
  return withStatsLock(fallbackKey, async () => {
    // Read again after delivery so another tab's updates are preserved.
    const ack = await delivery;
    const cached = readSnapshot();
    const hasValidCache = validSnapshot(cached) && cached.savedAt <= now();
    const isFresh = hasValidCache && now() - cached.savedAt < MOCK_STATS_AGE;
    const shouldApplyToBatch = (generatedAt) => {
      if (ack?.status !== "sent" || !ack.additions) return false;
      if (!generatedAt) return true;
      const genMs = Date.parse(generatedAt);
      return !Number.isFinite(genMs) || genMs <= ack.attemptedAt;
    };
    if (isFresh) {
      let rows;
      try {
        rows = validateRows(exam, cached.exams[examKey] ?? []);
      } catch {
        rows = null;
      }
      if (rows !== null) {
        if (shouldApplyToBatch(cached.generatedAt) && cached.savedAt <= ack.attemptedAt) {
          rows = applyAdditions(rows, ack.additions);
          writeSnapshot({
            savedAt: cached.savedAt,
            generatedAt: cached.generatedAt,
            exams: { ...cached.exams, [examKey]: rows },
          });
        }
        return rows;
      }
    }
    const fresh = await fetchStaticSnapshot(request, hasValidCache, now);
    const freshRows = validateRows(exam, fresh.exams[examKey] ?? []);
    const sameBatch = hasValidCache && Boolean(fresh.generatedAt) && cached.generatedAt === fresh.generatedAt;
    const exams = sameBatch ? { ...cached.exams } : { ...fresh.exams };
    let rows;
    if (sameBatch) {
      try {
        rows = validateRows(exam, exams[examKey] ?? freshRows);
      } catch {
        rows = freshRows;
      }
    } else {
      rows = freshRows;
    }
    const applyAfterFetch = sameBatch
      ? shouldApplyToBatch(fresh.generatedAt) && cached.savedAt <= ack.attemptedAt
      : shouldApplyToBatch(fresh.generatedAt);
    if (applyAfterFetch) {
      rows = applyAdditions(rows, ack.additions);
    }
    exams[examKey] = rows;
    writeSnapshot({ savedAt: fresh.savedAt, generatedAt: fresh.generatedAt, exams });
    return rows;
  });
}
