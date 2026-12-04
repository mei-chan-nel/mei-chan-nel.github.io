import { GROUPS, FILES, dict, same } from "./model.mjs";
import {
  ATTEMPT,
  readExams,
  prepareExams,
  applyExams,
} from "../../mock-exams/engine/transfer.mjs";
export const QUIZ = "info1LearningRecord:v1",
  LEGACY = "info1QuizStats:v4",
  TERMS = "studyAtlasTerms:v1";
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
export function capture(s, groups = GROUPS, ops = []) {
  const out = Object.fromEntries(groups.map((g) => [g, dict()]));
  if (out.learning || out.days || out.saved) {
    const q = quiz(s);
    for (const [k, r] of Object.entries(q.q)) {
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
    if (out.days && Array.isArray(q.d))
      for (const day of q.d)
        if (/^\d{8}$/.test(String(day))) out.days[day] = true;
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
  applyExams(s, prepared, locks);
  if (changed.length && typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent("atlas:applied", { detail: changed }));
}
export function clearDevice(s, uid) {
  const fixed = new Set([
    QUIZ,
    LEGACY,
    TERMS,
    ...Object.values(libraries).map((x) => x[0]),
    "mei-program-studio:v1:draft",
    "interactive-lab:logic-circuit:v1",
    "mei-interactive-flowchart:v1:draft",
    "study-atlas-cpu-memory-v1",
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
