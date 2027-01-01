import { GROUPS, FILES, dict, same } from "./model.mjs";
import {
  ATTEMPT,
  readExams,
  prepareExams,
  applyExams,
} from "../../mock-exams/engine/transfer.mjs";
export const QUIZ = "info1LearningRecord:v1",
  QUIZ_LAST_CHOICE = "info1LearningLastChoice:v1",
  LEGACY = "info1QuizStats:v4",
  TERMS = "studyAtlasTerms:v1",
  QUICK_TRY_HISTORY = "study-atlas:quick-try:v1:history";

function readQuickTryState(s) {
  for (const k of [QUICK_TRY_HISTORY, `${QUICK_TRY_HISTORY}:backup`]) {
    try {
      const raw = s.getItem(k);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && parsed.items) return parsed;
    } catch {
      /* fall back to backup or empty */
    }
  }
  return { schemaVersion: 1, items: {} };
}

function captureQuickTry(s) {
  const state = readQuickTryState(s);
  const out = {};
  for (const [id, entry] of Object.entries(state.items || {})) {
    if (!entry || typeof entry !== "object") continue;
    const historyStr =
      typeof entry.history === "string" && /^[01]*$/.test(entry.history)
        ? entry.history
        : "";
    const attempts = historyStr ? historyStr.length : Number(entry.attempts || 0);
    const correct = historyStr
      ? (historyStr.match(/1/g) || []).length
      : Number(entry.correct || 0);
    if (attempts <= 0) continue;
    const lastCorrect =
      attempts > 0
        ? typeof entry.lastCorrect === "boolean"
          ? entry.lastCorrect
            ? 1
            : 0
          : historyStr
            ? historyStr[historyStr.length - 1] === "1"
              ? 1
              : 0
            : 0
        : -1;
    out[id] = [
      attempts,
      correct,
      lastCorrect,
      Number(entry.lastAnsweredAt || 0),
      historyStr,
    ];
  }
  return out;
}

function parseQuickTryIds(itemId) {
  const match = /^(\d{3}|\d{4}(?:Honshi|Tuishi))-(q[1-4][ab]?)-/.exec(
    String(itemId || ""),
  );
  return match ? { examId: match[1], sectionId: match[2] } : { examId: "", sectionId: "" };
}

function applyQuickTry(s, incoming) {
  if (!incoming || typeof incoming !== "object") return;
  const prev = readQuickTryState(s);
  const nextItems = {};
  for (const [id, tuple] of Object.entries(incoming)) {
    if (!Array.isArray(tuple) || Number(tuple[0] || 0) <= 0) continue;
    const attempts = Number(tuple[0] || 0);
    const correct = Number(tuple[1] || 0);
    const lastCorrect = Number(tuple[2]) === 1;
    const lastAnsweredAt = Number(tuple[3] || 0);
    const history = typeof tuple[4] === "string" ? tuple[4] : "";
    const old = prev.items?.[id];
    const meta = parseQuickTryIds(id);
    const keepDetails =
      old &&
      Number(old.lastAnsweredAt || 0) === lastAnsweredAt &&
      Number(old.attempts || 0) === attempts &&
      String(old.history || "") === history;
    const scoringIds = Array.isArray(old?.scoringIds) ? [...old.scoringIds] : [];
    const wrong = attempts > 0 && !lastCorrect;
    const wrongScoringIds = wrong
      ? keepDetails && Array.isArray(old?.wrongScoringIds) && old.wrongScoringIds.length
        ? [...old.wrongScoringIds]
        : [...scoringIds]
      : [];
    nextItems[id] = {
      attempts,
      correct,
      lastCorrect,
      wrong,
      wrongScoringIds,
      lastAnsweredAt,
      history,
      examId: old?.examId || meta.examId,
      examVersion: old?.examVersion ?? null,
      sectionId: old?.sectionId || meta.sectionId,
      scoringIds,
      lastAnswers: keepDetails && old?.lastAnswers ? { ...old.lastAnswers } : {},
      lastPoints: keepDetails ? (old?.lastPoints ?? null) : null,
      lastMaxPoints: keepDetails ? (old?.lastMaxPoints ?? null) : null,
      records: keepDetails && Array.isArray(old?.records) ? [...old.records] : [],
    };
  }
  const prevCompact = captureQuickTry(s);
  const nextCompact = {};
  for (const [id, e] of Object.entries(nextItems)) {
    nextCompact[id] = [
      e.attempts,
      e.correct,
      e.lastCorrect ? 1 : 0,
      e.lastAnsweredAt,
      e.history,
    ];
  }
  if (JSON.stringify(prevCompact) === JSON.stringify(nextCompact)) return;
  if (Object.keys(nextItems).length === 0) {
    s.removeItem(QUICK_TRY_HISTORY);
    s.removeItem(`${QUICK_TRY_HISTORY}:backup`);
  } else {
    const serialized = JSON.stringify({ schemaVersion: 1, items: nextItems });
    s.setItem(QUICK_TRY_HISTORY, serialized);
    try {
      s.setItem(`${QUICK_TRY_HISTORY}:backup`, serialized);
    } catch {
      /* ignore backup quota failure */
    }
  }
}
export const libraries = {
  programs: ["mei-program-studio:v1:saved", 100],
  circuit: ["interactive-lab:logic-circuit:saved:v1", 100],
  flow: ["mei-interactive-flowchart:v1:saved", 100],
  cpu: ["study-atlas-cpu-memory:saved:v1", 50],
};
const toCount = (value) =>
  Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0;
