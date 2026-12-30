import {
  ANSWER_STATUSES,
  EXAM_TYPES,
  ORDER_MODES,
  SECTION_ORDER,
  groupKeyForItem,
  isQuickTryWrong,
  normalizeQuickTrySettings,
  quickTryHistorySignature,
} from "./quick-try.mjs?v=2026122002";

export const MOCK_WARM_HINT_KEY = "study-atlas:quick-try:v1:warm-hint";
export const MOCK_RETURN_SCROLL_KEY = "study-atlas:reader:v1:return-to-end";
const WARM_HINT_MAX_AGE_MS = 10 * 60 * 1000;

const ARTICLE_RETURN_RE = /^\/(archive|LectureNote|terms)\//;
const ALLOWED_RETURN_RE = /^\/(archive|LectureNote|terms|program-trace)\/|^\/info1-quiz-app\/app\//;

export function isArticleReturnPath(returnUrl, origin = globalThis.location?.origin) {
  const safe = sanitizeReturnPath(returnUrl, origin);
  if (!safe) return false;
  try {
    return ARTICLE_RETURN_RE.test(new URL(safe, origin).pathname);
  } catch {
    return false;
  }
}

export function exitLabelForReturnUrl(returnUrl, origin = globalThis.location?.origin) {
  const safe = sanitizeReturnPath(returnUrl, origin);
  if (!safe) return "演習を終了する";
  try {
    const { pathname } = new URL(safe, origin);
    if (pathname.startsWith("/program-trace/")) return "トレースへ戻る";
    if (pathname.startsWith("/info1-quiz-app/app/")) return "学習アプリへ戻る";
    return "元の記事へ戻る";
  } catch {
    return "演習を終了する";
  }
}

export function markReturnToEnd(
  returnUrl,
  {
    origin = globalThis.location?.origin,
    storage = typeof sessionStorage === "undefined" ? null : sessionStorage,
    now = Date.now(),
  } = {},
) {
  if (!isArticleReturnPath(returnUrl, origin) || !storage) return false;
  const safe = sanitizeReturnPath(returnUrl, origin);
  try {
    const parsed = new URL(safe, origin);
    storage.setItem(
      MOCK_RETURN_SCROLL_KEY,
      JSON.stringify({ pathname: parsed.pathname, ts: now }),
    );
    return true;
  } catch {
    return false;
  }
}

export function quickTryWarmKey(settings) {
  const normalized = normalizeQuickTrySettings(settings);
  return [
    normalized.examType,
    normalized.sectionIds.join(","),
    normalized.order,
    normalized.answerStatus,
  ].join("|");
}

export function sanitizeReturnPath(raw, origin = globalThis.location?.origin) {
  if (typeof raw !== "string" || !raw || !origin) return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  try {
    const parsed = new URL(raw, origin);
    if (parsed.origin !== origin) return null;
    if (!ALLOWED_RETURN_RE.test(parsed.pathname)) return null;
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return null;
  }
}

export function parseQuickTryLaunchParams(search = "", origin = globalThis.location?.origin) {
  const params = new URLSearchParams(search);
  if (params.get("mode") !== "quick" || params.get("autostart") !== "1") {
    return null;
  }
  const rawSections = (params.get("section") || params.get("sections") || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => SECTION_ORDER.includes(s));
  const rawType = params.get("type") || "all";
  const rawOrder = params.get("order") || "section-random";
  const rawStatus = params.get("status") || "all";

  const settings = normalizeQuickTrySettings({
    sectionIds: rawSections.length ? rawSections : [...SECTION_ORDER],
    examType: EXAM_TYPES.includes(rawType) ? rawType : "all",
    order: ORDER_MODES.includes(rawOrder) ? rawOrder : "section-random",
    answerStatus: ANSWER_STATUSES.includes(rawStatus) ? rawStatus : "all",
  });
  return {
    settings,
    persist: false,
    returnUrl: sanitizeReturnPath(params.get("return") || "", origin),
  };
}

export function consumeWarmHintSelection({
  items = [],
  settings,
  historyItems = {},
  storage = typeof sessionStorage === "undefined" ? null : sessionStorage,
  now = Date.now(),
} = {}) {
  if (!storage || !items.length || !settings) return null;
  let hint = null;
  try {
    const raw = storage.getItem(MOCK_WARM_HINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const targetKey = quickTryWarmKey(settings);
    if (parsed && typeof parsed === "object" && parsed.hints && typeof parsed.hints === "object") {
      hint = parsed.hints[targetKey] || null;
      if (targetKey in parsed.hints) {
        const nextHints = { ...parsed.hints };
        delete nextHints[targetKey];
        if (Object.keys(nextHints).length > 0) {
          storage.setItem(MOCK_WARM_HINT_KEY, JSON.stringify({ hints: nextHints }));
        } else {
          storage.removeItem(MOCK_WARM_HINT_KEY);
        }
      }
    } else if (parsed && typeof parsed === "object") {
      storage.removeItem(MOCK_WARM_HINT_KEY);
      hint = parsed.key === targetKey ? parsed : null;
    }
  } catch {
    try {
      storage.removeItem(MOCK_WARM_HINT_KEY);
    } catch {}
    return null;
  }
  if (!hint || typeof hint !== "object") return null;
  if (hint.key !== quickTryWarmKey(settings)) return null;
  if (hint.historySig !== quickTryHistorySignature(historyItems)) return null;
  if (typeof hint.ts === "number" && now - hint.ts > WARM_HINT_MAX_AGE_MS) return null;

  const allowedSections = new Set(settings.sectionIds);
  const basePool = items.filter(
    (item) =>
      allowedSections.has(item.sectionId) &&
      (settings.examType === "all" || item.examKind === settings.examType),
  );
  let activePool = basePool;
  if (settings.answerStatus === "wrong") {
    activePool = basePool.filter((item) => isQuickTryWrong(historyItems?.[item.id]));
  } else if (settings.answerStatus === "unanswered") {
    activePool = basePool.filter((item) => Number(historyItems?.[item.id]?.attempts || 0) === 0);
  }
  if (!activePool.length) return null;

  let minAttempts = 0;
  let candidatePool = activePool;
  if (settings.answerStatus === "all") {
    minAttempts = Infinity;
    for (const item of activePool) {
      const attempts = Number(historyItems?.[item.id]?.attempts || 0);
      if (attempts < minAttempts) minAttempts = attempts;
    }
    candidatePool = activePool.filter(
      (item) => Number(historyItems?.[item.id]?.attempts || 0) === minAttempts,
    );
  }

  const matched = candidatePool.find((item) => item.id === hint.itemId);
  if (!matched) return null;

  const groups = new Set(candidatePool.map((item) => groupKeyForItem(item)));
  return {
    item: matched,
    groupKey: groupKeyForItem(matched),
    exhausted: false,
    roundMinAttempts: minAttempts,
    roundWrapped: settings.answerStatus === "all" && minAttempts > 0,
    remainingCount: candidatePool.length,
    totalMatching: activePool.length,
    remainingGroups: groups.size,
  };
}
