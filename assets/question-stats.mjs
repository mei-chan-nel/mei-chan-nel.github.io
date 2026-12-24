const STATS_URL = new URL("../data/question-stats.json", import.meta.url).href;

// Only public aggregate counts belong here. Never store a learner's answers,
// session, term history or account in this database.
const DATABASE = "study-atlas-public-stats-v1";
const DB_VERSION = 2;
const STORE = "snapshots";
const SNAPSHOT_KEY = "all";
export const STATS_AGE = 12 * 60 * 60 * 1000;

// If browser storage is denied, still share one snapshot in this document or worker.
let memorySnapshot;
let localQueue = Promise.resolve();

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validCounts(record) {
  return Number.isSafeInteger(record?.attempts) && record.attempts >= 0
    && Number.isSafeInteger(record.correct) && record.correct >= 0 && record.correct <= record.attempts
    && (record.choices == null || (isPlainObject(record.choices)
      && Object.values(record.choices).every(n => Number.isSafeInteger(n) && n >= 0 && n <= record.attempts)));
}

function validSnapshot(snapshot) {
  return isPlainObject(snapshot)
    && snapshot.id === SNAPSHOT_KEY
    && Number.isFinite(snapshot.savedAt)
    && (snapshot.generatedAt === null || typeof snapshot.generatedAt === "string")
    && isPlainObject(snapshot.questions);
}

