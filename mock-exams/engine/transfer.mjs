import { same } from "../../assets/transfer/model.mjs";
import { compact } from "./checkpoint.mjs";
import { AttemptStore, compatibleVersion, restoreAttempt } from "./attempt.mjs";
export const ATTEMPT = "study-atlas:mock-exams:v1:attempt:";

export function readExams(s, ops) {
  const exams = Object.create(null),
    pauses = Object.create(null);
  for (const a of new AttemptStore(s).list()) {
    if (a.isSample) continue;
    if (a.result && (a.gradedAnswers || a.status === "graded")) {
      exams[a.id] = compact(a, "graded");
    }
    if (
      a.status === "paused" &&
      !a.localOnlyPause &&
      (!pauses[a.examId] || pauses[a.examId].updatedAt < a.updatedAt)
    )
      pauses[a.examId] = compact(a, "paused");
  }
  for (const op of ops) {
    if (op.group !== "pauses") continue;
    if (op.action === "delete") {
      if (pauses[op.key]?.id === op.attempt) delete pauses[op.key];
    } else if (
      op.pause &&
      (!pauses[op.key] || pauses[op.key].updatedAt <= op.pause.updatedAt)
    )
      pauses[op.key] = op.pause;
  }
  return { exams, pauses };
}
const documents = new Map();
async function definition(a) {
  const version = compatibleVersion(a.examId, a.examVersion),
    id = a.examId + ":" + version;
  if (!documents.has(id))
    documents.set(
      id,
      (async () => {
        const url = new URL("../catalog.json", import.meta.url);
        const json = async (u) => {
          const r = await fetch(u);
          if (!r.ok) throw Error("受験データに対応する模試を取得できません。");
          return r.json();
        };
        const entries = await json(url),
          e = entries.find((e) => e.id === a.examId);
        const item =
          e?.version === version
            ? e
            : e?.versions?.find((i) => i.version === version);
        if (!item)
          throw Error("受験履歴に対応する模試の版を確認してください。");
        return json(new URL(item.manifest, url));
      })().catch((e) => {
        documents.delete(id);
        throw e;
      }),
    );
  return documents.get(id);
}
export async function prepareExams(before, after) {
  const changed = new Set(),
    suspended = new Map(Object.values(after.pauses).map((a) => [a.id, a]));
  for (const g of ["exams", "pauses"])
    for (const k of new Set([
      ...Object.keys(before[g]),
      ...Object.keys(after[g]),
    ])) {
      const a = before[g][k],
        b = after[g][k];
      if (same(a, b)) continue;
      if (a) changed.add(a.id);
      if (b) changed.add(b.id);
    }
  const records = new Map();
  for (const id of changed) {
    const grade = after.exams[id],
      pause = suspended.get(id),
      a = pause || grade;
    if (!a) {
      records.set(id, null);
      continue;
    }
    const restored = restoreAttempt(await definition(a), {
      ...a,
      schemaVersion: 1,
      status: pause ? "paused" : "graded",
      startedAt: null,
      showCorrectness: !pause,
      result: grade ? true : null,
      gradedAnswers: grade?.answers,
    });
    if (grade && pause) {
      restored.gradeUpdatedAt = grade.updatedAt;
      restored.gradeElapsedMs = grade.elapsedMs;
      if (grade.mode === "timed" && pause.mode !== grade.mode)
        restored.gradeBeforeExtension = true;
    }
    if (restored.sectionIds.includes(a.resumeSectionId))
      restored.resumeSectionId = a.resumeSectionId;
    records.set(id, restored);
  }
  return records;
}
export function applyExams(storage, records, activeLocks) {
  const store = new AttemptStore(storage);
  for (const [id, a] of records) {
    const existing = store.load(id);
    if (
      existing?.status === "active" &&
      (!activeLocks ||
        activeLocks.has("study-atlas-mock-" + id) ||
        !a ||
        existing.updatedAt >= a.updatedAt)
    )
      continue;
    if (
      existing?.localOnlyPause &&
      existing.status === "paused" &&
      (!a || existing.updatedAt >= a.updatedAt)
    )
      continue;
    const key = ATTEMPT + id;
    if (!a) {
      storage.removeItem(key);
      storage.removeItem(key + ":backup");
      continue;
    }
    a.statsDelivery = { ...existing?.statsDelivery };
    for (const unit of a.result?.units || [])
      if (unit.answered && !a.statsDelivery[unit.id])
        a.statsDelivery[unit.id] = {
          state: "unknown",
          attemptedAt: a.updatedAt,
        };
    a.review = existing?.review || null;
    // Preserve the exam application's pre-existing recovery mirror and avoid
    // calling its user-initiated discard/checkpoint path during a remote import.
    const data = JSON.stringify(a);
    storage.setItem(key + ":backup", data);
    storage.setItem(key, data);
  }
}