const read = (s, k) => JSON.parse(s.getItem(k) || "null");
function quiz(s) {
  const q = read(s, QUIZ);
  if (q) {
    if (q.v !== 1 || !q.q || typeof q.q !== "object")
      throw Error("学習記録の形式を確認してください。");
    return q;
  }
  const records = dict();
  for (const [id, old] of Object.entries(read(s, LEGACY) || {})) {
    const attempts = toCount(old?.attempts);
    if (attempts)
      records[id] = [
        attempts,
        Math.min(attempts, toCount(old?.correct)),
        -1,
        0,
        "",
        0,
      ];
  }
  return { v: 1, d: [], q: records };
}
function terms(s) {
  const d = read(s, TERMS);
  if (d && (d.v !== 1 || !d.terms || typeof d.terms !== "object"))
    throw Error("用語の保存形式を確認してください。");
  return d || { v: 1, terms: {} };
}
function captureChoices(s, quizDoc = null) {
  const out = dict();
  let raw = null;
  try {
    raw = read(s, QUIZ_LAST_CHOICE);
  } catch {
    return out;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [questionId, value] of Object.entries(raw)) {
    const id = String(questionId || "").trim();
    if (!id) continue;
    const fallbackTime = Number(quizDoc?.q?.[id]?.[3]) || 0;
    let choice = "";
    let time = fallbackTime;
    if (Array.isArray(value)) {
      choice = typeof value[0] === "string" ? value[0].trim() : "";
      const parsedTime = Number(value[1]);
      time = Number.isFinite(parsedTime) ? Math.max(0, parsedTime) : fallbackTime;
    } else if (typeof value === "string") {
      choice = value.trim();
    }
    if (choice) out[id] = [choice, time];
  }
  return out;
}
function applyChoices(s, incoming) {
  const next = dict();
  for (const [questionId, value] of Object.entries(incoming || {})) {
    const id = String(questionId || "").trim();
    if (!id) continue;
    if (Array.isArray(value) && typeof value[0] === "string" && value[0].trim()) {
      const parsedTime = Number(value[1]);
      next[id] = [value[0].trim(), Number.isFinite(parsedTime) ? Math.max(0, parsedTime) : 0];
    } else if (typeof value === "string" && value.trim()) {
      next[id] = [value.trim(), 0];
    }
  }
  if (Object.keys(next).length === 0) s.removeItem(QUIZ_LAST_CHOICE);
  else s.setItem(QUIZ_LAST_CHOICE, JSON.stringify(next));
}
export function capture(s, groups = GROUPS, ops = []) {
  const out = Object.fromEntries(groups.map((g) => [g, dict()]));
  let quizDoc = null;
  if (out.learning || out.days || out.saved || out.choices) {
    quizDoc = quiz(s);
    if (out.learning || out.days || out.saved) {
      for (const [k, r] of Object.entries(quizDoc.q)) {
        if (!Array.isArray(r)) throw Error("解答記録を読み取れません。");
        const attempts = toCount(r[0]);
        if (out.learning && attempts > 0) {
          const time = Number(r[3]);
          out.learning[k] = [
            attempts,
            Math.min(attempts, toCount(r[1])),
            r[2] === 1 || r[2] === 0 ? r[2] : -1,
            Number.isFinite(time) ? Math.max(0, time) : 0,
            String(r[4] || "").replace(/[^01]/g, ""),
          ];
        }
        if (out.saved && r[5] === 1) out.saved[k] = true;
      }
      if (out.days && Array.isArray(quizDoc.d))
        for (const day of quizDoc.d)
          if (/^\d{8}$/.test(String(day))) out.days[day] = true;
    }
    if (out.choices) out.choices = captureChoices(s, quizDoc);
  }
  if (out.read || out.favorite)
    for (const [tag, v] of Object.entries(terms(s).terms))
      for (const g of ["read", "favorite"])
        if (out[g] && v[g]) out[g][tag] = true;
  for (const g of FILES.filter((g) => out[g])) {
    const arr = read(s, libraries[g][0]) || [];
    if (!Array.isArray(arr)) throw Error("作品の保存一覧を読み取れません。");
    for (const r of arr) {
      if (
        !r ||
        typeof r.id !== "string" ||
        (!r.document && !r.draft) ||
        Object.hasOwn(out[g], r.id)
      )
        throw Error("作品の保存形式を確認してください。");
      out[g][r.id] = r;
    }
  }
  if (out.exams || out.pauses) {
    const exam = readExams(s, ops);
    for (const g of ["exams", "pauses"]) if (out[g]) out[g] = exam[g];
  }
  if (out.quicktry) out.quicktry = Object.assign(dict(), captureQuickTry(s));
  return out;
}
export async function prepare(before, after, uploads = []) {
  for (const g of FILES.filter(
    (g) => after[g] && (uploads.includes(g) || !same(before[g], after[g])),
  )) {
    const rows = Object.values(after[g]);
    if (rows.length > libraries[g][1])
      throw Error(
        "引き継ぎ後の件数が保存上限を超えます。作品を書き出して件数を整理してください。",
      );
    const s = { getItem: () => JSON.stringify(rows) };
    if (g === "programs")
      new (
        await import("../../program-trace/studio/storage.js")
      ).ProgramStorage(s).list();
    if (g === "circuit")
      new (
        await import("../../lab/logic-circuit/documents.mjs")
      ).CircuitStorage(s).list();
    if (g === "flow")
      new (await import("../../lab/flowchart/documents.mjs")).FlowStorage(
        s,
      ).list();
    if (g === "cpu")
      (await import("../../lab/cpu-memory/documents.mjs")).readPrograms(s);
  }
  return after.exams ? prepareExams(before, after) : new Map();
}
export function applyLocal(s, before, after, prepared, locks) {
  const changed = Object.keys(after).filter((g) => !same(before[g], after[g]));
  if (changed.some((g) => ["learning", "days", "saved"].includes(g))) {
    const all = { ...capture(s, ["learning", "days", "saved"]), ...after },
      q = dict();
    for (const id of new Set([
      ...Object.keys(all.learning),
      ...Object.keys(all.saved),
    ]))
      q[id] = [
        ...(all.learning[id] || [0, 0, -1, 0, ""]),
        all.saved[id] ? 1 : 0,
      ];
    s.setItem(
      QUIZ,
      JSON.stringify({ v: 1, q, d: Object.keys(all.days).sort() }),
    );
    s.removeItem(LEGACY);
  }
  if (changed.includes("choices")) applyChoices(s, after.choices || {});
  if (changed.some((g) => ["read", "favorite"].includes(g))) {
    const doc = terms(s);
    doc.terms = Object.assign(dict(), doc.terms);
    for (const g of changed.filter((g) => g === "read" || g === "favorite"))
      for (const k of new Set([
        ...Object.keys(before[g]),
        ...Object.keys(after[g]),
      ])) {
        if (!!before[g][k] === !!after[g][k]) continue;
        const state = (doc.terms[k] ||= {});
        state[g] = !!after[g][k];
        if (g === "read") {
          state.manualUnread = !state.read;
          if (!state.read)
            Object.assign(state, { time: 0, reach: 0, coverage: [] });
        }
      }
    s.setItem(TERMS, JSON.stringify(doc));
  }
  for (const g of FILES.filter((g) => changed.includes(g)))
    s.setItem(libraries[g][0], JSON.stringify(Object.values(after[g])));
  if (changed.includes("quicktry")) applyQuickTry(s, after.quicktry || {});
  applyExams(s, prepared, locks);
  if (changed.length && typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent("atlas:applied", { detail: changed }));
}
export function clearDevice(s, uid) {
  const fixed = new Set([
    QUIZ,
    QUIZ_LAST_CHOICE,
    LEGACY,
    TERMS,
    ...Object.values(libraries).map((x) => x[0]),
    "mei-program-studio:v1:draft",
    "interactive-lab:logic-circuit:v1",
    "mei-interactive-flowchart:v1:draft",
    "study-atlas-cpu-memory-v1",
    QUICK_TRY_HISTORY,
    QUICK_TRY_HISTORY + ":backup",
    "atlas-transfer:state:" + uid,
  ]);
  const keys = Array.from({ length: s.length }, (_, i) => s.key(i));
  for (const k of keys)
    if (
      fixed.has(k) ||
      k?.startsWith(ATTEMPT) ||
      k?.startsWith("atlas-transfer:dirty:" + uid + ":")
    )
      s.removeItem(k);
}
