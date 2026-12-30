import { grade } from "./scoring.mjs";
import { sendUnsentUnits } from "./submission.mjs?v=2026121802";

export const SETTINGS_KEY = "study-atlas:quick-try:v1:settings";
export const HISTORY_KEY = "study-atlas:quick-try:v1:history";
export const DELIVERY_KEY = "study-atlas:quick-try:v1:delivery";

export const SECTION_ORDER = ["q1", "q2a", "q2b", "q3", "q4"];
export const SECTION_TITLES = {
  q1: "第1問",
  q2a: "第2問A",
  q2b: "第2問B",
  q3: "第3問",
  q4: "第4問",
};

export const ORDER_MODES = ["unit-random", "section-random", "sequential"];
export const EXAM_TYPES = ["all", "original", "past"];
export const ANSWER_STATUSES = ["all", "wrong", "unanswered"];

const MAX_RECORDS_PER_ITEM = 100;
const MAX_DELIVERY_RECORDS = 300;
const CIRCLED_NUMBERS = [
  "⓪",
  "①",
  "②",
  "③",
  "④",
  "⑤",
  "⑥",
  "⑦",
  "⑧",
  "⑨",
  "⑩",
  "⑪",
  "⑫",
  "⑬",
  "⑭",
  "⑮",
  "⑯",
  "⑰",
  "⑱",
  "⑲",
  "⑳",
];

