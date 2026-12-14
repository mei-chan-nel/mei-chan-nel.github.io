const STATS_URL = "https://yygezzpowsvpzarqdtls.supabase.co/rest/v1/rpc/get_question_stats";
const PUBLISHABLE_KEY = "sb_publishable_rQmX7MCx_8W3nz-xWXQBpA_CHzdRQSk";

// Only public aggregate counts belong here. Never store a learner's answers,
// session, term history or account in this database.
const DATABASE = "study-atlas-public-stats-v1";
const STATS_AGE = 23 * 60 * 60 * 1000;
const BATCH = 200;
// If browser storage is denied, still share one snapshot in this document or worker.
let memoryRows;
let localQueue = Promise.resolve();

function validCounts(record) {
  return Number.isSafeInteger(record?.attempts) && record.attempts >= 0
    && Number.isSafeInteger(record.correct) && record.correct >= 0 && record.correct <= record.attempts
    && (record.choices == null || (typeof record.choices === "object" && !Array.isArray(record.choices)
      && Object.values(record.choices).every(n => Number.isSafeInteger(n) && n >= 0 && n <= record.attempts)));
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("questions", { keyPath: "id" });
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(Error("Stats cache blocked"));
    };
    request.onsuccess = () => blocked ? request.result.close() : resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction(mode, operation) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("questions", mode);
      const result = operation(tx.objectStore("questions"));
      tx.oncomplete = () => resolve(result());
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function readRows(ids) {
  return transaction("readonly", store => {
    if (ids.length > 50) {
      const all = store.getAll();
      return () => all.result;
    }
    const requests = ids.map(id => store.get(id));
    return () => requests.map(r => r.result).filter(Boolean);
  });
}

function saveRows(rows, expired) {
  return transaction("readwrite", store => {
    for (const id of expired) store.delete(id);
    for (const row of rows) store.put(row);
    return () => {};
  });
}

async function fetchBatch(ids, fetchImpl, signal, priority) {
  const response = await fetchImpl(STATS_URL, {
    method: "POST", signal, priority,
    headers: {
      apikey: PUBLISHABLE_KEY, Authorization: "Bearer " + PUBLISHABLE_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_ids: ids }),
  });
  if (!response.ok) throw Error("HTTP " + response.status);
  const { questions } = await response.json();
  if (!questions || typeof questions !== "object" || Array.isArray(questions)) throw Error("Invalid aggregate response");
  return ids.map(id => {
    // A successful response omits questions without any recorded attempts.
    const record = Object.hasOwn(questions, id) ? questions[id] : { attempts: 0, correct: 0 };
    if (!validCounts(record)) throw Error("Invalid question counts");
    const { attempts, correct, choices } = record;
    return { id, savedAt: Date.now(), counts: { attempts, correct, choices } };
  });
}

