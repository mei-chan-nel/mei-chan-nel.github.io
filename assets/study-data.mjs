// Shared, public reader data only. Never put a learner's history in this cache.
const files = {
  sections: "../LectureNote/sections.json",
  videos: "../data/video-curriculum.json?v=2026121102",
  questions: "../data/reader-questions.json?v=2026121306",
  tags: "../data/term-question-tags.json",
  search: "../data/term-search.json",
};
const ageLimit = 23 * 3600000;
const pending = new Map();
const attempted = new Set();
const memory = new Map();
const refreshing = new Map();
let store;

function valid(name, data) {
  if (!data || typeof data !== "object" || Array.isArray(data) || !Object.keys(data).length) return false;
  switch (name) {
    case "sections": return Object.values(data).every(field => Array.isArray(field?.sections));
    case "videos": return Array.isArray(data.fields);
    case "questions": return !!data.term && !!data.topics && !!data.files;
    case "tags": return Object.values(data).every(row => Array.isArray(row) && row.every(tag => typeof tag === "string"));
    case "search": return Object.values(data).every(row => typeof row?.title === "string" && typeof row?.body === "string");
    default: return false;
  }
}

async function lookup(cache, name, url, checkDisk = false) {
  if (!checkDisk && memory.has(name)) return memory.get(name);
  try {
    const response = await cache?.match(url);
    if (!response) return;
    const savedAt = Number(response.headers.get("x-study-checked"));
    const data = await response.json();
    if (savedAt > 0 && savedAt <= Date.now() && valid(name, data)) return { data, savedAt };
  } catch { /* Ignore an unavailable or malformed cache. */ }
}

function refresh(name, url, cache, force, timeout) {
  if (refreshing.has(name)) return refreshing.get(name);
  const run = async () => {
    // Another tab may have finished while we waited for the lock.
    const stored = await lookup(cache, name, url, true);
    if (!force && stored && Date.now() - stored.savedAt < ageLimit) {
      memory.set(name, stored);
      return stored;
    }
    const response = await fetch(url, {
      mode: "same-origin", priority: "low", cache: force || stored ? "no-cache" : "default",
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) throw Error("HTTP " + response.status);
    const data = await response.json();
    if (!valid(name, data)) throw TypeError("Invalid " + name);
    const savedAt = Date.now();
    memory.set(name, { data, savedAt });
    try {
      await cache?.put(url, new Response(JSON.stringify(data), {
        headers: { "content-type": "application/json", "x-study-checked": String(savedAt) },
      }));
    } catch { /* A full cache does not prevent display. */ }
    return { data, savedAt };
  };
  const task = (async () => {
    let started = false;
    if (navigator.locks) {
      try {
        return await navigator.locks.request("atlas-reader:" + name, () => {
          started = true;
          return run();
        });
      } catch (error) { if (started) throw error; }
    }
    return run();
  })().finally(() => refreshing.delete(name));
  refreshing.set(name, task);
  return task;
}

export function readerData(name, { force = false, timeout = 8000 } = {}) {
  if (pending.has(name)) return pending.get(name);
  const load = async () => {
    const url = new URL(files[name], import.meta.url).href;
    store ??= Promise.resolve().then(() => caches.open("study-atlas-reader-v1")).catch(() => null);
    const cache = await store;
    const old = !force && await lookup(cache, name, url);
    if (old) {
      memory.set(name, old);
      if (Date.now() - old.savedAt >= ageLimit) {
        void refresh(name, url, cache, false, timeout).catch(() => memory.set(name, old));
      }
      return old.data;
    }
    const fresh = await refresh(name, url, cache, force, timeout);
    memory.set(name, fresh);
    return fresh.data;
  };
  attempted.add(name);
  const task = load().finally(() => pending.delete(name));
  pending.set(name, task);
  return task;
}

function canWarm() {
  const connection = navigator.connection;
  return document.visibilityState === "visible" && navigator.onLine !== false &&
    !connection?.saveData && !/(^|-)2g$/.test(connection?.effectiveType);
}

// Only run on entry pages. The app and individual articles already request
// their own data; the reading stream uses small per-article question pools.
export async function warmStudyData() {
  if (navigator.connection?.saveData) return;
  if (!canWarm()) return;
  const key = "studyAtlasWarm:v1";
  let bulk = navigator.connection?.effectiveType !== "3g";
  try {
    const age = Date.now() - Number(localStorage.getItem(key));
    // The landing page need not parse the same search index on each visit.
    if (age >= 0 && age < ageLimit) return;
    bulk &&= !!globalThis.indexedDB;
  } catch { bulk = false; }
  // Join an active request, but never let idle work retry a foreground failure.
  const prepare = name => {
    if (attempted.has(name) && !pending.has(name)) return Promise.resolve(memory.get(name)?.data);
    return readerData(name).catch(() => null);
  };
  const tags = prepare("tags");
  const search = prepare("search");
  await Promise.all([prepare("sections"), prepare("videos"), prepare("questions")]);
  if (!bulk || !canWarm()) return;
  const [stats, order] = await Promise.all([
    import("./question-stats.mjs"), import("./term-order.js"),
    import("../info1-quiz-app/app/question-data.js?v=2026122401"),
  ]);
  if (!canWarm()) return;
  const questions = await window.StudyAtlasQuestionData.preload();
  if (!questions || !canWarm()) return;
  const { records, complete, savedAt } = await stats.readQuestionStats(
    questions.map(q => q.id), { partial: true, signal: AbortSignal.timeout(15000) },
  );
  if (!complete) return;
  const links = await tags;
  if (links) {
    const ranking = order.rankGlobal(new Map(Object.entries(links)), records);
    if (ranking.length) localStorage.setItem("studyAtlasGlobalTermRanking:v1", JSON.stringify({order: ranking, savedAt}));
  }
  if (links && await search) localStorage.setItem(key, String(savedAt));
}