function normalizeCounts(record) {
  const { attempts, correct, choices } = record;
  return choices == null ? { attempts, correct } : { attempts, correct, choices };
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (db.objectStoreNames.contains("questions")) db.deleteObjectStore("questions");
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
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
      const tx = db.transaction(STORE, mode);
      const result = operation(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(result());
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function readSnapshot() {
  if (memorySnapshot) return Promise.resolve(memorySnapshot);
  return transaction("readonly", store => {
    const req = store.get(SNAPSHOT_KEY);
    return () => req.result ?? null;
  }).catch(() => null);
}

function saveSnapshot(snapshot) {
  return transaction("readwrite", store => {
    store.put(snapshot);
    return () => {};
  });
}

async function fetchSnapshot(fetchImpl, signal, priority, hasStored) {
  const response = await fetchImpl(STATS_URL, {
    method: "GET",
    mode: "same-origin",
    cache: hasStored ? "no-cache" : "default",
    signal,
    priority,
  });
  if (!response.ok) throw Error("HTTP " + response.status);
  const payload = await response.json();
  if (!isPlainObject(payload?.questions)) throw Error("Invalid aggregate response");
  const questions = {};
  for (const [id, record] of Object.entries(payload.questions)) {
    if (!validCounts(record)) throw Error("Invalid question counts");
    questions[id] = normalizeCounts(record);
  }
  const generatedAt = typeof payload.generatedAt === "string" ? payload.generatedAt : null;
  return { id: SNAPSHOT_KEY, savedAt: Date.now(), generatedAt, questions };
}

function extractRecords(ids, questionsMap) {
  const records = new Map();
  for (const id of ids) {
    // A successful response omits questions without any recorded attempts.
    const record = Object.hasOwn(questionsMap, id) ? questionsMap[id] : { attempts: 0, correct: 0 };
    if (!validCounts(record)) throw Error("Invalid question counts");
    records.set(id, normalizeCounts(record));
  }
  return records;
}

// A worker and its parent page can request overlapping sets in different
// orders. Recheck the database *inside* the origin lock before fetching.
export async function readQuestionStats(questionIds, {
  detail = false, partial = false, onCached,
  signal = AbortSignal.timeout(8000), onProgress = () => {}, fetchImpl = fetch,
} = {}) {
  const ids = [...new Set(questionIds.map(String))];
  // A refresh in another tab can hold the network lock. Paint the local
  // snapshot before waiting, then recheck inside the lock.
  if (onCached) {
    const cached = await readSnapshot();
    const now = Date.now();
    if (validSnapshot(cached) && cached.savedAt <= now) {
      let records;
      try {
        records = extractRecords(ids, cached.questions);
      } catch { /* Ignore a malformed cached entry and refresh below. */ }
      if (records) {
        const expiresAt = cached.savedAt + STATS_AGE;
        if (expiresAt > now) {
          return { records, complete: true, savedAt: cached.savedAt, expiresAt };
        }
        onCached(records);
      }
    }
  }
  const run = async () => {
    const cached = await readSnapshot();
    const now = Date.now();
    const usable = validSnapshot(cached) && cached.savedAt <= now;
    if (usable && now - cached.savedAt < STATS_AGE) {
      try {
        const records = extractRecords(ids, cached.questions);
        return { records, complete: true, savedAt: cached.savedAt, expiresAt: cached.savedAt + STATS_AGE };
      } catch { /* Refetch if a stored entry is malformed. */ }
    }
    try {
      signal.throwIfAborted();
      const fresh = await fetchSnapshot(fetchImpl, signal, detail ? "auto" : "low", usable);
      // When revalidating against the same generated batch, preserve locally
      // applied votes from applySubmittedAnswers while advancing savedAt.
      const next = usable && fresh.generatedAt && cached.generatedAt === fresh.generatedAt
        ? { id: SNAPSHOT_KEY, savedAt: fresh.savedAt, generatedAt: fresh.generatedAt, questions: cached.questions }
        : fresh;
      if (!memorySnapshot) {
        try {
          await saveSnapshot(next);
        } catch {
          if (globalThis.location) memorySnapshot = next;
        }
      } else {
        memorySnapshot = next;
      }
      onProgress(1, 1);
      return {
        records: extractRecords(ids, next.questions),
        complete: true,
        savedAt: next.savedAt,
        expiresAt: next.savedAt + STATS_AGE,
      };
    } catch (error) {
      if (!partial) throw error;
      if (usable) {
        try {
          return {
            records: extractRecords(ids, cached.questions),
            complete: false,
            savedAt: cached.savedAt,
            expiresAt: cached.savedAt + STATS_AGE,
          };
        } catch { /* Fall through to empty partial response. */ }
      }
      return { records: new Map(), complete: false, savedAt: now, expiresAt: now + STATS_AGE };
    }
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
// fetch time and generatedAt so frequent practice never hides newer batches.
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
  await withStatsLock(async () => {
    const snapshot = await readSnapshot();
    if (!validSnapshot(snapshot)) return;
    if (snapshot.savedAt > submittedAt || Date.now() - snapshot.savedAt >= STATS_AGE) return;
    if (snapshot.generatedAt) {
      const generatedTime = Date.parse(snapshot.generatedAt);
      if (Number.isFinite(generatedTime) && generatedTime > submittedAt) return;
    }
    const questions = { ...snapshot.questions };
    let changed = false;
    for (const [id, delta] of deltas) {
      const base = Object.hasOwn(questions, id) ? questions[id] : { attempts: 0, correct: 0 };
      const updated = addCounts(base, delta);
      if (updated) {
        questions[id] = updated;
        changed = true;
      }
    }
    if (!changed) return;
    const next = { ...snapshot, questions };
    if (memorySnapshot) {
      memorySnapshot = next;
      return;
    }
    await saveSnapshot(next);
  });
}

function addCounts(base, delta) {
  if (!validCounts(base)) return;
  const counts = { attempts: base.attempts, correct: base.correct };
  if (base.choices || !base.attempts) {
    const choices = new Map(Object.entries(base.choices ?? {}));
    for (const [choice, number] of delta.choices) {
      choices.set(choice, (choices.get(choice) ?? 0) + number);
    }
    counts.choices = Object.fromEntries(choices);
  }
  counts.attempts += delta.attempts;
  counts.correct += delta.correct;
  return counts;
}
