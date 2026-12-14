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
// Only the results UI reuses public aggregates, isolated by exam and edition.
const resultCache = new Map();
const resultQueues = new Map();
const maxAge = 23 * 3600000;

export async function loadResultStats(exam, delivery, storage, request = fetch, now = Date.now, onCached) {
  validateExamIdentity(exam);
  const key = "studyAtlasExamStats:v1:" + exam.id + ":" + exam.version;
  const snapshot = () => {
    let cached = resultCache.get(key);
    try {
      const raw = storage.getItem(key);
      if (raw && !cached) cached = JSON.parse(raw);
    } catch { /* The in-memory copy also works without storage. */ }
    return cached;
  };
  if (onCached) {
    const previous = snapshot();
    if (Number.isFinite(previous?.savedAt) && previous.savedAt <= now()) {
      try { onCached(validateRows(exam, previous.rows)); } catch { /* Ignore invalid snapshots. */ }
    }
  }
  const run = async () => {
    // Read again after delivery so another tab's updates are preserved.
    const ack = await delivery;
    let cached = snapshot();
    let rows;
    if (Number.isFinite(cached?.savedAt) && now() >= cached.savedAt && now() - cached.savedAt < maxAge) {
      try { rows = validateRows(exam, cached.rows); } catch { /* Replace invalid data. */ }
    }
    if (!rows) {
      rows = await fetchStats(exam, request);
      cached = { savedAt: now(), rows };
    } else if (ack?.status === "sent" && ack.additions && cached.savedAt <= ack.attemptedAt) {
      const byId = new Map(rows.map(row => [row.scoring_id, row]));
      for (const { scoring_id, section_id, points, correct } of ack.additions) {
        const row = byId.get(scoring_id);
        byId.set(scoring_id, {
          scoring_id, section_id,
          answered_count: Number(row?.answered_count ?? 0) + 1,
          correct_count: Number(row?.correct_count ?? 0) + Number(correct),
          points_sum: Math.round((Number(row?.points_sum ?? 0) + points) * 100) / 100,
        });
      }
      cached = { savedAt: cached.savedAt, rows: [...byId.values()] };
    } else {
      return rows;
    }
    try {
      storage.setItem(key, JSON.stringify(cached));
      resultCache.delete(key);
    } catch { resultCache.set(key, cached); }
    return cached.rows;
  };
  if (globalThis.navigator?.locks) {
    let started = false;
    try {
      return await navigator.locks.request(key, () => { started = true; return run(); });
    } catch (error) {
      if (started) throw error;
    }
  }
  const next = (resultQueues.get(key) ?? Promise.resolve()).then(run);
  const pending = next.catch(() => {});
  resultQueues.set(key, pending);
  try { return await next; } finally {
    if (resultQueues.get(key) === pending) resultQueues.delete(key);
  }
}
