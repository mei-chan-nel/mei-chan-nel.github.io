export function compact(a, status) {
  const fields = [
    "id",
    "examId",
    "examVersion",
    "mode",
    "sectionIds",
    "createdAt",
    "updatedAt",
    "elapsedMs",
    "revision",
    "originalMode",
    "continuedAfterDeadline",
    "gradingKind",
  ];
  const out = Object.fromEntries(
    fields.filter((k) => a[k] !== undefined).map((k) => [k, a[k]]),
  );
  if (status === "graded") {
    out.answers = a.gradedAnswers || a.answers;
    if (a.status !== "graded") {
      out.updatedAt = a.gradeUpdatedAt ?? a.createdAt;
      out.elapsedMs = a.gradeElapsedMs ?? 0;
      if (a.gradeBeforeExtension) {
        out.mode = "timed";
        delete out.originalMode;
        delete out.continuedAfterDeadline;
      }
    }
  } else {
    out.answers = a.answers;
    if (a.flags?.length) out.flags = a.flags;
    if (a.resumeSectionId) out.resumeSectionId = a.resumeSectionId;
  }
  return out;
}

export function checkpoint(a) {
  const changes = globalThis.StudyAtlasChanges;
  if (!changes || a.isSample) return;
  if (a.discardedAt || a.status === "graded") {
    changes.mark("exams", a.id, a.discardedAt ? "delete" : "put");
    changes.mark("pauses", a.examId, "delete", { attempt: a.id });
  } else if (a.status === "paused") {
    changes.mark("pauses", a.examId, "put", {
      attempt: a.id,
      pausedAt: a.updatedAt,
    });
  }
}

// Keep the last unsent, explicitly paused answers only when resuming would
// replace their native record. Acknowledging that checkpoint removes this copy.
export function preservePendingPause(previous) {
  const changes = globalThis.StudyAtlasChanges;
  const op = changes?.pendingPause?.(previous.examId);
  if (
    op?.action === "put" &&
    op.attempt === previous.id &&
    op.pausedAt === previous.updatedAt &&
    !op.pause
  )
    changes.mark("pauses", previous.examId, "put", {
      attempt: previous.id,
      pausedAt: previous.updatedAt,
      pause: compact(previous, "paused"),
    });
}