// A worker and its parent page can request overlapping sets in different
// orders. Recheck the database *inside* the origin lock, then fetch only gaps.
export async function readQuestionStats(questionIds, {
  detail = false, partial = false, onCached,
  signal = AbortSignal.timeout(8000), onProgress = () => {}, fetchImpl = fetch,
} = {}) {
  const ids = [...new Set(questionIds.map(String))];
  const requested = new Set(ids);
  const snapshot = () => memoryRows ? [...memoryRows.values()] : readRows(ids).catch(() => []);
  // A refresh in another tab can hold the network lock. Paint the local
  // snapshot before waiting, then recheck the missing IDs inside the lock.
  if (onCached) {
    const rows = await snapshot();
    const now = Date.now();
    const records = new Map();
    let savedAt = now;
    for (const row of rows) {
      if (!requested.has(row.id) || !validCounts(row.counts) ||
          !Number.isFinite(row.savedAt) || row.savedAt > now) continue;
      records.set(row.id, row.counts);
      savedAt = Math.min(savedAt, row.savedAt);
    }
    const expiresAt = savedAt + STATS_AGE;
    if (records.size === ids.length && expiresAt > now) {
      return { records, complete: true, savedAt, expiresAt };
    }
    if (records.size) onCached(records);
  }
  const run = async () => {
    const records = new Map();
    const expired = [];
    const rows = await snapshot();
    const now = Date.now();
    let oldest = now;
    for (const { id, savedAt, counts } of rows) {
      const age = now - savedAt;
      if (!Number.isFinite(savedAt) || age < 0 || !validCounts(counts)) {
        expired.push(id);
      } else if (age < STATS_AGE && requested.has(id)) {
        oldest = Math.min(oldest, savedAt);
        records.set(id, counts);
      }
    }
    const missing = ids.filter(id => !records.has(id));
    const updates = [];
    const batches = Math.ceil(missing.length / BATCH);
    let next = 0, completed = 0, failure;
    async function worker() {
      while (!failure && next < missing.length) {
        const batch = missing.slice(next, next + BATCH);
        next += BATCH;
        try {
          signal.throwIfAborted();
          const fresh = await fetchBatch(batch, fetchImpl, signal, detail ? "auto" : "low");
          for (const row of fresh) records.set(row.id, row.counts);
          updates.push(...fresh);
          onProgress(++completed, batches);
        } catch (error) {
          failure = error;
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, batches) }, worker));
    if (updates.length || expired.length) {
      if (!memoryRows) {
        try {
          await saveRows(updates, expired);
        } catch {
          if (globalThis.location) memoryRows = new Map(rows.map(row => [row.id, row]));
        }
      }
      if (memoryRows) {
        for (const id of expired) memoryRows.delete(id);
        for (const row of updates) memoryRows.set(row.id, row);
      }
    }
    if (failure && !partial) throw failure;
    return { records, complete: !failure, savedAt: oldest, expiresAt: oldest + STATS_AGE };
  };
  return withStatsLock(run, signal);
}

async function withStatsLock(run, signal) {
  const locks = globalThis.navigator?.locks;
  const locally = () => {
    const result = localQueue.then(run);
    localQueue = result.catch(() => {});
    return result;
  };
  if (!locks) return locally();
  let started = false;
  try {
    return await locks.request(DATABASE, { signal }, () => {
      started = true;
      return run();
    });
  } catch (error) {
    if (started || signal?.aborted) throw error;
    return locally(); // Storage/locks may be disabled in private browsing.
  }
}

// Only update existing snapshots after a confirmed write. Keep the original
// fetch time so frequent practice never hides other learners' newer results.
export async function applySubmittedAnswers(responses, submittedAt) {
  const deltas = new Map();
  for (const { questionId, selectedChoiceId, isCorrect } of responses) {
    if (!questionId || !selectedChoiceId || typeof isCorrect !== "boolean") continue;
    const id = String(questionId);
    const delta = deltas.get(id) ?? { attempts: 0, correct: 0, choices: new Map() };
    delta.attempts++;
    if (isCorrect) delta.correct++;
    delta.choices.set(selectedChoiceId, (delta.choices.get(selectedChoiceId) ?? 0) + 1);
    deltas.set(id, delta);
  }
  if (!deltas.size) return;
  await withStatsLock(() => {
    if (memoryRows) {
      for (const [id, delta] of deltas) {
        const updated = addCounts(memoryRows.get(id), delta, submittedAt);
        if (updated) memoryRows.set(id, updated);
      }
      return;
    }
    return transaction("readwrite", store => {
      for (const [id, delta] of deltas) {
        const request = store.get(id);
        request.onsuccess = () => {
          const updated = addCounts(request.result, delta, submittedAt);
          if (updated) store.put(updated);
        };
      }
      return () => {};
    });
  });
}

function addCounts(row, delta, submittedAt) {
  if (!row || !Number.isFinite(row.savedAt) || !validCounts(row.counts)) return;
  // A concurrent server read may already include these answers.
  if (row.savedAt > submittedAt || Date.now() - row.savedAt >= STATS_AGE) return;
  const counts = { ...row.counts };
  if (counts.choices || !counts.attempts) {
    const choices = new Map(Object.entries(counts.choices ?? {}));
    for (const [choice, number] of delta.choices) {
      choices.set(choice, (choices.get(choice) ?? 0) + number);
    }
    counts.choices = Object.fromEntries(choices);
  }
  counts.attempts += delta.attempts;
  counts.correct += delta.correct;
  return { ...row, counts };
}