function safeStorage() {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function readJson(storage, key) {
  if (!storage) return null;
  for (const candidate of [key, `${key}:backup`]) {
    try {
      const raw = storage.getItem(candidate);
      if (raw) return JSON.parse(raw);
    } catch {
      /* ignore corrupt primary or unreadable storage and fall back */
    }
  }
  return null;
}

function writeJsonStrict(storage, key, value) {
  if (!storage) return;
  const serialized = JSON.stringify(value);
  storage.setItem(key, serialized);
  try {
    storage.setItem(`${key}:backup`, serialized);
  } catch {
    /* keep primary write if backup hits quota */
  }
}

function writeJsonBestEffort(storage, key, value) {
  if (!storage) return;
  try {
    writeJsonStrict(storage, key, value);
  } catch {
    /* ignore non-critical preferences write errors */
  }
}

function clone(value) {
  return structuredClone(value);
}

export function assertLocalWritable() {
  if (
    typeof globalThis.StudyAtlasChanges?.writable === "function" &&
    !globalThis.StudyAtlasChanges.writable()
  ) {
    throw Error("データ同期中のため学習履歴を保存できません。");
  }
}

export function defaultQuickTrySettings() {
  return {
    schemaVersion: 1,
    sectionIds: [...SECTION_ORDER],
    order: "unit-random",
    examType: "all",
    answerStatus: "all",
  };
}

export function normalizeQuickTrySettings(raw) {
  const defaults = defaultQuickTrySettings();
  if (!raw || typeof raw !== "object") return defaults;
  let sectionIds = defaults.sectionIds;
  if (Array.isArray(raw.sectionIds)) {
    const allowed = new Set(raw.sectionIds.filter((s) => SECTION_ORDER.includes(s)));
    sectionIds = SECTION_ORDER.filter((s) => allowed.has(s));
  }
  return {
    schemaVersion: 1,
    sectionIds,
    order: ORDER_MODES.includes(raw.order) ? raw.order : defaults.order,
    examType: EXAM_TYPES.includes(raw.examType) ? raw.examType : defaults.examType,
    answerStatus: ANSWER_STATUSES.includes(raw.answerStatus)
      ? raw.answerStatus
      : defaults.answerStatus,
  };
}

export class QuickTrySettingsStore {
  constructor(storage = safeStorage()) {
    this.storage = storage;
  }

  load() {
    return normalizeQuickTrySettings(readJson(this.storage, SETTINGS_KEY));
  }

  save(next) {
    const normalized = normalizeQuickTrySettings(next);
    writeJsonBestEffort(this.storage, SETTINGS_KEY, normalized);
    return normalized;
  }
}

export function parseQuickTryItemMeta(itemId) {
  const match = /^(\d{3}|\d{4}(?:Honshi|Tuishi))-(q[1-4][ab]?)-/.exec(
    String(itemId || ""),
  );
  if (!match) return { examId: "", sectionId: "" };
  return { examId: match[1], sectionId: match[2] };
}

export function isQuickTryWrong(entry) {
  return Boolean(entry && Number(entry.attempts || 0) > 0 && entry.lastCorrect === false);
}

export function getWrongScoringUnitIds(historyState) {
  const out = [];
  for (const entry of Object.values(historyState?.items || {})) {
    if (!isQuickTryWrong(entry)) continue;
    const unitIds =
      Array.isArray(entry.wrongScoringIds) && entry.wrongScoringIds.length
        ? entry.wrongScoringIds
        : entry.scoringIds || [];
    for (const sid of unitIds) {
      out.push(entry.examId ? `${entry.examId}:${sid}` : sid);
    }
  }
  return out;
}

function normalizeHistoryBitstring(rawHistory, attempts, correct) {
  if (typeof rawHistory === "string" && /^[01]*$/.test(rawHistory)) {
    return rawHistory;
  }
  const total = Math.max(0, Number(attempts) || 0);
  const wins = Math.min(total, Math.max(0, Number(correct) || 0));
  return "1".repeat(wins) + "0".repeat(total - wins);
}

function normalizeHistoryEntry(itemId, entry) {
  if (!entry || typeof entry !== "object") return null;
  const meta = parseQuickTryItemMeta(itemId);
  const bitstring = normalizeHistoryBitstring(
    entry.history,
    entry.attempts,
    entry.correct,
  );
  const attempts = bitstring.length;
  const correct = (bitstring.match(/1/g) || []).length;
  const lastBit = attempts > 0 ? bitstring[attempts - 1] === "1" : false;
  const lastCorrect =
    typeof entry.lastCorrect === "boolean"
      ? entry.lastCorrect
      : Boolean(entry.lastCorrect ?? lastBit);
  const scoringIds = Array.isArray(entry.scoringIds) ? [...entry.scoringIds] : [];
  const wrong = attempts > 0 && !lastCorrect;
  const wrongScoringIds = wrong
    ? Array.isArray(entry.wrongScoringIds) && entry.wrongScoringIds.length
      ? [...entry.wrongScoringIds]
      : [...scoringIds]
    : [];
  return {
    attempts,
    correct,
    lastCorrect,
    wrong,
    wrongScoringIds,
    lastAnsweredAt: Number(entry.lastAnsweredAt || 0),
    history: bitstring,
    examId: String(entry.examId || meta.examId || ""),
    examVersion: Number(entry.examVersion || 0) || null,
    sectionId: String(entry.sectionId || meta.sectionId || ""),
    scoringIds,
    lastAnswers:
      entry.lastAnswers && typeof entry.lastAnswers === "object"
        ? { ...entry.lastAnswers }
        : {},
    lastPoints:
      entry.lastPoints === undefined || entry.lastPoints === null
        ? null
        : Number(entry.lastPoints),
    lastMaxPoints:
      entry.lastMaxPoints === undefined || entry.lastMaxPoints === null
        ? null
        : Number(entry.lastMaxPoints),
    records: Array.isArray(entry.records)
      ? entry.records.slice(-MAX_RECORDS_PER_ITEM).map((r) => ({
          answeredAt: Number(r.answeredAt || 0),
          correct: Boolean(r.correct),
          points: Number(r.points || 0),
          maxPoints: Number(r.maxPoints || 0),
          answers: r.answers && typeof r.answers === "object" ? { ...r.answers } : {},
        }))
      : [],
  };
}

export function normalizeQuickTryHistoryState(raw) {
  const items = {};
  if (raw && typeof raw === "object" && raw.items && typeof raw.items === "object") {
    for (const [id, entry] of Object.entries(raw.items)) {
      const normalized = normalizeHistoryEntry(id, entry);
      if (normalized && normalized.attempts > 0) items[id] = normalized;
    }
  }
  return { schemaVersion: 1, items };
}

export class QuickTryHistoryStore {
  constructor(storage = safeStorage()) {
    this.storage = storage;
  }

  load() {
    return normalizeQuickTryHistoryState(readJson(this.storage, HISTORY_KEY));
  }

  save(state) {
    assertLocalWritable();
    const normalized = normalizeQuickTryHistoryState(state);
    writeJsonStrict(this.storage, HISTORY_KEY, normalized);
    return normalized;
  }

  recordResult({ item, result, answers = {}, now = Date.now(), countInStats = true }) {
    assertLocalWritable();
    const state = this.load();
    const prev = state.items[item.id];
    const isCorrect = Boolean(result?.correct);
    if (!countInStats && (!prev || prev.attempts <= 0)) {
      return null;
    }

    const timestamp = Number(now);
    const scopedAnswers = {};
    for (const fid of item.fieldIds || []) {
      const v = String(answers?.[fid] ?? "").trim();
      if (v) scopedAnswers[fid] = v;
    }

    const failedUnitIds = isCorrect
      ? []
      : (result?.units || [])
          .filter((u) => u.verdict !== "correct")
          .map((u) => u.id);
    const wrongScoringIds = isCorrect
      ? []
      : failedUnitIds.length
        ? failedUnitIds
        : [...(item.scoringIds || [])];

    let entry;
    if (!countInStats) {
      const wasWrong = Boolean(prev.attempts > 0 && prev.lastCorrect === false);
      const nextLastCorrect = isCorrect ? true : !wasWrong;
      const nextWrong = wasWrong && !isCorrect;
      entry = {
        ...prev,
        lastCorrect: nextLastCorrect,
        wrong: nextWrong,
        wrongScoringIds: nextWrong ? wrongScoringIds : [],
        lastAnsweredAt: timestamp,
        examId: prev.examId || item.examId,
        examVersion: prev.examVersion || item.examVersion || null,
        sectionId: prev.sectionId || item.sectionId,
        scoringIds: [...(item.scoringIds || prev.scoringIds || [])],
        lastAnswers: scopedAnswers,
        lastPoints: Number(result?.points || 0),
        lastMaxPoints: Number(result?.maxPoints || 0),
      };
    } else {
      const bitstring = `${prev?.history || ""}${isCorrect ? "1" : "0"}`;
      const attempts = bitstring.length;
      const correct = (bitstring.match(/1/g) || []).length;
      const prevRecords = Array.isArray(prev?.records) ? prev.records : [];
      const nextRecords = [
        ...prevRecords,
        {
          answeredAt: timestamp,
          correct: isCorrect,
          points: Number(result?.points || 0),
          maxPoints: Number(result?.maxPoints || 0),
          answers: scopedAnswers,
        },
      ].slice(-MAX_RECORDS_PER_ITEM);

      entry = {
        attempts,
        correct,
        lastCorrect: isCorrect,
        wrong: !isCorrect,
        wrongScoringIds,
        lastAnsweredAt: timestamp,
        history: bitstring,
        examId: item.examId,
        examVersion: item.examVersion || null,
        sectionId: item.sectionId,
        scoringIds: [...(item.scoringIds || [])],
        lastAnswers: scopedAnswers,
        lastPoints: Number(result?.points || 0),
        lastMaxPoints: Number(result?.maxPoints || 0),
        records: nextRecords,
      };
    }

    state.items[item.id] = entry;
    writeJsonStrict(this.storage, HISTORY_KEY, state);
    try {
      globalThis.StudyAtlasChanges?.mark?.("quicktry", item.id, "put");
    } catch {
      /* ignore transfer marker errors outside sync context */
    }
    return entry;
  }

  clear() {
    assertLocalWritable();
    const empty = { schemaVersion: 1, items: {} };
    writeJsonStrict(this.storage, HISTORY_KEY, empty);
    try {
      globalThis.StudyAtlasChanges?.mark?.("quicktry", "*", "clear");
    } catch {
      /* ignore transfer marker errors outside sync context */
    }
    return empty;
  }
}

const DELIVERY_RANK = { sending: 1, sent: 2, unknown: 3 };

function mergeDeliveryMaps(existing = {}, incoming = {}) {
  const merged = { ...existing };
  for (const [unitId, val] of Object.entries(incoming || {})) {
    const prev = merged[unitId];
    if (
      !prev ||
      (DELIVERY_RANK[val?.state] || 0) >= (DELIVERY_RANK[prev?.state] || 0)
    ) {
      merged[unitId] = clone(val);
    }
  }
  return merged;
}

function isTerminalDeliveryRecord(record) {
  const values = Object.values(record?.statsDelivery || {});
  return (
    values.length > 0 &&
    values.every((v) => v?.state === "sent" || v?.state === "unknown")
  );
}

export class QuickTryDeliveryStore {
  constructor(storage = safeStorage()) {
    this.storage = storage;
  }

  _loadState() {
    const parsed = readJson(this.storage, DELIVERY_KEY);
    if (!parsed || typeof parsed !== "object" || !parsed.records) {
      return { schemaVersion: 1, records: {} };
    }
    return { schemaVersion: 1, records: { ...parsed.records } };
  }

  load(id) {
    const state = this._loadState();
    return state.records[id] ? clone(state.records[id]) : null;
  }

  saveStatistics(record) {
    const state = this._loadState();
    const existing = state.records[record.id];
    const nextRecord = clone(record);
    if (existing) {
      nextRecord.statsDelivery = mergeDeliveryMaps(
        existing.statsDelivery,
        nextRecord.statsDelivery,
      );
    }
    state.records[record.id] = nextRecord;

    const entries = Object.entries(state.records);
    if (entries.length > MAX_DELIVERY_RECORDS) {
      const terminal = entries
        .filter(([k, r]) => k !== record.id && isTerminalDeliveryRecord(r))
        .sort(
          (a, b) =>
            Number(a[1].updatedAt || a[1].createdAt || 0) -
            Number(b[1].updatedAt || b[1].createdAt || 0),
        );
      let excess = entries.length - MAX_DELIVERY_RECORDS;
      for (const [oldId] of terminal) {
        if (excess <= 0) break;
        delete state.records[oldId];
        excess--;
      }
    }

    writeJsonStrict(this.storage, DELIVERY_KEY, state);
    return clone(nextRecord);
  }

  save(record) {
    return this.saveStatistics(record);
  }
}

export function groupKeyForItem(item) {
  return `${item.examId}:${item.sectionId}`;
}

function compareExamIds(aId, bId) {
  const aPast = /^\d{4}(?:Honshi|Tuishi)$/.test(String(aId)) ? 1 : 0;
  const bPast = /^\d{4}(?:Honshi|Tuishi)$/.test(String(bId)) ? 1 : 0;
  if (aPast !== bPast) return aPast - bPast;
  return String(aId).localeCompare(String(bId), "en", { numeric: true });
}

export function compareQuickTryItems(a, b) {
  return (
    compareExamIds(a.examId, b.examId) ||
    SECTION_ORDER.indexOf(a.sectionId) - SECTION_ORDER.indexOf(b.sectionId) ||
    Number(a.order) - Number(b.order)
  );
}

function pickRandom(list, random) {
  const r = Math.min(0.999999999999, Math.max(0, Number(random?.() ?? Math.random())));
  return list[Math.floor(r * list.length)];
}

export function selectNextQuickTryItem({
  items = [],
  settings = defaultQuickTrySettings(),
  historyItems = {},
  sessionState = {},
  random = Math.random,
} = {}) {
  const normalizedSettings = normalizeQuickTrySettings(settings);
  const allowedSections = new Set(normalizedSettings.sectionIds);
  const basePool = items
    .filter(
      (item) =>
        allowedSections.has(item.sectionId) &&
        (normalizedSettings.examType === "all" ||
          item.examKind === normalizedSettings.examType),
    )
    .sort(compareQuickTryItems);

  const answerStatus = normalizedSettings.answerStatus;
  let activePool = basePool;
  if (answerStatus === "wrong") {
    activePool = basePool.filter((item) => isQuickTryWrong(historyItems?.[item.id]));
  } else if (answerStatus === "unanswered") {
    activePool = basePool.filter(
      (item) => Number(historyItems?.[item.id]?.attempts || 0) === 0,
    );
  }

  if (!activePool.length) {
    return {
      item: null,
      groupKey: null,
      exhausted: true,
      roundMinAttempts: 0,
      roundWrapped: false,
      remainingCount: 0,
      totalMatching: answerStatus === "wrong" || answerStatus === "unanswered" ? 0 : basePool.length,
      remainingGroups: 0,
    };
  }

  let minAttempts = 0;
  let candidatePool = activePool;
  if (answerStatus === "all") {
    minAttempts = Infinity;
    for (const item of activePool) {
      const attempts = Number(historyItems?.[item.id]?.attempts || 0);
      if (attempts < minAttempts) minAttempts = attempts;
    }
    candidatePool = activePool.filter(
      (item) => Number(historyItems?.[item.id]?.attempts || 0) === minAttempts,
    );
  }

  const groupsMap = new Map();
  for (const item of candidatePool) {
    const key = groupKeyForItem(item);
    if (!groupsMap.has(key)) groupsMap.set(key, []);
    groupsMap.get(key).push(item);
  }

  const allHeads = [];
  for (const [groupKey, groupItems] of groupsMap.entries()) {
    allHeads.push({ groupKey, head: groupItems[0] });
  }

  const toSet = (val) =>
    new Set(
      Array.isArray(val) ? val : val instanceof Set ? [...val] : [],
    );
  const skippedSet = toSet(sessionState?.skippedIds);
  const deferredSet = toSet(sessionState?.deferredIds);

  let candidates = allHeads.filter(
    (c) => !skippedSet.has(c.head.id) && !deferredSet.has(c.head.id),
  );
  if (!candidates.length) {
    candidates = allHeads.filter((c) => !skippedSet.has(c.head.id));
  }
  if (!candidates.length) {
    const avoidCurrent = allHeads.filter(
      (c) => c.head.id !== sessionState?.lastItemId,
    );
    candidates = avoidCurrent.length ? avoidCurrent : allHeads;
  }

  let chosen = null;
  const order = normalizedSettings.order;
  const lastGroupKey = sessionState?.lastGroupKey || null;
  const activeGroupKey = sessionState?.activeGroupKey || null;
  const lastAction = sessionState?.lastAction || null;

  if (order === "sequential") {
    chosen = candidates[0];
  } else if (order === "section-random") {
    const activeCandidate =
      lastAction !== "skip" && activeGroupKey
        ? candidates.find((c) => c.groupKey === activeGroupKey)
        : null;
    if (activeCandidate) {
      chosen = activeCandidate;
    } else {
      const nonSameGroup = candidates.filter((c) => c.groupKey !== lastGroupKey);
      const poolCandidates = nonSameGroup.length ? nonSameGroup : candidates;
      chosen = pickRandom(poolCandidates, random);
    }
  } else {
    const nonSameGroup = candidates.filter((c) => c.groupKey !== lastGroupKey);
    const poolCandidates = nonSameGroup.length ? nonSameGroup : candidates;
    chosen = pickRandom(poolCandidates, random);
  }

  return {
    item: chosen.head,
    groupKey: chosen.groupKey,
    exhausted: false,
    roundMinAttempts: minAttempts,
    roundWrapped: answerStatus === "all" && minAttempts > 0,
    remainingCount: candidatePool.length,
    totalMatching: activePool.length,
    remainingGroups: allHeads.length,
  };
}

export function summarizeQuickTryPool(
  indexOrSummary,
  settings = defaultQuickTrySettings(),
  historyItems = {},
) {
  const summary = indexOrSummary?.summary || indexOrSummary;
  const normalized = normalizeQuickTrySettings(settings);
  const byKey = summary?.byKey || {};
  const itemIdsByKey = summary?.itemIdsByKey || null;

  let matchingIds = null;
  if (itemIdsByKey) {
    const idSet = new Set();
    const types =
      normalized.examType === "all" ? ["original", "past"] : [normalized.examType];
    for (const t of types) {
      for (const sid of normalized.sectionIds) {
        for (const id of itemIdsByKey[`${t}:${sid}`] || []) {
          idSet.add(id);
        }
      }
    }
    matchingIds = [...idSet];
  } else if (Array.isArray(indexOrSummary?.items)) {
    const allowedSections = new Set(normalized.sectionIds);
    matchingIds = indexOrSummary.items
      .filter(
        (it) =>
          allowedSections.has(it.sectionId) &&
          (normalized.examType === "all" || it.examKind === normalized.examType),
      )
      .map((it) => it.id);
  }

  let allCount = 0;
  let wrongCount = 0;
  let unansweredCount = 0;
  if (matchingIds) {
    allCount = matchingIds.length;
    for (const id of matchingIds) {
      const entry = historyItems?.[id];
      if (!entry || Number(entry.attempts || 0) === 0) {
        unansweredCount++;
      } else if (isQuickTryWrong(entry)) {
        wrongCount++;
      }
    }
  } else {
    for (const sid of normalized.sectionIds) {
      allCount += Number(byKey[`${normalized.examType}:${sid}`] || 0);
    }
    unansweredCount = allCount;
  }

  const matching =
    normalized.answerStatus === "wrong"
      ? wrongCount
      : normalized.answerStatus === "unanswered"
        ? unansweredCount
        : allCount;

  return {
    matching,
    allCount,
    wrongCount,
    unansweredCount,
    total: Number(summary?.total || 0),
    byExamType: summary?.byExamType || { all: 0, original: 0, past: 0 },
  };
}

export function quickTryChunkPaths(item) {
  const examId = String(item?.examId || "");
  const sectionId = String(item?.sectionId || "");
  return {
    problemFile:
      item?.problemFile || `quick-try/runtime/${examId}/${sectionId}.problem.json`,
    explanationFile:
      item?.explanationFile ||
      `quick-try/runtime/${examId}/${sectionId}.explanation.json`,
    fallbackFile: item?.dataFile || `quick-try/exams/${examId}.json`,
  };
}

export function buildQuickTryItemsFromSummary(summary, catalog = []) {
  const itemIdsByKey = summary?.itemIdsByKey;
  if (!itemIdsByKey || typeof itemIdsByKey !== "object") return [];
  const catalogById = new Map((catalog || []).map((entry) => [entry.id, entry]));
  const seen = new Set();
  const groupOrderCount = new Map();
  const items = [];
  for (const [key, ids] of Object.entries(itemIdsByKey)) {
    const [examKind] = key.split(":");
    if (examKind !== "original" && examKind !== "past") continue;
    for (const id of ids || []) {
      if (seen.has(id)) continue;
      const match = /^(\d{3}|\d{4}(?:Honshi|Tuishi))-(q[1-4][ab]?)-(\d+)$/.exec(
        String(id || ""),
      );
      if (!match) continue;
      seen.add(id);
      const [, examId, sectionId] = match;
      const groupKey = `${examId}:${sectionId}`;
      const order = (groupOrderCount.get(groupKey) || 0) + 1;
      groupOrderCount.set(groupKey, order);
      const entry = catalogById.get(examId);
      const label =
        entry?.shortTitle || (/^\d+$/.test(examId) ? `No.${examId}` : examId);
      items.push({
        id,
        examId,
        examVersion: entry?.version ?? null,
        examKind,
        examLabel: label,
        examTitle: entry?.title || label,
        sectionId,
        sectionTitle: SECTION_TITLES[sectionId] || sectionId,
        order,
        dataFile: `quick-try/exams/${examId}.json`,
        problemFile: `quick-try/runtime/${examId}/${sectionId}.problem.json`,
        explanationFile: `quick-try/runtime/${examId}/${sectionId}.explanation.json`,
      });
    }
  }
  return items.sort(compareQuickTryItems);
}

export function resolveEffectiveQuickTrySettings(
  summary,
  settings = defaultQuickTrySettings(),
  historyItems = {},
) {
  const normalized = normalizeQuickTrySettings(settings);
  const pool = summarizeQuickTryPool(summary, normalized, historyItems);
  const effectiveStatus =
    (normalized.answerStatus === "wrong" && pool.wrongCount === 0) ||
    (normalized.answerStatus === "unanswered" && pool.unansweredCount === 0)
      ? "all"
      : normalized.answerStatus;
  return {
    settings:
      effectiveStatus === normalized.answerStatus
        ? normalized
        : { ...normalized, answerStatus: effectiveStatus },
    pool,
  };
}

export function quickTryHistorySignature(historyItems = {}) {
  let count = 0;
  let wrongCount = 0;
  let maxAt = 0;
  let totalAttempts = 0;
  for (const entry of Object.values(historyItems || {})) {
    const attempts = Number(entry?.attempts || 0);
    if (attempts <= 0) continue;
    count++;
    totalAttempts += attempts;
    if (isQuickTryWrong(entry)) wrongCount++;
    const at = Number(entry?.lastAnsweredAt || 0);
    if (at > maxAt) maxAt = at;
  }
  return `${count}:${totalAttempts}:${wrongCount}:${maxAt}`;
}

export function expandQuickTryHtml(html, sharedFragments = {}) {
  return String(html || "").replace(
    /<!--\s*@fragment:([A-Za-z0-9_-]+)\s*-->/g,
    (_, key) => {
      if (!Object.hasOwn(sharedFragments, key)) {
        throw Error(`Shared fragment not found: ${key}`);
      }
      return sharedFragments[key];
    },
  );
}

function escapeHtmlAttr(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function stripTrailingSlash(pathStr) {
  return String(pathStr || "").replace(/\/+$/, "");
}

export function buildQuickTryDocumentHtml({
  sectionAsset,
  sharedFragments = {},
  bodyHtml = "",
  mode = "problem",
  mockExamsRootUrl = "",
} = {}) {
  const isSolution = mode === "explanation";
  const head = isSolution ? sectionAsset.solutionHead : sectionAsset.problemHead;
  const bodyAttrs = isSolution
    ? sectionAsset.solutionBodyAttrs
    : sectionAsset.problemBodyAttrs;
  const wrap = isSolution ? sectionAsset.solutionWrap : sectionAsset.problemWrap;
  const rawBase = String(sectionAsset.baseHref || "");
  const fullBase = mockExamsRootUrl
    ? `${stripTrailingSlash(mockExamsRootUrl)}/${rawBase.replace(/^\/+/, "")}`
    : rawBase;
  const expanded = expandQuickTryHtml(bodyHtml, sharedFragments).replace(
    /\bloading=(["'])lazy\1/gi,
    'loading="eager"',
  );
  const wrapped =
    Array.isArray(wrap) && wrap.length === 2
      ? `${wrap[0]}${expanded}${wrap[1]}`
      : expanded;

  return `<!DOCTYPE html>
<html lang="ja" data-quick-try="${mode}" data-book-layout="continuous">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${fullBase ? `<base href="${escapeHtmlAttr(fullBase)}">` : ""}
${head || ""}
</head>
<body${bodyAttrs ? ` ${bodyAttrs}` : ""}>
${wrapped}
</body>
</html>`;
}

export function formatChoiceToken(value, field) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (field?.type === "choice" && /^\d+$/.test(raw)) {
    const idx = Number(raw);
    if (idx >= 0 && idx < CIRCLED_NUMBERS.length) return CIRCLED_NUMBERS[idx];
  }
  return raw;
}

function fullPatterns(rule, maxPoints) {
  if (!rule) return [];
  if (rule.kind === "cases") {
    return (rule.cases || [])
      .filter((c) => c.points === maxPoints)
      .map((c) => c.answers);
  }
  if (rule.kind === "conditional") {
    return [
      ...fullPatterns(rule.then, maxPoints),
      ...fullPatterns(rule.else, maxPoints),
    ];
  }
  return rule.patterns || [];
}

function formatRuleExpected(rule, fieldMap, unitFields, maxPoints) {
  if (!rule) return "";
  const patterns = fullPatterns(rule, maxPoints);
  if (!patterns.length) return "";
  const isUnordered =
    rule.kind === "unordered" || rule.kind === "unordered-partial";
  const sep = isUnordered ? "・" : "";
  const formatted = patterns
    .map((pat) =>
      pat
        .map((tok, i) => formatChoiceToken(tok, fieldMap.get(unitFields[i])))
        .join(sep),
    )
    .join(" / ");
  return isUnordered ? `${formatted}（順不同）` : formatted;
}

export function gradeQuickTryItem(exam, item, rawAnswers = {}) {
  const scopedAnswers = {};
  for (const fid of item.fieldIds || []) {
    const v = String(rawAnswers?.[fid] ?? "").trim();
    if (v) scopedAnswers[fid] = v;
  }

  const graded = grade(exam, scopedAnswers, [item.sectionId]);
  const scoringMap = new Map((exam.scoring || []).map((u) => [u.id, u]));
  const fieldMap = new Map((exam.fields || []).map((f) => [f.id, f]));
  const scoringSet = new Set(item.scoringIds || []);

  const units = (graded.units || [])
    .filter((u) => scoringSet.has(u.id))
    .map((u) => {
      const def = scoringMap.get(u.id);
      const unitFields = def?.fields || [];
      const userTokens = unitFields.map((fid) =>
        scopedAnswers[fid]
          ? formatChoiceToken(scopedAnswers[fid], fieldMap.get(fid))
          : "—",
      );
      const maxPts = Number(u.maxPoints ?? def?.maxPoints ?? 0);
      const expectedText = formatRuleExpected(
        def?.rule,
        fieldMap,
        unitFields,
        maxPts,
      );
      const verdict = !u.answered
        ? "unanswered"
        : u.points === u.maxPoints
          ? "correct"
          : u.points > 0
            ? "partial"
            : "incorrect";
      return {
        id: u.id,
        sectionId: u.sectionId || item.sectionId,
        question: def?.question ?? item.questions?.[0] ?? null,
        fields: [...unitFields],
        fieldLabels: unitFields.map((fid) => fieldMap.get(fid)?.label || fid),
        points: Number(u.points || 0),
        maxPoints: maxPts,
        answered: Boolean(u.answered),
        answerKey: u.answerKey || "",
        userDisplay: u.answered ? userTokens.join("") : "未解答",
        expectedDisplay: expectedText,
        verdict,
      };
    });

  const points = units.reduce((sum, u) => sum + u.points, 0);
  const maxPoints = units.reduce((sum, u) => sum + u.maxPoints, 0);
  const answered = units.some((u) => u.answered);
  const correct = units.length > 0 && units.every((u) => u.verdict === "correct");

  return {
    examId: exam.id,
    examVersion: exam.version,
    itemId: item.id,
    sectionId: item.sectionId,
    points,
    maxPoints,
    answered,
    correct,
    gradedAnswers: scopedAnswers,
    units,
  };
}

export async function submitQuickTryStats(
  exam,
  item,
  result,
  deliveryStore,
  { request = fetch, now = Date.now } = {},
) {
  const timestamp = Number(now());
  const recordId = `qt:${item.id}:${timestamp}:${Math.random().toString(36).slice(2, 8)}`;
  const deliveryRecord = {
    id: recordId,
    schemaVersion: 1,
    examId: exam.id,
    examVersion: exam.version,
    sectionIds: [item.sectionId],
    status: "graded",
    createdAt: timestamp,
    updatedAt: timestamp,
    gradedAnswers: { ...(result?.gradedAnswers || {}) },
    result: result || { points: 0, maxPoints: 0, units: [] },
    statsDelivery: {},
  };
  const statusResult = await sendUnsentUnits(exam, deliveryRecord, deliveryStore, {
    source: "quick-try",
    unitIds: item.scoringIds,
    request,
    now,
  });
  return { deliveryRecord, statusResult };
}

export function quickTryHistoryRows(indexData, historyState) {
  const itemsById = new Map((indexData?.items || []).map((it) => [it.id, it]));
  const entries = historyState?.items || {};
  const rows = [];
  for (const [itemId, entry] of Object.entries(entries)) {
    if (!entry || Number(entry.attempts || 0) <= 0) continue;
    const item = itemsById.get(itemId);
    const meta = parseQuickTryItemMeta(itemId);
    const examLabel = item?.examLabel || entry.examId || meta.examId || "";
    const sectionTitle =
      item?.sectionTitle || SECTION_TITLES[entry.sectionId || meta.sectionId] || "";
    const qs = (item?.questions || []).map((q) => `問${q}`).join("・");
    const blanks = (item?.fieldLabels || []).join("・");
    const questionParts = [sectionTitle, qs].filter(Boolean).join(" ");
    const question = blanks ? `${questionParts}（${blanks}）` : questionParts;

    const records =
      Array.isArray(entry.records) && entry.records.length > 0
        ? entry.records
        : [
            {
              answeredAt: Number(entry.lastAnsweredAt || 0),
              correct: Boolean(entry.lastCorrect),
              points:
                entry.lastPoints === undefined || entry.lastPoints === null
                  ? entry.lastCorrect
                    ? Number(item?.maxPoints || 0)
                    : 0
                  : Number(entry.lastPoints),
              maxPoints:
                entry.lastMaxPoints === undefined || entry.lastMaxPoints === null
                  ? Number(item?.maxPoints || 0)
                  : Number(entry.lastMaxPoints),
            },
          ];

    records.forEach((rec, idx) => {
      const answeredAt = Number(rec.answeredAt || 0);
      const pts = Number(rec.points || 0);
      const maxPts = Number(rec.maxPoints ?? item?.maxPoints ?? 0);
      const result = rec.correct
        ? "〇 正解"
        : pts > 0
          ? "△ 部分正答"
          : "× 不正解";
      rows.push({
        key: `${itemId}:${idx}:${answeredAt}`,
        itemId,
        item: item || {
          id: itemId,
          examId: entry.examId || meta.examId || "",
          sectionId: entry.sectionId || meta.sectionId || "",
        },
        date: answeredAt,
        exam: examLabel,
        question,
        result,
        points: pts,
        maxPoints: maxPts,
      });
    });
  }
  return rows.sort((a, b) => b.date - a.date || a.key.localeCompare(b.key));
}

