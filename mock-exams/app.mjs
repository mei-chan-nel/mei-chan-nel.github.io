import { checkpoint } from "./engine/checkpoint.mjs";
import { defaultCatalogView, renderCatalogContents } from "./ui/catalog-page.mjs?v=2026122002";
import {
  grade,
  normalize,
  validateExam,
  calculateStats,
} from "./engine/scoring.mjs";
import {
  AttemptStore,
  createAttempt,
  elapsed,
  pause,
  resume,
  submit,
  createReviewSnapshot,
  restoreAttempt,
  compatibleVersion,
} from "./engine/attempt.mjs";
import { fitBookFrame } from "./ui/book-frame.mjs";
import { bookFrameSrcdoc } from "./ui/book-srcdoc.mjs";
import { prepareBookDocument, updateTableHints } from "./ui/book-document.mjs";
import { sendUnsentUnits } from "./engine/submission.mjs?v=2026121802";
import { loadResultStats, preloadResultStats } from "./engine/stats.mjs?v=2026122403";
import { trackExamAction, trackQuickTryGrade } from "./analytics.mjs";
import { catalogSections, isInterrupted, examLabel } from "./engine/catalog.mjs";
import {
  SECTION_ORDER,
  QuickTrySettingsStore,
  QuickTryHistoryStore,
  QuickTryDeliveryStore,
  normalizeQuickTrySettings,
  buildQuickTryItemsFromSummary,
  quickTryChunkPaths,
  resolveEffectiveQuickTrySettings,
  quickTryHistorySignature,
  selectNextQuickTryItem,
  groupKeyForItem,
  gradeQuickTryItem,
  submitQuickTryStats,
  isQuickTryWrong,
} from "./engine/quick-try.mjs?v=2026122002";
import {
  exitLabelForReturnUrl,
  markReturnToEnd,
  parseQuickTryLaunchParams,
  sanitizeReturnPath,
} from "./engine/quick-try-launch.mjs?v=2026123007";
import {
  shouldAutoPrefetch,
  scheduleIdleWork,
  fetchExamManifest,
  fetchSectionDocument,
  fetchQuickTryChunk,
  prefetchQuickTryProblem,
  prefetchQuickTryExplanation,
  prefetchExamSection,
} from "./engine/prefetch.mjs?v=2026122002";
import { renderQuickTryWorkspace } from "./ui/quick-try-view.mjs?v=2026123001";
const emptyGridState = () => ({
  sort: { key: "date", direction: "desc" },
  filters: {},
});
function sliceResult(result, sid) {
  if (!sid || !result) return result;
  const sections = result.sections.filter((s) => s.id === sid),
    units = result.units.filter((u) => u.sectionId === sid);
  return {
    ...result,
    sections,
    units,
    points: units.reduce((n, u) => n + u.points, 0),
    maxPoints: units.reduce((n, u) => n + u.maxPoints, 0),
  };
}
let historyModulesPromise = null,
  historyUiModule = null,
  quickTryHistoryPromise = null,
  pairedReadingPromise = null,
  readingProblemPromise = null,
  interleavedReadingPromise = null;
const loadHistoryModules = () =>
  (historyModulesPromise ||= Promise.all([
    import("./engine/history-grid.mjs"),
    import("./ui/history-grid.mjs").then((mod) => {
      historyUiModule = mod;
      return mod;
    }),
  ]));
const loadQuickTryHistoryModule = () =>
  (quickTryHistoryPromise ||= import("./ui/quick-try-history.mjs"));
const loadPairedReadingModule = () =>
  (pairedReadingPromise ||= import("./ui/paired-reading.mjs"));
const loadReadingProblemModule = () =>
  (readingProblemPromise ||= import("./ui/reading-problem.mjs"));
const loadInterleavedReadingModule = () =>
  (interleavedReadingPromise ||= import("./ui/interleaved-reading.mjs"));
const closeLoadedHistoryMenu = () => historyUiModule?.closeHistoryMenu?.();
const $ = (s) => document.querySelector(s),
  app = $("#app"),
  store = new AttemptStore(),
  quickSettingsStore = new QuickTrySettingsStore(),
  quickHistoryStore = new QuickTryHistoryStore(),
  quickDeliveryStore = new QuickTryDeliveryStore();
let catalog = [],
  exam,
  base,
  attempt,
  sectionId,
  reviewing = false,
  solution = false,
  frame,
  selectedField,
  frameObserver,
  releaseLock,
  uiSequence = 0;
let activeAnchor = null,
  bookReady = Promise.resolve(),
  historyExpanded = false,
  readingMode = false,
  secondaryObserver = null,
  readingAlignment = null,
  quickSettings = quickSettingsStore.load(),
  quickTryIndexPromise = null,
  quickSummaryItems = [],
  quickReservedFirst = null,
  cancelCatalogWarmup = null,
  cancelQuickSessionPrefetch = null,
  cancelWorkspacePrefetch = null,
  quickSession = null,
  quickHistoryGridState = emptyGridState();
const quickSummaryEl = $("#quick-try-summary");
const quickTrySummary = quickSummaryEl
  ? JSON.parse(quickSummaryEl.textContent)
  : { total: 0, byExamType: { all: 0, original: 0, past: 0 }, byKey: {} };
const catalogView = defaultCatalogView();
const circle = (value) => "⓪①②③④⑤⑥⑦⑧⑨ⓐⓑⓒⓓⓔⓕ"[parseInt(value,16)] || value;
const resetTop = () =>
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
let reviewState = null;
let navigationContext = {
  origin: "catalog",
  reviewReturn: null,
  readingReturn: null,
};
let rootPositions = { catalog: 0, history: 0 };
let historyTableScroll = 0;
let navigationReplay = false,
  navigationReady = false,
  documentLeaving = false;
const navigationKey = "study-atlas:mock-exams:navigation:v1";
const viewScrollPositions = new Map();
window.history.scrollRestoration = "manual";
const restoreScroll = (top = 0) =>
  requestAnimationFrame(() =>
    window.scrollTo({ top, left: 0, behavior: "instant" }),
  );
function setView(view) {
  if (documentLeaving) return;
  closeLoadedHistoryMenu();
  readingAlignment?.();
  readingAlignment = null;
  if (view !== "catalog") {
    cancelCatalogWarmup?.();
    cancelCatalogWarmup = null;
  }
  if (view !== "workspace") {
    cancelWorkspacePrefetch?.();
    cancelWorkspacePrefetch = null;
  }
  const previous = document.body.dataset.view;
  if (previous === "quick-try" && view !== "quick-try") {
    cancelQuickSessionPrefetch?.();
    cancelQuickSessionPrefetch = null;
    quickSession?.view?.destroy?.();
  }
  if (!navigationReplay && previous === "history")
    historyTableScroll = $(".history-page .table-wrap")?.scrollLeft || 0;
  if (
    !navigationReplay &&
    previous !== view &&
    ["catalog", "history"].includes(previous)
  )
    rootPositions[previous] = window.scrollY;
  document.body.dataset.view = view;
  const kind =
    view === "workspace"
      ? readingMode
        ? navigationContext.readingUnitId
          ? "reading-problem"
          : "reading"
        : reviewing
          ? "review"
          : "workspace"
      : view;
  const state = {
    view: kind,
    id: kind === "quick-try" ? null : attempt?.id || null,
    quickItemId: kind === "quick-try" ? quickSession?.item?.id || null : null,
    quickSingleRetry: kind === "quick-try" ? Boolean(quickSession?.isSingleRetry) : false,
    sectionId,
    context: structuredClone(navigationContext),
    roots: { ...rootPositions },
    catalog: { ...catalogView },
    filter: historyFilter,
    grids: structuredClone(historyGrids),
    scrollY: window.scrollY,
    historyTableScroll,
    expanded: historyExpanded,
  };
  const old = window.history.state?.studyAtlasMock;
  const same =
    old?.view === kind &&
    (kind === "quick-try" || old?.id === state.id);
  const finalGrade =
    kind === "results" &&
    old?.view === "workspace" &&
    old?.id === state.id &&
    attempt?.status === "graded" &&
    attempt?.gradingKind !== "interim";
  state.entryKey =
    (same || navigationReplay || finalGrade) && old?.entryKey
      ? old.entryKey
      : crypto.randomUUID();
  if (!navigationReplay && old?.entryKey)
    viewScrollPositions.set(old.entryKey, window.scrollY);
  state.parent =
    same || navigationReplay || finalGrade
      ? old?.parent || null
      : old
        ? { view: old.view, id: old.id }
        : null;
  const fragment =
    view === "catalog"
      ? ""
      : view === "history"
        ? "#history"
        : view === "quick-try"
          ? "#quick-try"
          : "#" + state.id;
  if (!navigationReady || navigationReplay || same || finalGrade)
    window.history.replaceState(
      { studyAtlasMock: state },
      "",
      fragment || location.pathname + location.search,
    );
  else {
    if (old)
      window.history.replaceState(
        {
          studyAtlasMock: {
            ...old,
            scrollY: window.scrollY,
            historyTableScroll,
            roots: { ...rootPositions },
          },
        },
        "",
        location.href,
      );
    window.history.pushState(
      { studyAtlasMock: state },
      "",
      fragment || location.pathname + location.search,
    );
  }
  navigationReady = true;
  try {
    sessionStorage.setItem(navigationKey, JSON.stringify(state));
  } catch {}
}
function returnToParent(view) {
  if (documentLeaving) return false;
  const parent = window.history.state?.studyAtlasMock?.parent;
  if (
    parent?.view !== view ||
    (!["catalog", "history"].includes(view) && parent.id !== attempt?.id)
  )
    return false;
  const current = window.history.state.studyAtlasMock;
  window.history.replaceState(
    { studyAtlasMock: { ...current, scrollY: window.scrollY } },
    "",
    location.href,
  );
  window.history.back();
  return true;
}
function captureOrigin() {
  if (!navigationReplay)
    navigationContext = {
      origin: document.body.dataset.view === "history" ? "history" : "catalog",
      reviewReturn: null,
      readingReturn: null,
    };
}
function reviewBackLabel() {
  return navigationContext.reviewReturn?.view === "results"
    ? "採点結果に戻る"
    : "学習履歴に戻る";
}
function readingBackLabel() {
  if (navigationContext.readingUnitId) return "解説に戻る";
  return navigationContext.readingReturn?.view === "review"
    ? "復習に戻る"
    : "採点結果に戻る";
}
function openReview() {
  if (!attempt?.result) return;
  if (!navigationReplay)
    navigationContext.reviewReturn = {
      view: document.body.dataset.view === "history" ? "history" : "results",
      scrollY: window.scrollY,
    };
  reviewState = createReviewSnapshot(attempt);
  reviewing = true;
  readingMode = false;
  solution = false;
  renderWorkspace();
  resetTop();
}
function backFromReview() {
  const target = navigationContext.reviewReturn || { view: "history" };
  if (returnToParent(target.view)) return;
  if (target.view === "history") return leave("history");
  reviewing = false;
  reviewState = null;
  renderResults();
  restoreScroll(target.scrollY);
}
function openReading() {
  if (!navigationReplay) {
    navigationContext.readingUnitId = null;
    navigationContext.readingUnitIds = null;
    navigationContext.problemReturn = null;
    navigationContext.readingReturn = {
      view: reviewing ? "review" : "results",
      sectionId,
      scrollY: window.scrollY,
    };
  }
  readingMode = true;
  solution = true;
  renderWorkspace();
  resetTop();
}
function openReadingProblem(unitIds) {
  const unitId = unitIds[0];
  const unit = exam.scoring.find(
    (u) => u.id === unitId && u.sectionId === sectionId,
  );
  if (!unit || !readingMode) return;
  navigationContext.problemReturn = { sectionId, scrollY: window.scrollY };
  navigationContext.readingUnitId = unitId;
  navigationContext.readingUnitIds = unitIds;
  solution = false;
  renderWorkspace();
  resetTop();
}
function backFromReadingProblem() {
  if (returnToParent("reading")) return;
  const target = navigationContext.problemReturn;
  navigationContext.readingUnitId = null;
  sectionId = target?.sectionId || sectionId;
  solution = true;
  renderWorkspace();
  bookReady.then(() => restoreScroll(target?.scrollY || 0));
}
function backFromReading() {
  if (navigationContext.readingUnitId) return backFromReadingProblem();
  const target = navigationContext.readingReturn || { view: "results" };
  if (returnToParent(target.view)) return;
  readingMode = false;
  solution = false;
  sectionId = target.sectionId || sectionId;
  reviewing = target.view === "review";
  if (reviewing) {
    reviewState ||= createReviewSnapshot(attempt);
    renderWorkspace();
    bookReady.then(() => restoreScroll(target.scrollY));
  } else {
    renderResults();
    restoreScroll(target.scrollY);
  }
}
async function restoreNavigation(state) {
  const targetScroll =
    viewScrollPositions.get(state?.entryKey) ?? state?.scrollY;
  navigationReplay = true;
  try {
    closeAnswer();
    $("#action-dialog").close();
    $("#figure-dialog").close();
    if (!pauseActiveAttempt(attempt?.mode === "timed")) {
      // popstate has already changed the URL. Restore the active entry before
      // offering a retry, keeping the current DOM and the attempt lock.
      navigationReplay = false;
      setView("workspace");
      offerSaveRetry(() => window.history.back());
      return;
    }
    frameObserver?.disconnect();
    secondaryObserver?.disconnect();
    quickSession?.view?.destroy?.();
    quickSession = null;
    releaseLock?.();
    releaseLock = null;
    attempt = null;
    reviewing = false;
    readingMode = false;
    solution = false;
    reviewState = null;
    const ctx = state?.context;
    navigationContext = {
      origin: ctx?.origin === "history" ? "history" : "catalog",
      reviewReturn: ctx?.reviewReturn || { view: "history" },
      readingReturn: ctx?.readingReturn || { view: "results" },
      scopeSectionId: ctx?.scopeSectionId || null,
      readingUnitId: ctx?.readingUnitId || null,
      readingUnitIds: ctx?.readingUnitIds || null,
      problemReturn: ctx?.problemReturn || null,
      returnUrl: sanitizeReturnPath(ctx?.returnUrl || "", location.origin),
      sessionQuickSettings: ctx?.sessionQuickSettings
        ? normalizeQuickTrySettings(ctx.sessionQuickSettings)
        : null,
    };
    historyTableScroll = Number(state?.historyTableScroll) || 0;
    historyExpanded = !!state?.expanded;
    rootPositions = {
      catalog: Number(state?.roots?.catalog) || 0,
      history: Number(state?.roots?.history) || 0,
    };
    if (["all", "full", "section", "quick"].includes(state?.filter))
      historyFilter = state.filter;
    if (state?.grids)
      for (const mode of ["all", "full", "section"])
        if (state.grids[mode]?.sort && state.grids[mode]?.filters)
          historyGrids[mode] = structuredClone(state.grids[mode]);
    if (["quick", "full", "section"].includes(state?.catalog?.mode))
      Object.assign(catalogView, state.catalog);
    const savedAttempt = state?.id ? store.load(state.id) : null;
    const interruptedTimedWorkspace =
      state?.view === "workspace" &&
      savedAttempt?.mode === "timed" &&
      savedAttempt.status === "paused";
    if (state?.view === "quick-try") {
      const targetItem = state?.quickItemId
        ? (await ensureQuickTryItems()).find((x) => x.id === state.quickItemId) || null
        : null;
      const restoreSettings = navigationContext.sessionQuickSettings || quickSettings;
      await startQuickTry(restoreSettings, targetItem, navigationContext.origin, null, {
        persist: !navigationContext.sessionQuickSettings,
        returnUrl: navigationContext.returnUrl,
        singleRetry: Boolean(state?.quickSingleRetry),
      });
    } else if (
      state?.view === "history" ||
      (interruptedTimedWorkspace && navigationContext.origin === "history")
    )
      renderHistory();
    else if (interruptedTimedWorkspace) renderCatalog();
    else if (savedAttempt) {
      await openAttempt(
        state.id,
        state.view === "review"
          ? "review"
          : state.view === "workspace"
            ? "resume"
            : "result",
      );
      if (!attempt) {
        if (navigationContext.origin === "history") renderHistory();
        else renderCatalog();
        return;
      }
      if (exam.sections.some((s) => s.id === state.sectionId))
        sectionId = state.sectionId;
      if (["reading", "reading-problem"].includes(state.view)) {
        reviewing = navigationContext.readingReturn.view === "review";
        if (reviewing) reviewState = createReviewSnapshot(attempt);
        readingMode = true;
        solution = state.view !== "reading-problem";
        if (state.view === "reading") navigationContext.readingUnitId = null;
        renderWorkspace();
      } else if (
        ["review", "workspace"].includes(state.view) &&
        document.body.dataset.view === "workspace"
      )
        renderWorkspace();
      if (document.body.dataset.view === "workspace") await bookReady;
    } else renderCatalog();
    const scrollY = targetScroll ?? rootPositions[state?.view] ?? 0;
    const current = window.history.state?.studyAtlasMock;
    if (current) {
      const saved = { ...current, scrollY };
      window.history.replaceState({ studyAtlasMock: saved }, "", location.href);
      try {
        sessionStorage.setItem(navigationKey, JSON.stringify(saved));
      } catch {}
    }
    restoreScroll(scrollY);
  } finally {
    navigationReplay = false;
  }
}
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const button = (text, fn, cls = "") => {
  const b = document.createElement("button");
  b.textContent = text;
  b.className = cls;
  b.onclick = async (event) => {
    if (b.disabled) return;
    b.disabled = true;
    try {
      await fn(event);
    } catch (error) {
      notify(
        error.message || "操作を完了できませんでした。もう一度お試しください。",
      );
    } finally {
      b.disabled = false;
    }
  };
  return b;
};
const time = (ms) => {
  const n = Math.floor(ms / 1000);
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
};
let noticeTimer;
function notify(text) {
  clearTimeout(noticeTimer);
  $("#notice").textContent = text;
  if (text === "このブラウザに保存しました")
    noticeTimer = setTimeout(() => {
      $("#notice").textContent = "";
    }, 1600);
}
let saveFailed = false;
function persist(candidate = attempt) {
  try {
    candidate.updatedAt = Date.now();
    store.save(candidate);
    if (saveFailed) notify("このブラウザに保存しました");
    saveFailed = false;

    return true;
  } catch {
    saveFailed = true;
    notify("保存できません。ブラウザの保存容量や設定を確認してください。");
    return false;
  }
}
function offerSaveRetry(retry) {
  ask("答案を保存できませんでした。空き容量や保存設定を確認してください。", [
    ["保存を再試行", retry],
    ["解答に戻る", () => {}],
  ]);
}

function pauseActiveAttempt(reportPause = false, transfer = true) {
  if (attempt?.status !== "active" || reviewing || readingMode) return true;
  // Pause a copy: a failed write must not stop the timer or lock the answers.
  const candidate = structuredClone(attempt);
  pause(candidate);
  candidate.resumeSectionId = sectionId;
  if (transfer) delete candidate.localOnlyPause;
  else candidate.localOnlyPause = true;
  if (!persist(candidate)) return false;
  attempt = candidate;
  if (transfer) checkpoint(attempt);
  if (reportPause) trackExamAction("pause", exam, attempt, "ungraded");
  return true;
}
function archivedEdition(id, version) {
  return catalog.some(
    (e) => e.id === id && e.version > compatibleVersion(id, version),
  );
}
function entryFor(id, version) {
  version = compatibleVersion(id, version);
  const current = catalog.find((e) => e.id === id && e.version === version);
  if (current) return current;
  for (const e of catalog.filter((e) => e.id === id)) {
    const old = e.versions?.find((v) => v.version === version);
    if (old) return { ...e, ...old };
  }
  return null;
}
let loadingExam = false;
async function loadExam(entry) {
  if (loadingExam) return false;
  loadingExam = true;
  const sequence = uiSequence;
  const url = new URL(entry.manifest, location.href).href;
  try {
    const loaded = await fetchExamManifest(url);
    if (sequence !== uiSequence) return false;
    validateExam(loaded);
    if (loaded.id !== entry.id || loaded.version !== entry.version)
      throw Error("模試一覧と問題データの番号・版が一致しません。");
    exam = loaded;
    base = new URL(".", url);
    return true;
  } catch (error) {
    notify(
      error.message || "問題データを読み込めません。もう一度お試しください。",
    );
    return false;
  } finally {
    loadingExam = false;
  }
}
function documentText(url) {
  return fetchSectionDocument(url);
}
function closeAnswer() {
  if ($("#answer-dialog").open) $("#answer-dialog").close();
  activeAnchor = null;
}
$("#answer-dialog").addEventListener("close", () => {
  activeAnchor = null;
  if (document.body.dataset.view === "quick-try" && quickSession) {
    const pDoc = quickSession.view?.getProblemDocument?.();
    if (pDoc) syncQuickTryBook(pDoc);
    quickSession.view?.updateAnswerUI?.(quickSession.answers, null);
  }
});
for (const dialog of document.querySelectorAll("dialog"))
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (
      event.clientX < r.left ||
      event.clientX > r.right ||
      event.clientY < r.top ||
      event.clientY > r.bottom
    )
      dialog.close();
  });
document.addEventListener("pointerdown", (event) => {
  const d = $("#answer-dialog");
  if (
    d.open &&
    d.classList.contains("keypad-popup") &&
    !d.contains(event.target)
  )
    closeAnswer();
});
window.addEventListener("resize", () => positionKeypad());
let scrollSaveTimer;
window.addEventListener(
  "scroll",
  () => {
    positionKeypad();
    const key = window.history.state?.studyAtlasMock?.entryKey;
    if (key && navigationReady && !navigationReplay && !documentLeaving) {
      viewScrollPositions.set(key, window.scrollY);
      clearTimeout(scrollSaveTimer);
      scrollSaveTimer = setTimeout(() => {
        const current = window.history.state?.studyAtlasMock;
        if (documentLeaving || navigationReplay || current?.entryKey !== key)
          return;
        const saved = { ...current, scrollY: viewScrollPositions.get(key) };
        window.history.replaceState(
          { studyAtlasMock: saved },
          "",
          location.href,
        );
        try {
          sessionStorage.setItem(navigationKey, JSON.stringify(saved));
        } catch {}
      }, 100);
    }
  },
  { passive: true },
);

function ask(title, choices) {
  const d = $("#action-dialog");
  $("#action-title").textContent = title;
  $("#action-options").replaceChildren(
    ...choices.map(([t, fn]) =>
      button(t, () => {
        d.close();
        fn();
      }),
    ),
  );
  d.showModal();
}
$("#close-figure").onclick = () => $("#figure-dialog").close();
$("#close-action").onclick = () => $("#action-dialog").close();
$("#close-answer").onclick = closeAnswer;
$("#confirm-answer").onclick = closeAnswer;
async function lockAttempt(id) {
  if (releaseLock) {
    releaseLock();
    releaseLock = null;
  }
  if (!navigator.locks) {
    notify("この受験は同時に複数のタブで開かないでください。");
    return true;
  }
  return new Promise((resolve) =>
    navigator.locks.request(
      "study-atlas-mock-" + id,
      { ifAvailable: true },
      async (lock) => {
        if (!lock) {
          resolve(false);
          return;
        }
        await new Promise((done) => {
          releaseLock = done;
          resolve(true);
        });
      },
    ),
  );
}
function leave(destination = navigationContext.origin, reportPause = attempt?.mode === "timed") {
  if (!["catalog", "history"].includes(destination))
    destination = navigationContext.origin;
  if (attempt && !pauseActiveAttempt(reportPause))
    return offerSaveRetry(() => leave(destination, reportPause));
  quickSession?.view?.destroy?.();
  quickSession = null;
  if (returnToParent(destination)) return;
  closeAnswer();
  frameObserver?.disconnect();
  secondaryObserver?.disconnect();
  releaseLock?.();
  releaseLock = null;
  attempt = null;
  reviewing = false;
  solution = false;
  readingMode = false;
  reviewState = null;
  if (destination === "history") renderHistory();
  else renderCatalog();
  restoreScroll(rootPositions[destination]);
}
function loadQuickHistorySafe() {
  try {
    return quickHistoryStore.load().items;
  } catch {
    return {};
  }
}
function catalogReservationKey(effectiveSettings, historyItems) {
  return JSON.stringify(effectiveSettings) + "|" + quickTryHistorySignature(historyItems);
}
function stopCatalogWarmup() {
  cancelCatalogWarmup?.();
  cancelCatalogWarmup = null;
}
function warmupCatalogQuickTry({ delayMs = 300 } = {}) {
  stopCatalogWarmup();
  if (
    document.body.dataset.view !== "catalog" ||
    catalogView.mode !== "quick" ||
    !shouldAutoPrefetch() ||
    !quickSummaryItems.length
  ) {
    if (catalogView.mode !== "quick") quickReservedFirst = null;
    return;
  }
  const historyItems = loadQuickHistorySafe();
  const { settings: effective } = resolveEffectiveQuickTrySettings(
    quickTrySummary,
    quickSettings,
    historyItems,
  );
  const key = catalogReservationKey(effective, historyItems);
  if (quickReservedFirst?.key !== key || !quickReservedFirst?.selection?.item) {
    const selection = selectNextQuickTryItem({
      items: quickSummaryItems,
      settings: effective,
      historyItems,
    });
    quickReservedFirst = selection?.item ? { key, selection } : null;
  }
  if (!quickReservedFirst?.selection?.item) return;
  const item = quickReservedFirst.selection.item;
  cancelCatalogWarmup = scheduleIdleWork(
    () => {
      cancelCatalogWarmup = null;
      if (
        document.body.dataset.view !== "catalog" ||
        catalogView.mode !== "quick" ||
        quickReservedFirst?.key !== key
      )
        return;
      const entry = entryFor(item.examId, item.examVersion);
      if (!entry) return;
      const rootUrl = new URL(".", location.href).href;
      const manifestUrl = new URL(entry.manifest, rootUrl).href;
      const { problemFile } = quickTryChunkPaths(item);
      const problemUrl = new URL(problemFile, rootUrl).href;
      return prefetchQuickTryProblem({
        item,
        manifestUrl,
        problemUrl,
        mockExamsRootUrl: rootUrl,
      });
    },
    { delayMs, timeoutMs: 1800 },
  );
}
async function renderCatalog() {
  setView("catalog");
  uiSequence++;
  let history = [];
  try {
    history = store.list();
  } catch {
    notify("ブラウザ保存を利用できません。設定を確認してください。");
  }
  renderCatalogContents({
    target: app,
    catalog,
    history,
    catalogView,
    quickTrySummary,
    quickTrySettings: quickSettings,
    quickTryHistory: loadQuickHistorySafe(),
    onChange: () => {
      renderCatalog();
      if (catalogView.mode === "quick") warmupCatalogQuickTry({ delayMs: 80 });
      else stopCatalogWarmup();
    },
    onQuickSettingsChange: (next) => {
      quickSettings = quickSettingsStore.save(next);
      renderCatalog();
      warmupCatalogQuickTry({ delayMs: 80 });
    },
    onStart: begin,
    onStartQuickTry: (settings) => {
      stopCatalogWarmup();
      const historyItems = loadQuickHistorySafe();
      const { settings: effective } = resolveEffectiveQuickTrySettings(
        quickTrySummary,
        settings,
        historyItems,
      );
      const key = catalogReservationKey(effective, historyItems);
      const initialSelection =
        quickReservedFirst?.key === key && quickReservedFirst?.selection?.item
          ? quickReservedFirst.selection
          : null;
      return startQuickTry(settings, null, null, initialSelection);
    },
    onResume: (id) => openAttempt(id, "resume"),
    onResult: (id) => openAttempt(id, "result"),
    onHistory: (filter) => renderHistory(filter),
    onError: (error) => notify(error.message),
  });
  if (catalogView.mode === "quick") warmupCatalogQuickTry({ delayMs: 300 });
}
let historyFilter = "all";
const historyGrids = Object.fromEntries(
  ["all", "full", "section"].map((mode) => [mode, emptyGridState()]),
);
function renderHistory(filter = null) {
  if (typeof filter === "string" && ["all", "full", "section", "quick"].includes(filter)) {
    historyFilter = filter;
  }
  setView("history");
  const seq = ++uiSequence;
  app.innerHTML = `<section class="history-page"><div class="history-page-heading"><div><p class="eyebrow">LEARNING HISTORY</p><h1>学習履歴</h1></div><button id="history-back">模試一覧に戻る</button></div><div class="history-filters" role="group" aria-label="履歴の受験方式"></div><div id="history-grid"></div></section>`;
  $("#history-back").onclick = () => leave("catalog");
  for (const [value, title] of [
    ["all", "すべて"],
    ["full", "回ごと"],
    ["section", "大問ごと"],
    ["quick", "クイックトライ"],
  ]) {
    const b = button(title, () => {
      historyFilter = value;
      renderHistory();
      $('.history-filters [aria-pressed="true"]').focus({
        preventScroll: true,
      });
    });
    b.setAttribute("aria-pressed", String(historyFilter === value));
    $(".history-filters").append(b);
  }
  const gridContainer = $("#history-grid");
  if (historyFilter === "quick") {
    gridContainer.innerHTML = '<p class="muted">読み込み中…</p>';
    Promise.all([loadQuickTryIndex(), loadQuickTryHistoryModule()])
      .then(([indexData, qtHistoryMod]) => {
        if (seq !== uiSequence || document.body.dataset.view !== "history" || historyFilter !== "quick") return;
        qtHistoryMod.renderQuickTryHistoryPanel({
          container: gridContainer,
          indexData,
          historyState: quickHistoryStore.load(),
          gridState: quickHistoryGridState,
          onGridChange: () => renderHistory("quick"),
          onResetGrid: () => {
            quickHistoryGridState = emptyGridState();
            renderHistory("quick");
          },
          onStartItem: (targetItem) =>
            startQuickTry(quickSettings, targetItem, "history"),
          onClearHistory: () =>
            ask("クイックトライの学習履歴を削除しますか？", [
              [
                "削除する",
                () => {
                  quickHistoryStore.clear();
                  renderHistory("quick");
                },
              ],
            ]),
        });
      })
      .catch((error) => {
        if (seq !== uiSequence) return;
        gridContainer.innerHTML = `<p class="error-note">${esc(error.message || "クイックトライ履歴を読み込めません。")}</p>`;
      });
    resetTop();
    return;
  }
  let history = [];
  try {
    history = store.list();
  } catch {
    notify("ブラウザ保存を利用できません。設定を確認してください。");
  }
  gridContainer.innerHTML = '<p class="muted">読み込み中…</p>';
  loadHistoryModules()
    .then(([historyEngine, historyUi]) => {
      if (seq !== uiSequence || document.body.dataset.view !== "history" || historyFilter === "quick") return;
      historyUi.renderHistoryGrid($("#history-grid"), {
        rows: historyEngine.historyRows(history, historyFilter).map((row) => ({
          ...row,
          archived: archivedEdition(row.attempt.examId, row.attempt.examVersion),
        })),
        state: historyGrids[historyFilter],
        onChange: renderHistory,
        onReset: () => {
          historyGrids[historyFilter] = emptyGridState();
          renderHistory();
        },
        onOpen: (row, action) => openAttempt(row.attempt.id, action, row.sectionId),
        onDelete: (row) =>
          requestDiscard(row.attempt.id, row.derived ? row.sectionId : null),
      });
      const tableWrap = $(".history-page .table-wrap");
      if (tableWrap) tableWrap.scrollLeft = historyTableScroll;
    })
    .catch((error) => {
      if (seq !== uiSequence) return;
      gridContainer.innerHTML = `<p class="error-note">${esc(error.message || "学習履歴を読み込めません。")}</p>`;
    });
  resetTop();
}

function loadQuickTryIndex() {
  if (!quickTryIndexPromise) {
    quickTryIndexPromise = fetch("quick-try/index.json")
      .then((r) => {
        if (!r.ok) throw Error("クイックトライの問題一覧を取得できません。");
        return r.json();
      })
      .catch((err) => {
        quickTryIndexPromise = null;
        throw err;
      });
  }
  return quickTryIndexPromise;
}

async function ensureQuickTryItems() {
  if (quickSummaryItems.length) return quickSummaryItems;
  const idx = await loadQuickTryIndex();
  return idx.items || [];
}

async function loadQuickTryProblemAssets(item) {
  const entry = entryFor(item.examId, item.examVersion);
  if (!entry) throw Error("対象の問題定義が見つかりません。");
  const rootUrl = new URL(".", location.href).href;
  const examUrl = new URL(entry.manifest, rootUrl).href;
  const { problemFile, fallbackFile } = quickTryChunkPaths(item);
  const problemUrl = new URL(problemFile, rootUrl).href;
  const fallbackUrl = new URL(fallbackFile, rootUrl).href;

  const examPromise = fetchExamManifest(examUrl);
  const chunkPromise = fetchQuickTryChunk(problemUrl)
    .then((data) => ({ data, isFallback: false }))
    .catch(() =>
      fetchQuickTryChunk(fallbackUrl).then((data) => ({
        data,
        isFallback: true,
      })),
    );
  const [loadedExam, { data, isFallback }] = await Promise.all([
    examPromise,
    chunkPromise,
  ]);
  validateExam(loadedExam);
  const fullItem = (data.items || []).find((x) => x.id === item.id);
  if (!fullItem) throw Error("クイックトライの問題本文が見つかりません。");
  const sectionAsset = isFallback
    ? data.sectionAssets?.[item.sectionId]
    : data.sectionAsset;
  if (!sectionAsset) throw Error("クイックトライの問題スタイルが見つかりません。");
  const hydratedItem = {
    ...item,
    ...fullItem,
    examLabel: item.examLabel || data.examLabel || examLabel(loadedExam),
    examTitle: item.examTitle || data.examTitle || loadedExam.title,
    dataFile: item.dataFile || fallbackFile,
  };
  return {
    exam: loadedExam,
    sectionAsset,
    sharedFragments: data.sharedFragments || {},
    item: hydratedItem,
    fallbackData: isFallback ? data : null,
  };
}

async function loadQuickTryExplanationAssets(item, fallbackData = null) {
  if (fallbackData) {
    const fullItem = (fallbackData.items || []).find((x) => x.id === item.id);
    const sectionAsset = fallbackData.sectionAssets?.[item.sectionId];
    if (fullItem && sectionAsset) {
      return {
        sectionAsset,
        sharedFragments: fallbackData.sharedFragments || {},
        explanationHtml: fullItem.explanationHtml,
      };
    }
  }
  const rootUrl = new URL(".", location.href).href;
  const { explanationFile, fallbackFile } = quickTryChunkPaths(item);
  const explanationUrl = new URL(explanationFile, rootUrl).href;
  const fallbackUrl = new URL(fallbackFile, rootUrl).href;
  try {
    const data = await fetchQuickTryChunk(explanationUrl);
    const explanationHtml = data.explanations?.[item.id];
    if (!data.sectionAsset || explanationHtml === undefined) {
      throw Error("解説データが不足しています。");
    }
    return {
      sectionAsset: data.sectionAsset,
      sharedFragments: data.sharedFragments || {},
      explanationHtml,
    };
  } catch {
    const data = await fetchQuickTryChunk(fallbackUrl);
    const fullItem = (data.items || []).find((x) => x.id === item.id);
    const sectionAsset = data.sectionAssets?.[item.sectionId];
    if (!fullItem || !sectionAsset) {
      throw Error("クイックトライの解説データを読み込めません。");
    }
    return {
      sectionAsset,
      sharedFragments: data.sharedFragments || {},
      explanationHtml: fullItem.explanationHtml,
    };
  }
}

function reserveNextQuickTrySelection(session, historyItems) {
  if (!session || session.isSingleRetry || !session.items?.length) return null;
  const activeSettings = session.sessionSettings || quickSettings;
  const currentId = session.item.id;
  const currentGroupKey = groupKeyForItem(session.item);
  const simSkipped = new Set(session.skippedIds);
  simSkipped.delete(currentId);
  const simDeferred = new Set(session.deferredIds);
  let simHistory = historyItems;
  if (activeSettings.answerStatus === "wrong") {
    simDeferred.add(currentId);
  } else {
    const prev = historyItems?.[currentId];
    simHistory = {
      ...historyItems,
      [currentId]: {
        ...(prev || {}),
        attempts: Number(prev?.attempts || 0) + 1,
      },
    };
  }
  const simState = {
    skippedIds: simSkipped,
    deferredIds: simDeferred,
    lastGroupKey: currentGroupKey,
    activeGroupKey: currentGroupKey,
    lastItemId: currentId,
    lastAction: "grade",
  };
  const next = selectNextQuickTryItem({
    items: session.items,
    settings: activeSettings,
    historyItems: simHistory,
    sessionState: simState,
  });
  return next?.item ? next : null;
}

function isReservedNextValid(reserved, session, historyItems, action) {
  if (!reserved?.item || !session) return false;
  const activeSettings = session.sessionSettings || quickSettings;
  const candidate = reserved.item;
  if (!activeSettings.sectionIds.includes(candidate.sectionId)) return false;
  if (
    activeSettings.examType !== "all" &&
    candidate.examKind !== activeSettings.examType
  ) {
    return false;
  }
  if (activeSettings.answerStatus === "wrong") {
    if (!isQuickTryWrong(historyItems?.[candidate.id])) return false;
  } else if (activeSettings.answerStatus === "unanswered") {
    if (Number(historyItems?.[candidate.id]?.attempts || 0) !== 0) return false;
  }
  if (
    action === "skip" &&
    activeSettings.order === "section-random" &&
    reserved.groupKey === groupKeyForItem(session.item)
  ) {
    return false;
  }
  if (session.skippedIds?.has(candidate.id)) return false;
  return true;
}

function prefetchQuickTryTarget(item) {
  if (!item || !shouldAutoPrefetch()) return Promise.resolve();
  const entry = entryFor(item.examId, item.examVersion);
  if (!entry) return Promise.resolve();
  const rootUrl = new URL(".", location.href).href;
  const manifestUrl = new URL(entry.manifest, rootUrl).href;
  const { problemFile } = quickTryChunkPaths(item);
  const problemUrl = new URL(problemFile, rootUrl).href;
  return prefetchQuickTryProblem({
    item,
    manifestUrl,
    problemUrl,
    mockExamsRootUrl: rootUrl,
  });
}

function scheduleQuickSessionPrefetch(seq) {
  cancelQuickSessionPrefetch?.();
  cancelQuickSessionPrefetch = null;
  if (!quickSession) return;
  const currentItem = quickSession.item;
  const rootUrl = new URL(".", location.href).href;
  const { explanationFile } = quickTryChunkPaths(currentItem);
  const explanationUrl = new URL(explanationFile, rootUrl).href;
  const hasFallback = Boolean(quickSession.fallbackData);
  cancelQuickSessionPrefetch = scheduleIdleWork(
    () => {
      cancelQuickSessionPrefetch = null;
      if (seq !== uiSequence || !quickSession || quickSession.item.id !== currentItem.id) {
        return;
      }
      const tasks = [];
      if (!quickSession.result && shouldAutoPrefetch()) {
        tasks.push(preloadResultStats(store.storage));
      }
      if (!hasFallback && shouldAutoPrefetch()) {
        tasks.push(
          prefetchQuickTryExplanation({
            itemId: currentItem.id,
            explanationUrl,
            mockExamsRootUrl: rootUrl,
          }),
        );
      }
      if (!quickSession.isSingleRetry && !quickSession.reservedNext?.item) {
        const reserved = reserveNextQuickTrySelection(
          quickSession,
          loadQuickHistorySafe(),
        );
        quickSession.reservedNext = reserved;
        if (reserved?.item) {
          tasks.push(prefetchQuickTryTarget(reserved.item));
        }
      }
      return Promise.all(tasks);
    },
    { delayMs: 120, timeoutMs: 1200 },
  );
}

function enableQuickTryLinks(doc) {
  doc.querySelectorAll("a[href]").forEach((a) => {
    const rawHref = a.getAttribute("href") || "";
    if (!rawHref.startsWith("#")) {
      a.target = "_blank";
      a.rel = "noopener";
    }
  });
}

function syncQuickTryBook(doc, gradedResult = quickSession?.result) {
  if (!doc || !quickSession) return;
  const qsExam = quickSession.exam;
  const vals = quickSession.answers || {};
  const readonly = Boolean(gradedResult);
  const dialogOpen = $("#answer-dialog").open;
  for (const e of doc.querySelectorAll("[data-field]")) {
    const f = qsExam.fields.find((x) => x.id === e.dataset.field);
    if (!f) continue;
    const value = vals[f.id] || "";
    e.textContent = displayValue(f, value, e);
    e.dataset.filled = String(!!value);
    e.dataset.active = String(!readonly && dialogOpen && selectedField === f.id);
    e.dataset.readonly = String(readonly);
    e.setAttribute("aria-label", `解答欄${f.label}: ${value || "未回答"}`);
    delete e.dataset.verdict;
    if (gradedResult) {
      const u = gradedResult.units.find((u) => u.fields.includes(f.id));
      if (u) e.dataset.verdict = u.verdict;
    }
  }
  for (const e of doc.querySelectorAll("[data-position]")) {
    let label = e.querySelector(".mock-insert");
    if (!label) {
      label = doc.createElement("span");
      label.className = "mock-insert";
      e.append(label);
    }
    label.textContent =
      vals["q3-コ"] === e.dataset.position ? " kakuteisu = 0" : "";
  }
  for (const e of doc.querySelectorAll("[data-choice-fields]")) {
    const selected = e.dataset.choiceFields
      .split(" ")
      .some((id) => vals[id] === e.dataset.choiceValue);
    e.dataset.selected = String(selected);
    e.dataset.readonly = String(readonly);
    delete e.dataset.verdict;
    if (selected && gradedResult) {
      const ids = e.dataset.choiceFields.split(" ");
      const u = gradedResult.units.find((u) => u.fields.includes(ids[0]));
      if (u) e.dataset.verdict = u.verdict;
    }
    e.setAttribute("aria-pressed", String(selected));
  }
}

function prepareQuickTryDoc(doc) {
  prepareBookDocument(doc);
  doc.addEventListener("pointerdown", () => {
    if ($("#answer-dialog").classList.contains("keypad-popup")) closeAnswer();
  });
  doc.querySelectorAll("[data-zoom]").forEach((b) => {
    b.onclick = () => {
      const source = doc.getElementById(b.dataset.zoom);
      const visual = source?.matches("svg,img")
        ? source
        : source?.querySelector("svg,img");
      if (!visual) return;
      const clone = visual.cloneNode(true);
      if (clone.tagName === "IMG") clone.src = visual.src;
      $("#figure-dialog .figure-stage").replaceChildren(clone);
      $("#figure-dialog").showModal();
    };
  });
  doc.querySelectorAll("[data-field]").forEach((e) => {
    e.tabIndex = 0;
    e.setAttribute("role", "button");
    e.onclick = () => openField(e.dataset.field, e);
    e.onkeydown = (ev) => {
      if (["Enter", " "].includes(ev.key)) {
        ev.preventDefault();
        openField(e.dataset.field, e);
      }
    };
  });
  doc.querySelectorAll("[data-choice-fields]").forEach((e) => {
    e.tabIndex = 0;
    e.setAttribute("role", "button");
    const choose = () => {
      if (!quickSession || quickSession.result) return;
      const allowedSet = new Set(quickSession.item.fieldIds || []);
      const ids = e.dataset.choiceFields
        .split(" ")
        .filter((id) => allowedSet.has(id));
      if (!ids.length) return;
      const vals = quickSession.answers;
      let targetId = ids.includes(selectedField)
        ? selectedField
        : ids.find((id) => !vals[id]);
      if (!targetId && ids.length > 1) {
        ask(
          "どの解答欄に入れますか",
          ids.map((id) => [
            quickSession.exam.fields.find((f) => f.id === id)?.label || id,
            () => setAnswer(id, e.dataset.choiceValue),
          ]),
        );
        return;
      }
      setAnswer(targetId || ids[0], e.dataset.choiceValue);
    };
    e.onclick = choose;
    e.onkeydown = (ev) => {
      if (["Enter", " "].includes(ev.key)) {
        ev.preventDefault();
        choose();
      }
    };
  });
  syncQuickTryBook(doc);
}

async function renderQuickTrySelection({
  item,
  selectionMeta,
  items,
  seq,
  sessionRuntime,
}) {
  const {
    exam: qsExam,
    sectionAsset,
    sharedFragments,
    item: hydratedItem,
    fallbackData,
  } = await loadQuickTryProblemAssets(item);
  if (seq !== uiSequence) return;
  closeAnswer();
  cancelQuickSessionPrefetch?.();
  cancelQuickSessionPrefetch = null;
  quickSession?.view?.destroy?.();

  quickSession = {
    ...sessionRuntime,
    items,
    item: hydratedItem,
    exam: qsExam,
    sectionAsset,
    sharedFragments,
    fallbackData,
    reservedNext: null,
    answers: {},
    result: null,
    lastGroupKey: groupKeyForItem(hydratedItem),
    activeGroupKey: groupKeyForItem(hydratedItem),
    lastItemId: hydratedItem.id,
    sessionStats: {
      answeredInSession: sessionRuntime.answeredInSession,
      correctInSession: sessionRuntime.correctInSession,
      isReviewMode: sessionRuntime.isReviewMode,
      isSingleRetry: Boolean(sessionRuntime.isSingleRetry),
      remainingCount: selectionMeta.remainingCount,
      totalMatching: selectionMeta.totalMatching,
      exhausted: false,
    },
    view: null,
  };

  setView("quick-try");
  quickSession.view = renderQuickTryWorkspace({
    container: app,
    item: hydratedItem,
    exam: qsExam,
    sectionAsset,
    sharedFragments,
    answers: quickSession.answers,
    result: null,
    sessionStats: quickSession.sessionStats,
    mockExamsRootUrl: new URL(".", location.href).href,
    prepareProblemDoc: prepareQuickTryDoc,
    fitFrame: fitBookFrame,
    enableLinks: enableQuickTryLinks,
    onOpenField: (fid, anchor) => openField(fid, anchor),
    onMarkReadonly: (doc, res) => syncQuickTryBook(doc, res),
    onSubmit: () => submitCurrentQuickTry(),
    onSkip: () => skipCurrentQuickTry(),
    onNext: () => loadNextQuickTryItem(),
    onFinish: (opts) => finishQuickTry(opts),
    exitLabel: exitLabelForReturnUrl(navigationContext.returnUrl, location.origin),
  });
  resetTop();
  scheduleQuickSessionPrefetch(seq);
}

async function startQuickTry(
  settings = quickSettings,
  specificItem = null,
  origin = null,
  initialSelection = null,
  { persist = true, returnUrl = null, singleRetry = Boolean(specificItem) } = {},
) {
  stopCatalogWarmup();
  const safeReturnUrl = sanitizeReturnPath(returnUrl || "", location.origin);
  const normalizedSettings = normalizeQuickTrySettings(settings);
  if (!navigationReplay) {
    navigationContext = {
      origin: origin || (document.body.dataset.view === "history" ? "history" : "catalog"),
      reviewReturn: null,
      readingReturn: null,
      returnUrl: safeReturnUrl,
      sessionQuickSettings: persist ? null : normalizedSettings,
    };
  }
  const activeSettings = persist
    ? (quickSettings = quickSettingsStore.save(normalizedSettings))
    : normalizedSettings;
  const isSingleRetry = Boolean(singleRetry && specificItem);
  const isReviewMode = isSingleRetry || activeSettings.answerStatus === "wrong";
  const effectiveSettings = isSingleRetry
    ? { ...activeSettings, answerStatus: "all" }
    : activeSettings;
  const seq = ++uiSequence;
  const items = await ensureQuickTryItems();
  if (seq !== uiSequence) return;
  const sessionRuntime = {
    origin: navigationContext.origin,
    answeredInSession: 0,
    correctInSession: 0,
    isReviewMode,
    isSingleRetry,
    sessionSettings: effectiveSettings,
    skippedIds: new Set(),
    deferredIds: new Set(),
    lastGroupKey: null,
    activeGroupKey: null,
    lastItemId: null,
    lastAction: null,
  };
  const historyItems = loadQuickHistorySafe();
  const selection =
    !isSingleRetry && initialSelection?.item
      ? initialSelection
      : selectNextQuickTryItem({
          items,
          settings: effectiveSettings,
          historyItems,
          sessionState: sessionRuntime,
        });
  const chosenItem = specificItem || selection.item;
  if (!chosenItem) {
    notify(
      isReviewMode
        ? "間違えたままの問題はありません。"
        : effectiveSettings.answerStatus === "unanswered"
          ? "まだ答えていない問題はありません。"
          : "出題条件に一致する問題がありません。条件を変更してください。",
    );
    return navigationContext.origin === "history" ? renderHistory("quick") : renderCatalog();
  }
  const showLoadingTimer = setTimeout(() => {
    if (seq === uiSequence && document.body.dataset.view !== "quick-try") {
      app.innerHTML = '<div class="quick-try-shell"><p class="muted">問題を読み込んでいます…</p></div>';
    }
  }, 60);
  try {
    await renderQuickTrySelection({
      item: chosenItem,
      selectionMeta: isSingleRetry
        ? {
            remainingCount: 1,
            totalMatching: 1,
          }
        : selection,
      items,
      seq,
      sessionRuntime,
    });
  } catch (err) {
    if (seq !== uiSequence) return;
    notify(err?.message || "問題を読み込めませんでした。もう一度お試しください。");
    return navigationContext.origin === "history"
      ? renderHistory("quick")
      : renderCatalog();
  } finally {
    clearTimeout(showLoadingTimer);
  }
}

async function loadNextQuickTryItem(action = "grade") {
  if (!quickSession) return;
  if (quickSession.isSingleRetry) return finishQuickTry();
  const seq = ++uiSequence;
  const items = quickSession.items?.length
    ? quickSession.items
    : await ensureQuickTryItems();
  if (seq !== uiSequence) return;
  const activeSettings = quickSession.sessionSettings || quickSettings;
  const sessionRuntime = {
    origin: quickSession.origin,
    answeredInSession: quickSession.answeredInSession,
    correctInSession: quickSession.correctInSession,
    isReviewMode: quickSession.isReviewMode,
    isSingleRetry: Boolean(quickSession.isSingleRetry),
    sessionSettings: activeSettings,
    skippedIds: quickSession.skippedIds,
    deferredIds: quickSession.deferredIds,
    lastGroupKey: quickSession.lastGroupKey,
    activeGroupKey: quickSession.activeGroupKey,
    lastItemId: quickSession.lastItemId,
    lastAction: quickSession.lastAction,
  };
  const historyItems = loadQuickHistorySafe();
  const reserved = quickSession.reservedNext;
  const useReserved = isReservedNextValid(reserved, sessionRuntime, historyItems, action);
  const selection = useReserved
    ? reserved
    : selectNextQuickTryItem({
        items,
        settings: activeSettings,
        historyItems,
        sessionState: sessionRuntime,
      });
  if (!selection.item) {
    notify(
      quickSession.isReviewMode
        ? "間違えたままの問題をすべて正答しました。"
        : "対象の問題をすべて解答しました。",
    );
    return finishQuickTry();
  }
  const loadingTimer = setTimeout(() => {
    if (seq === uiSequence) quickSession?.view?.setLoadingNext?.(true);
  }, 60);
  try {
    await renderQuickTrySelection({
      item: selection.item,
      selectionMeta: selection,
      items,
      seq,
      sessionRuntime,
    });
  } catch (err) {
    if (seq !== uiSequence) return;
    notify(err?.message || "次の問題を読み込めませんでした。もう一度お試しください。");
  } finally {
    clearTimeout(loadingTimer);
    if (seq === uiSequence) quickSession?.view?.setLoadingNext?.(false);
  }
}

function submitCurrentQuickTry() {
  if (!quickSession || quickSession.result) return;
  const hasAny = (quickSession.item.fieldIds || []).some(
    (fid) => String(quickSession.answers?.[fid] ?? "").trim() !== "",
  );
  if (!hasAny) {
    ask("未解答のまま採点しますか？", [
      ["採点する", () => finalizeQuickTryGrade()],
    ]);
    return;
  }
  finalizeQuickTryGrade();
}

function finalizeQuickTryGrade() {
  if (!quickSession || quickSession.result) return;
  closeAnswer();
  const {
    item,
    exam: qsExam,
    answers: userAnswers,
    items,
    fallbackData,
    isReviewMode,
    isSingleRetry,
  } = quickSession;
  const activeSettings = quickSession.sessionSettings || quickSettings;
  const gradedResult = gradeQuickTryItem(qsExam, item, userAnswers);
  quickSession.result = gradedResult;
  trackQuickTryGrade(qsExam, item, { isReviewMode, isSingleRetry });
  quickSession.lastAction = "grade";
  quickSession.lastGroupKey = groupKeyForItem(item);
  quickSession.activeGroupKey = groupKeyForItem(item);
  quickSession.lastItemId = item.id;
  quickSession.skippedIds.delete(item.id);

  if (isReviewMode) {
    if (!gradedResult.correct) quickSession.deferredIds.add(item.id);
    else quickSession.deferredIds.delete(item.id);
  } else {
    quickSession.answeredInSession += 1;
    if (gradedResult.correct) quickSession.correctInSession += 1;
  }

  try {
    quickHistoryStore.recordResult({
      item,
      result: gradedResult,
      answers: userAnswers,
      countInStats: !isReviewMode,
    });
  } catch (err) {
    notify(err.message || "学習履歴の保存に失敗しました。");
  }

  const postHistory = loadQuickHistorySafe();
  const freshSelection = isSingleRetry
    ? { item: null, remainingCount: 0, totalMatching: 1, exhausted: true }
    : selectNextQuickTryItem({
        items: items || [],
        settings: activeSettings,
        historyItems: postHistory,
        sessionState: quickSession,
      });

  if (!isSingleRetry && !freshSelection.exhausted) {
    if (
      isReservedNextValid(
        quickSession.reservedNext,
        quickSession,
        postHistory,
        "grade",
      )
    ) {
      quickSession.reservedNext = {
        ...quickSession.reservedNext,
        remainingCount: freshSelection.remainingCount,
        totalMatching: freshSelection.totalMatching,
        exhausted: false,
      };
    } else {
      quickSession.reservedNext = freshSelection;
    }
    if (quickSession.reservedNext?.item) {
      prefetchQuickTryTarget(quickSession.reservedNext.item);
    }
  } else {
    quickSession.reservedNext = null;
  }

  const activeMeta = quickSession.reservedNext || freshSelection;
  quickSession.sessionStats = {
    answeredInSession: quickSession.answeredInSession,
    correctInSession: quickSession.correctInSession,
    isReviewMode,
    isSingleRetry: Boolean(isSingleRetry),
    remainingCount: activeMeta.remainingCount,
    totalMatching: activeMeta.totalMatching,
    exhausted: Boolean(freshSelection.exhausted),
  };

  const explanationPromise = loadQuickTryExplanationAssets(item, fallbackData);

  const deliveryPromise = isReviewMode
    ? null
    : submitQuickTryStats(
        qsExam,
        item,
        gradedResult,
        quickDeliveryStore,
      ).then((res) => res.statusResult);

  quickSession.view?.renderResultInline?.(
    gradedResult,
    deliveryPromise,
    quickSession.sessionStats,
    explanationPromise,
  );
}

function skipCurrentQuickTry() {
  if (!quickSession || quickSession.result) return;
  closeAnswer();
  quickSession.skippedIds.add(quickSession.item.id);
  quickSession.lastGroupKey = groupKeyForItem(quickSession.item);
  quickSession.lastItemId = quickSession.item.id;
  quickSession.lastAction = "skip";
  loadNextQuickTryItem("skip");
}

function finishQuickTry({ confirmIfSolving = false } = {}) {
  const returnUrl = sanitizeReturnPath(navigationContext.returnUrl || "", location.origin);
  const dest = quickSession?.origin || navigationContext.origin || "catalog";
  const go = () => {
    if (returnUrl) {
      markReturnToEnd(returnUrl, { origin: location.origin });
      location.assign(returnUrl);
      return;
    }
    leave(dest, false);
  };
  if (confirmIfSolving && quickSession && !quickSession.result) {
    ask("演習を終了しますか？解答中の内容は記録されません。", [
      [exitLabelForReturnUrl(returnUrl, location.origin), go],
    ]);
    return;
  }
  go();
}
async function begin(entry, mode, sid) {
  captureOrigin();
  catalogView.mode = mode === "section" ? "section" : "full";
  if (sid) catalogView.sectionId = sid;
  if (mode !== "section") catalogView.timeMode = mode;
  if (!(await loadExam(entry))) return;
  attempt = createAttempt(exam, mode, sid);
  await lockAttempt(attempt.id);
  reviewing = false;
  solution = false;
  readingMode = false;
  sectionId = attempt.sectionIds[0];
  persist();
  trackExamAction("start", exam, attempt);
  renderWorkspace();
  resetTop();
}
async function openAttempt(id, action = "result", scope = null) {
  captureOrigin();
  const a = store.load(id);
  if (!a || a.discardedAt) {
    await renderCatalog();
    return notify("受験記録が見つかりません。");
  }
  if (!navigationReplay)
    navigationContext.scopeSectionId = action === "resume" ? null : scope;
  if (!a.sectionIds.includes(navigationContext.scopeSectionId))
    navigationContext.scopeSectionId = null;
  catalogView.mode = a.mode === "section" ? "section" : "full";
  if (a.mode === "section") catalogView.sectionId = a.sectionIds[0];
  else catalogView.timeMode = a.mode;
  const entry = entryFor(a.examId, a.examVersion);
  if (!entry)
    return notify("この履歴に対応する問題バージョンが見つかりません。");
  if (!(await loadExam(entry))) return;
  if (!(await lockAttempt(id)))
    return notify(
      "この受験は別のタブで開かれています。先にそちらを中断してください。",
    );
  try {
    attempt = restoreAttempt(exam, a);
  } catch {
    return notify(
      "受験記録の形式を確認できません。バックアップを確認してください。",
    );
  }
  reviewing = false;
  solution = false;
  readingMode = false;
  sectionId = scope || navigationContext.scopeSectionId || (action === "resume" && attempt.resumeSectionId) || a.sectionIds[0];
  if (attempt.result && action === "review") openReview();
  else if (attempt.result && action === "resume" && isInterrupted(attempt))
    resumeGraded();
  else if (attempt.result) renderResults();
  else {
    if (attempt.status !== "active") resume(attempt);
    persist();
    renderWorkspace();
    resetTop();
  }
}
function viewSections() {
  return navigationContext.scopeSectionId && (reviewing || readingMode)
    ? [navigationContext.scopeSectionId]
    : attempt.sectionIds;
}
function answers() {
  return reviewing ? reviewState.answers : attempt.answers;
}
function isLocked() {
  return reviewing || readingMode;
}
function navigateSection(id) {
  closeAnswer();
  sectionId = id;
  renderWorkspace();
  bookReady.then(() =>
    frame?.scrollIntoView({ block: "start", behavior: "instant" }),
  );
}
function bindSectionPrefetch(el, targetSection, isReading, includeProblem) {
  if (!el || !targetSection || !base) return;
  const trigger = () => {
    if (!shouldAutoPrefetch() || !exam || !attempt) return;
    prefetchExamSection({
      section: targetSection,
      examBaseUrl: base.href,
      mode: isReading ? "reading" : "problem",
      includeProblem,
    });
  };
  el.addEventListener("pointerenter", trigger, { passive: true });
  el.addEventListener("pointerdown", trigger, { passive: true });
}
function renderBottomControls(sections) {
  const root = $("#book-next");
  root.classList.add("workspace-bottom");
  root.innerHTML = `<nav class="bottom-section-navigation" aria-label="大問を選ぶ（問題末尾）"></nav><div class="bottom-run-status"><p>${attempt.mode === "timed" ? "残り時間" : "解答時間"} <strong data-run-timer class="timer"></strong></p><div class="actions"></div></div>`;
  for (const section of sections) {
    const b = button(section.title, () => navigateSection(section.id));
    b.setAttribute("aria-current", String(section.id === sectionId));
    if (section.id !== sectionId) bindSectionPrefetch(b, section, false, false);
    root.querySelector("nav").append(b);
  }
  for (const [title, action, style] of [
    ["採点する", doGrade, "primary"],
    ["中断", () => requestPause(false), ""],
    [
      navigationContext.origin === "history" ? "学習履歴に戻る" : "一覧に戻る",
      () => requestPause(true),
      "",
    ],
  ]) {
    const b = button(title, action, style);
    b.setAttribute("aria-label", title + "（問題末尾）");
    root.querySelector(".actions").append(b);
  }
}
function renderWorkspace() {
  setView("workspace");
  closeAnswer();
  cancelWorkspacePrefetch?.();
  cancelWorkspacePrefetch = null;
  const seq = ++uiSequence;
  frameObserver?.disconnect();
  secondaryObserver?.disconnect();
  const reading = readingMode,
    selectedUnit =
      reading &&
      exam.scoring.find((u) => u.id === navigationContext.readingUnitId),
    readingUnit = selectedUnit && {
      ...selectedUnit,
      fields: (navigationContext.readingUnitIds || [selectedUnit.id]).flatMap(
        (id) =>
          exam.scoring.find((u) => u.id === id && u.sectionId === sectionId)
            ?.fields || [],
      ),
    },
    split = reading && !readingUnit && innerWidth >= 1000,
    interleaved = reading && !readingUnit && !split;
  if (reading && !readingUnit) solution = true;
  app.innerHTML = `<div class="topline"><div><p class="eyebrow">${esc(examLabel(exam))}${archivedEdition(exam.id, exam.version) ? "（改訂前）" : ""} / ${reading ? "解説" : reviewing ? "復習" : "受験"}</p><h1>${reading ? exam.sections.find((s) => s.id === sectionId).title + (readingUnit ? " " + readingUnit.fields.map((id) => exam.fields.find((f) => f.id === id).label).join("・") + "の問題" : " 問題・解説") : esc(exam.title)}</h1></div></div><div class="workspace-toolbar ${reading ? "reading-toolbar" : reviewing ? "" : "answering-toolbar"}"><nav ${reading ? 'id="section-navigation"' : ""} class="book-nav" aria-label="大問を選ぶ"></nav><button id="back-list">${reading ? readingBackLabel() : reviewing ? reviewBackLabel() : navigationContext.origin === "history" ? "学習履歴に戻る" : "一覧に戻る"}</button></div><div class="workspace ${reading ? "reading-layout" : ""}"><div class="book">${split ? '<div class="explanation-panes"><section><h2>問題</h2><iframe id="paired-problem" title="問題（比較表示）" sandbox="allow-same-origin allow-scripts"></iframe></section><section><h2>解説</h2>' : ""}<iframe id="book-frame" title="${reading ? (solution ? "正答・解説" : "問題") : "問題冊子"}" sandbox="allow-same-origin allow-scripts"></iframe>${split ? "</section></div>" : ""}<div id="book-next" class="book-next"></div></div>${reading ? "" : `<aside class="sidebar"><div id="run-actions" class="actions"></div>${reading || reviewing ? "" : `<p>${attempt.mode === "timed" ? "残り時間" : "解答時間"}</p><div id="timer" class="timer"></div>`}<nav id="section-navigation" class="section-navigation" aria-label="大問へ移動"></nav>${reading ? "" : `<details ${innerWidth > 850 ? "open" : ""}><summary>解答状況・見直し</summary><div id="answer-status"></div></details>`}</aside>`}</div>`;
  $("#back-list").onclick = reading
    ? backFromReading
    : reviewing
      ? backFromReview
      : () => requestPause(true);
  if (reviewing && !reading)
    $(".topline").insertAdjacentHTML(
      "afterend",
      '<p class="review-note">復習：採点時の回答と正誤を表示しています。解答は変更できません。</p>',
    );
  const sections = exam.sections.filter((s) => viewSections().includes(s.id));
  for (const section of sections) {
    if (reading) continue;
    for (const nav of [$(".book-nav"), $("#section-navigation")]) {
      const b = button(section.title, () => navigateSection(section.id));
      b.setAttribute("aria-current", String(section.id === sectionId));
      if (section.id !== sectionId) bindSectionPrefetch(b, section, false, false);
      nav.append(b);
    }
  }
  if (reading && !readingUnit) {
    for (const section of sections) {
      const b = button(section.title, () => {
        sectionId = section.id;
        solution = true;
        renderWorkspace();
      });
      b.setAttribute("aria-current", String(section.id === sectionId));
      if (section.id !== sectionId)
        bindSectionPrefetch(b, section, true, split || interleaved);
      $("#section-navigation").append(b);
    }
  }
  const next =
    !readingUnit && sections[sections.findIndex((s) => s.id === sectionId) + 1];
  if (!reading && !reviewing) {
    renderBottomControls(sections);
  } else if (reading) {
    // Mirror the actual top controls, including the contextual return action.
    const toolbar = $(".reading-toolbar");
    const bottom = toolbar.cloneNode(true);
    bottom.classList.remove("reading-toolbar");
    bottom.classList.add("reading-bottom-toolbar");
    for (const node of bottom.querySelectorAll("[id]"))
      node.removeAttribute("id");
    const originalButtons = toolbar.querySelectorAll("button");
    bottom.querySelectorAll("button").forEach((b, i) => {
      b.onclick = () => {
        originalButtons[i].click();
        if (originalButtons[i].closest("nav")) resetTop();
      };
      if (originalButtons[i].closest("nav") && sections[i]?.id !== sectionId) {
        bindSectionPrefetch(b, sections[i], true, split || interleaved);
      }
    });
    $("#book-next").append(bottom);
  } else if (next) {
    const nextBtn = button(
      next.title + " →",
      () => navigateSection(next.id),
      "primary",
    );
    bindSectionPrefetch(nextBtn, next, false, false);
    $("#book-next").append(nextBtn);
  } else
    $("#book-next").append(
      button(
        reading
          ? readingBackLabel()
          : reviewing
            ? reviewBackLabel()
            : "ここまでを採点する",
        reading ? backFromReading : reviewing ? backFromReview : doGrade,
        reading || reviewing ? "" : "primary",
      ),
    );
  if (reviewing && !reading)
    $("#run-actions").append(
      button("解説を読む", openReading),
      button(reviewBackLabel(), backFromReview),
    );
  else if (!reading)
    $("#run-actions").append(
      button("採点する", doGrade, "primary"),
      button("中断", () => requestPause(false)),
    );
  if (!reading && !reviewing && attempt.result)
    $(".book-nav").append(
      button("採点結果", function showSavedResult() {
        if (!pauseActiveAttempt()) return offerSaveRetry(showSavedResult);
        renderResults();
      }),
    );
  frame = $("#book-frame");
  const section = exam.sections.find((s) => s.id === sectionId),
    url = new URL(
      reading && !interleaved && (solution || split)
        ? section.screenSolution || section.solution
        : section.screenProblem || section.problem,
      base,
    ).href;
  bookReady = new Promise(async (resolve) => {
    try {
      let html;
      let explanationHTML, explanationURL;
      let interleavedMod = null;
      let inlineReady = Promise.resolve();
      if (interleaved) {
        explanationURL = new URL(
          section.screenSolution || section.solution,
          base,
        ).href;
        [html, explanationHTML, interleavedMod] = await Promise.all([
          documentText(url),
          documentText(explanationURL),
          loadInterleavedReadingModule(),
        ]);
        html = interleavedMod.interleavedProblemHTML(html, exam.scoring);
      } else if (readingUnit) {
        let readingMod;
        [html, readingMod] = await Promise.all([
          documentText(url),
          loadReadingProblemModule(),
        ]);
        html = readingMod.readingProblemHTML(html, readingUnit);
      } else {
        html = await documentText(url);
      }
      if (seq !== uiSequence) return resolve();
      frame.onload = () => {
        if (seq !== uiSequence) return resolve();
        const d = frame.contentDocument;
        if (!d?.body) return resolve();
        if (reading && !readingUnit)
          d.documentElement.setAttribute("data-solution-reading", "");
        if (interleaved && interleavedMod) {
          readingAlignment = interleavedMod.mountInterleavedExplanations(
            frame,
            explanationHTML,
            explanationURL,
          );
          inlineReady = readingAlignment.ready;
        }
        d.addEventListener("pointerdown", () => {
          if ($("#answer-dialog").classList.contains("keypad-popup"))
            closeAnswer();
        });
        prepareBookDocument(d);
        // External links cannot navigate the application frame.
        d.querySelectorAll('a[href^="http"]').forEach((a) => {
          a.target = "_blank";
          a.rel = "noopener";
        });
        d.querySelectorAll("[data-zoom]").forEach((b) => {
          b.onclick = () => {
            const source = d.getElementById(b.dataset.zoom);
            const visual = source?.matches("svg,img")
              ? source
              : source?.querySelector("svg,img");
            if (!visual) return;
            const clone = visual.cloneNode(true);
            if (clone.tagName === "IMG") clone.src = visual.src;
            $("#figure-dialog .figure-stage").replaceChildren(clone);
            $("#figure-dialog").showModal();
          };
        });
        if (!reading && !reviewing) {
          d.querySelectorAll("[data-field]").forEach((e) => {
            e.tabIndex = 0;
            e.setAttribute("role", "button");
            e.onclick = () => openField(e.dataset.field, e);
            e.onkeydown = (ev) => {
              if (["Enter", " "].includes(ev.key)) {
                ev.preventDefault();
                openField(e.dataset.field, e);
              }
            };
          });
          d.querySelectorAll("[data-choice-fields]").forEach((e) => {
            e.tabIndex = 0;
            e.setAttribute("role", "button");
            const choose = () => {
              const ids = e.dataset.choiceFields.split(" "),
                available = ids.filter((id) => !isLocked(id));
              if (!available.length) return;
              let id = available.includes(selectedField)
                ? selectedField
                : available.find((id) => !answers()[id]);
              if (!id && ids.length > 1) {
                ask(
                  "どの解答欄に入れますか",
                  available.map((id) => [
                    exam.fields.find((f) => f.id === id).label,
                    () => setAnswer(id, e.dataset.choiceValue),
                  ]),
                );
                return;
              }
              setAnswer(id || available[0], e.dataset.choiceValue);
            };
            e.onclick = choose;
            e.onkeydown = (ev) => {
              if (["Enter", " "].includes(ev.key)) {
                ev.preventDefault();
                choose();
              }
            };
          });
        }
        if (!solution || !reading || interleaved) syncBook(d, interleaved);
        let scheduled = false;
        const resize = () => {
          if (scheduled) return;
          scheduled = true;
          requestAnimationFrame(() => {
            scheduled = false;
            if (seq === uiSequence) {
              updateTableHints(d);
              fitBookFrame(frame);
            }
          });
        };
        frameObserver = new ResizeObserver(resize);
        frameObserver.observe(d.body);
        d.fonts?.ready.then(resize);
        fitBookFrame(frame);
        resize();
        inlineReady.then(() => {
          if (interleaved) d.documentElement.dataset.interleavedReady = "true";
          resolve();
        });
      };
      frame.srcdoc = bookFrameSrcdoc(html, url);
    } catch (error) {
      if (seq === uiSequence)
        $(".book").prepend(
          Object.assign(document.createElement("p"), {
            textContent: error.message,
          }),
        );
      resolve();
    }
  });
  if (split) {
    let secondaryResolve;
    const secondaryReady = new Promise((resolve) => {
      secondaryResolve = resolve;
    });
    const other = $("#paired-problem"),
      url = new URL(section.screenProblem || section.problem, base).href;
    documentText(url)
      .then((html) => {
        if (seq !== uiSequence) return secondaryResolve();
        other.onload = () => {
          if (seq !== uiSequence) return secondaryResolve();
          const d = other.contentDocument;
          for (const e of d.querySelectorAll("[data-field]")) {
            const f = exam.fields.find((f) => f.id === e.dataset.field);
            if (f)
              e.textContent = displayValue(f, attempt.gradedAnswers?.[f.id], e);
          }
          syncBook(d);
          prepareBookDocument(d);
          const resize = () => {
            updateTableHints(d);
            fitBookFrame(other);
          };
          secondaryObserver = new ResizeObserver(resize);
          secondaryObserver.observe(d.body);
          d.fonts?.ready.then(resize);
          resize();
          secondaryResolve();
        };
        other.srcdoc = bookFrameSrcdoc(html, url);
      })
      .catch(() => secondaryResolve());
    bookReady = Promise.all([bookReady, secondaryReady, loadPairedReadingModule()]).then(
      ([, , pairedMod]) => {
        if (seq === uiSequence && pairedMod)
          readingAlignment = pairedMod.alignReadingPanes(other, frame);
      },
    );
  }
  if (!readingUnit) {
    const currentIdx = sections.findIndex((s) => s.id === sectionId);
    const remaining =
      currentIdx >= 0
        ? [...sections.slice(currentIdx + 1), ...sections.slice(0, currentIdx)]
        : [];
    const shouldPreloadStats = !reading && !reviewing;
    if (remaining.length || shouldPreloadStats) {
      const prefetchMode = reading ? "reading" : "problem";
      const prefetchIncludeProblem = Boolean(reading && (split || interleaved));
      const examBaseUrl = base.href;
      let cancelStep = null;
      let cancelStats = null;
      let active = true;
      cancelWorkspacePrefetch = () => {
        active = false;
        cancelStep?.();
        cancelStep = null;
        cancelStats?.();
        cancelStats = null;
      };
      bookReady.then(() => {
        if (!active || seq !== uiSequence || !exam || !attempt) return;
        if (!shouldAutoPrefetch()) return;
        if (shouldPreloadStats) {
          cancelStats = scheduleIdleWork(
            () => {
              cancelStats = null;
              if (!active || seq !== uiSequence || !exam || !attempt) return;
              return preloadResultStats(store.storage);
            },
            { delayMs: 120, timeoutMs: 1200 },
          );
        }
        if (!remaining.length) return;
        const [firstNext, ...rest] = remaining;
        const scheduleRest = (queue) => {
          if (!active || seq !== uiSequence || !queue.length) return;
          const [targetSec, ...tail] = queue;
          cancelStep = scheduleIdleWork(
            () => {
              cancelStep = null;
              if (!active || seq !== uiSequence || !exam || !attempt) return;
              return prefetchExamSection({
                section: targetSec,
                examBaseUrl,
                mode: prefetchMode,
                includeProblem: prefetchIncludeProblem,
              }).then(() => scheduleRest(tail));
            },
            { delayMs: 250, timeoutMs: 1500 },
          );
        };
        prefetchExamSection({
          section: firstNext,
          examBaseUrl,
          mode: prefetchMode,
          includeProblem: prefetchIncludeProblem,
        }).then(() => scheduleRest(rest));
      });
    }
  }
  renderStatus();
  tick();
}
window.matchMedia("(min-width:1000px)").addEventListener("change", () => {
  if (readingMode && attempt) renderWorkspace();
});

function renderStatus() {
  const out = $("#answer-status");
  if (!out) return;
  out.replaceChildren();
  for (const s of exam.sections.filter((s) => viewSections().includes(s.id))) {
    const h = document.createElement("h3");
    h.textContent = s.title;
    out.append(h);
    const g = document.createElement("div");
    g.className = "answer-grid";
    for (const f of exam.fields.filter((f) => f.sectionId === s.id)) {
      const val = answers()[f.id] || "",
        flag = attempt.flags.includes(f.id);
      const b = button(
        `${f.label} ${val || "—"}${flag ? " 🏳️" : ""}`,
        async () => {
          closeAnswer();
          if (sectionId !== f.sectionId || solution) {
            sectionId = f.sectionId;
            solution = false;
            renderWorkspace();
          }
          await bookReady;
          const el = frame.contentDocument.querySelector(
            `[data-field="${f.id}"]`,
          );
          if (el) {
            el.scrollIntoView({ block: "center" });
            el.focus({ preventScroll: true });
          }
        },
        `${val ? "answered" : ""} ${flag ? "flagged" : ""}`,
      );
      b.setAttribute(
        "aria-label",
        `${s.title} ${f.label} ${val ? "回答 " + val : "未回答"}${flag ? " 見直し" : ""}`,
      );
      g.append(b);
    }
    out.append(g);
  }
}
function displayValue(f, value, e) {
  const label = e?.dataset.original || f.label;
  if (!value) return label;
  if (f.type === "text") return `${label} ${value}`;
  const c = f.choices.find((c) => c.value === value);
  if (e?.dataset.part !== undefined)
    return `${label} ${c?.parts?.[Number(e.dataset.part)] || value}`;
  if (e?.dataset.display === "content")
    return `${label} ${circle(value)} ${c?.text || value}`;
  return `${label} ${circle(value)}`;
}

function syncBook(d = frame?.contentDocument, force = false) {
  if (!d || (!force && d === frame?.contentDocument && solution)) return;
  const result = reviewing ? reviewState.result : attempt.result;
  const values = reviewing
    ? reviewState.answers
    : readingMode
      ? attempt.gradedAnswers || {}
      : attempt.answers;
  for (const e of d.querySelectorAll("[data-field]")) {
    const f = exam.fields.find((f) => f.id === e.dataset.field);
    if (!f) continue;
    const value = values[f.id] || "";
    e.textContent = displayValue(f, value, e);
    e.dataset.filled = String(!!value);
    e.dataset.locked = String(isLocked(f.id));
    e.dataset.readonly = String(reviewing || readingMode);
    e.setAttribute("aria-label", `解答欄${f.label}: ${value || "未回答"}`);
    e.setAttribute("aria-disabled", String(isLocked(f.id)));
    delete e.dataset.verdict;
    if ((reviewing || attempt.showCorrectness) && result) {
      const u = result.units.find((u) => u.fields.includes(f.id));
      if (u && u.answers.every((v, i) => v === (values[u.fields[i]] || "")))
        e.dataset.verdict = !u.answered
          ? "unanswered"
          : u.correct
            ? "correct"
            : u.points > 0
              ? "partial"
              : "incorrect";
    }
  }
  for (const e of d.querySelectorAll("[data-position]")) {
    let label = e.querySelector(".mock-insert");
    if (!label) {
      label = d.createElement("span");
      label.className = "mock-insert";
      e.append(label);
    }
    label.textContent =
      values["q3-コ"] === e.dataset.position ? " kakuteisu = 0" : "";
  }
  for (const e of d.querySelectorAll("[data-choice-fields]")) {
    const selected = e.dataset.choiceFields
      .split(" ")
      .some((id) => values[id] === e.dataset.choiceValue);
    e.dataset.selected = String(selected);
    e.dataset.readonly = String(reviewing || readingMode);
    delete e.dataset.verdict;
    if (selected && reviewing) {
      const ids = e.dataset.choiceFields.split(" "),
        unit = result.units.find((u) => u.fields.includes(ids[0]));
      if (unit)
        e.dataset.verdict = unit.correct
          ? "correct"
          : unit.points > 0
            ? "partial"
            : "incorrect";
    }
    e.setAttribute("aria-pressed", String(selected));
  }
}
function activeEditorContext() {
  if (document.body.dataset.view === "quick-try" && quickSession) {
    const locked = Boolean(quickSession.result);
    return {
      exam: quickSession.exam,
      answers: () => quickSession.answers,
      isLocked: () => locked,
      allowFlag: false,
      getField: (id) =>
        quickSession.item.fieldIds.includes(id)
          ? quickSession.exam.fields.find((f) => f.id === id)
          : null,
      onUpdated: () => {
        const pDoc = quickSession.view?.getProblemDocument?.();
        if (pDoc) syncQuickTryBook(pDoc);
        quickSession.view?.updateAnswerUI?.(
          quickSession.answers,
          $("#answer-dialog").open ? selectedField : null,
        );
      },
    };
  }
  return {
    exam,
    answers: () => answers(),
    isLocked: () => isLocked(),
    allowFlag: true,
    getField: (id) => exam?.fields.find((f) => f.id === id),
    onUpdated: () => {
      persist();
      syncBook();
      renderStatus();
    },
  };
}

function setAnswer(id, value) {
  const ctx = activeEditorContext();
  if (ctx.isLocked(id)) return;
  const f = ctx.getField(id);
  if (!f) return;
  try {
    ctx.answers()[id] = normalize(f, value);
  } catch {
    return;
  }
  ctx.onUpdated();
  if (selectedField === id && $("#answer-dialog").open) {
    renderEditor();
    positionKeypad();
  }
}
function positionKeypad() {
  const d = $("#answer-dialog");
  if (
    !d.open ||
    !d.classList.contains("keypad-popup") ||
    !activeAnchor?.isConnected
  )
    return;
  const local = activeAnchor.getBoundingClientRect();
  const frameEl = activeAnchor.ownerDocument?.defaultView?.frameElement;
  const fr = frameEl ? frameEl.getBoundingClientRect() : { left: 0, top: 0 };
  const r = {
    left: fr.left + local.left,
    top: fr.top + local.top,
    bottom: fr.top + local.bottom,
  };
  const gap = 8,
    margin = 10,
    width = Math.min(310, innerWidth - margin * 2);
  d.style.width = width + "px";
  d.style.maxHeight = innerHeight - 2 * margin + "px";
  const h = d.getBoundingClientRect().height,
    below = innerHeight - r.bottom - gap - margin,
    above = r.top - gap - margin;
  const bottom = below >= h || below >= above;
  const available = bottom ? below : above;
  if (available > 200) d.style.maxHeight = Math.min(h, available) + "px";
  const height = d.getBoundingClientRect().height;
  d.style.left =
    Math.max(margin, Math.min(r.left, innerWidth - width - margin)) + "px";
  d.style.top =
    Math.max(
      margin,
      Math.min(
        bottom ? r.bottom + gap : r.top - gap - height,
        innerHeight - height - margin,
      ),
    ) + "px";
}
function openField(id, anchor) {
  const ctx = activeEditorContext();
  if (ctx.isLocked(id)) return;
  closeAnswer();
  const f = ctx.getField(id);
  if (!f) return;
  selectedField = id;
  activeAnchor = anchor;
  const d = $("#answer-dialog");
  d.removeAttribute("style");
  d.classList.toggle("keypad-popup", f.type === "text");
  renderEditor();
  if (f.type === "text") {
    d.show();
    positionKeypad();
  } else d.showModal();
  ctx.onUpdated();
}

function renderEditor() {
  const ctx = activeEditorContext();
  const f = ctx.getField(selectedField);
  if (!f) return;
  const value = ctx.answers()[f.id] || "";
  $("#confirm-answer").hidden = f.type !== "text";
  $("#flag-answer").hidden = !ctx.allowFlag;
  $("#answer-title").textContent =
    `${ctx.exam.sections.find((s) => s.id === f.sectionId).title}　解答欄 ${f.label}`;
  const out = $("#answer-options");
  out.replaceChildren();
  if (f.type === "text") {
    const display = document.createElement("div");
    display.className = "key-display";
    display.textContent = value || "—";
    display.setAttribute("aria-live", "polite");
    out.append(display);
    const keys = document.createElement("div");
    keys.className = "keypad";
    for (const c of "0123456789ABCDEF") {
      const b = button(c, () =>
        setAnswer(f.id, (value + c).slice(-f.maxLength)),
      );
      b.disabled = !f.allowed.includes(c);
      keys.append(b);
    }
    out.append(
      keys,
      button("1文字削除", () => setAnswer(f.id, value.slice(0, -1))),
    );
  } else {
    for (const c of f.choices) {
      const b = button(
        `${c.value === value ? "✓ " : ""}${"⓪①②③④⑤⑥⑦⑧⑨"[Number(c.value)] || c.value} ${c.text}`,
        () => {
          setAnswer(f.id, c.value);
          $("#answer-dialog").close();
        },
      );
      b.setAttribute("aria-pressed", String(c.value === value));
      out.append(b);
    }
  }
  if (ctx.allowFlag && attempt) {
    $("#flag-answer").textContent = attempt.flags.includes(f.id)
      ? "🏳️ 見直しを解除"
      : "🏳️ 見直し";
  }
}
$("#clear-answer").onclick = () => setAnswer(selectedField, "");
$("#flag-answer").onclick = () => {
  if (!attempt) return;
  const i = attempt.flags.indexOf(selectedField);
  if (i < 0) attempt.flags.push(selectedField);
  else attempt.flags.splice(i, 1);
  persist();
  renderEditor();
  renderStatus();
};
$("#answer-dialog").addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    closeAnswer();
    return;
  }
  const ctx = activeEditorContext();
  const f = ctx.getField(selectedField);
  if (f?.type !== "text" || e.ctrlKey || e.metaKey || e.altKey) return;
  let value = ctx.answers()[f.id] || "";
  if (e.key === "Backspace") {
    e.preventDefault();
    setAnswer(f.id, value.slice(0, -1));
  } else if (e.key.length === 1 && f.allowed.includes(e.key.toUpperCase())) {
    e.preventDefault();
    setAnswer(f.id, (value + e.key.toUpperCase()).slice(-f.maxLength));
  } else if (e.key === "Enter") {
    $("#answer-dialog").close();
  }
});
function requestPause(toList) {
  if (reviewing || readingMode) return;
  if (toList && attempt.mode === "timed") {
    return leave();
  }
  ask("中断のしかたを選ぶ", [
    ["採点せずに中断", () => leave(navigationContext.origin, true)],
    ["ここまでを採点して中断", () => doGrade("interim")],
  ]);
}
function doGrade(kind = "final") {
  if (
    documentLeaving ||
    attempt?.status !== "active" ||
    reviewing ||
    readingMode
  )
    return;
  if ($("#answer-dialog").open) $("#answer-dialog").close();
  const graded = structuredClone(attempt);
  submit(exam, graded);
  graded.gradingKind = kind === "interim" ? "interim" : "final";
  const saved = persist(graded);
  if (!saved && kind === "interim") return offerSaveRetry(() => doGrade(kind));
  attempt = graded;
  if (saved) checkpoint(attempt);
  trackExamAction(
    "grade",
    exam,
    attempt,
    kind === "interim" ? "interim" : kind === "timeout" ? "timeout" : "final",
  );
  if (kind === "interim") trackExamAction("pause", exam, attempt, "graded");
  renderResults({ record: true });
}
function tick() {
  if (documentLeaving || !attempt || !$("#timer")) return;
  const ms = elapsed(attempt);
  const label = reviewing
    ? "成績には反映しません"
    : time(
        attempt.mode === "timed"
          ? Math.max(0, exam.durationSeconds * 1000 - ms)
          : ms,
      );
  document.querySelectorAll("#timer, [data-run-timer]").forEach((node) => {
    node.textContent = label;
  });
  if (
    !reviewing &&
    attempt.status === "active" &&
    attempt.mode === "timed" &&
    ms >= exam.durationSeconds * 1000
  ) {
    attempt.elapsedMs = exam.durationSeconds * 1000;
    attempt.startedAt = null;
    $("#action-dialog").close();
    doGrade("timeout");
    if (!saveFailed) notify("制限時間になったため採点しました。");
  }
}
setInterval(tick, 1000);
// A restore aborted during unload must not rewrite the next document's URL.
window.addEventListener("beforeunload", (event) => {
  if (saveFailed && attempt?.status === "active" && !persist()) {
    event.preventDefault();
    event.returnValue = "";
    return;
  }
  documentLeaving = true;
});
window.addEventListener("pageshow", (event) => {
  documentLeaving = false;
  const state = window.history.state?.studyAtlasMock;
  if (
    event.persisted &&
    state?.view === "workspace" &&
    attempt?.mode === "timed" &&
    attempt.status === "paused"
  )
    restoreNavigation(state).catch(() => leave());
});
let traversingHistory = false;
window.navigation?.addEventListener("navigate", event => {
  traversingHistory = event.navigationType === "traverse" && !event.destination.sameDocument;
});
window.addEventListener("pagehide", () => {
  documentLeaving = true;
  if (attempt?.mode === "timed") {
    if (attempt.status === "active" && pauseActiveAttempt(true, traversingHistory)) {
      releaseLock?.();
      releaseLock = null;
    }
  } else if (traversingHistory) pauseActiveAttempt();
  else if (attempt?.status === "active" && !reviewing && !readingMode) persist();
  traversingHistory = false;
  const current = window.history.state?.studyAtlasMock;
  if (current) {
    const saved = {
      ...current,
      scrollY: window.scrollY,
      historyTableScroll:
        document.body.dataset.view === "history"
          ? $(".history-page .table-wrap")?.scrollLeft || 0
          : historyTableScroll,
    };
    window.history.replaceState({ studyAtlasMock: saved }, "", location.href);
    try {
      sessionStorage.setItem(navigationKey, JSON.stringify(saved));
    } catch {}
  }
});
document.addEventListener("visibilitychange", () => {
  if (
    document.hidden &&
    attempt?.status === "active" &&
    !reviewing &&
    !readingMode
  )
    persist();
});
function scoreMark(unit) {
  return unit.correct ? "○" : unit.points > 0 ? `△${unit.points}` : "✕";
}
function fullPatterns(rule, max) {
  if (rule.kind === "cases")
    return rule.cases.filter((c) => c.points === max).map((c) => c.answers);
  if (rule.kind === "conditional")
    return [...fullPatterns(rule.then, max), ...fullPatterns(rule.else, max)];
  return rule.patterns || [];
}
function answerMark(field, value) {
  return value ? (field.type === "choice" ? circle(value) : value) : "—";
}
function requestDiscard(id, scope = null) {
  const remove = () => {
    if (attempt?.id === id) discardAttempt(id);
    else {
      store.discard(id);
      renderHistory();
    }
  };
  if (!scope) {
    const verb = document.body.dataset.view === "results" ? "破棄" : "削除";
    ask(
      `この${verb === "破棄" ? "採点結果を破棄" : "学習履歴を削除"}しますか？この端末の履歴から削除され、取り消せません。`,
      [
        ["キャンセル", () => {}],
        [verb + "する", remove],
      ],
    );
    $("#action-options").lastElementChild.classList.add("subtle-danger");
    return;
  }
  const title =
    catalogSections.find(([value]) => value === scope)?.[1] || "この大問";
  ask(
    `${title}は通し受験から表示しています。削除すると元の通し受験全体の履歴が消えます。`,
    [
      ["キャンセル", () => {}],
      ["元の通し受験の履歴を削除する", remove],
    ],
  );
}
function discardAttempt(id) {
  store.discard(id);
  if (attempt?.id === id) {
    releaseLock?.();
    releaseLock = null;
    attempt = null;
    reviewing = false;
    solution = false;
    reviewState = null;
  }
  if (navigationContext.origin === "history") renderHistory();
  else renderCatalog();
  restoreScroll(rootPositions[navigationContext.origin]);
  notify("この端末の履歴から削除しました");
}
function renderUnitTable(r, runs) {
  const out = $("#unit-results"),
    head = $("#unit-head");
  out.replaceChildren();
  const older = historyExpanded ? runs.filter((a) => a.id !== attempt.id) : [];
  head.innerHTML = `<tr><th>問題番号<br>（配点）</th><th>設問</th><th>解答<br>記号</th><th>正解</th><th>配点</th>${older.map((a, i) => `<th>${i + 1}回目の回答</th><th>${i + 1}回目の得点</th>`).join("")}<th>${historyExpanded ? "今回の回答" : "あなたの回答"}</th><th>${historyExpanded ? "今回の得点" : "正誤"}</th><th>平均<br>得点率</th></tr>`;
  const units = r.units;
  for (let n = 0; n < units.length; n++) {
    const u = units[n],
      def = exam.scoring.find((x) => x.id === u.id),
      section = exam.sections.find((x) => x.id === u.sectionId),
      question = def.question || 1;
    const sectionUnits = units.filter((x) => x.sectionId === u.sectionId),
      questionUnits = sectionUnits.filter(
        (x) =>
          (exam.scoring.find((d) => d.id === x.id).question || 1) === question,
      );
    const firstSection = sectionUnits[0].id === u.id,
      firstQuestion = questionUnits[0].id === u.id;
    const patterns = fullPatterns(def.rule, def.maxPoints);
    u.fields.forEach((id, index) => {
      const f = exam.fields.find((x) => x.id === id),
        tr = document.createElement("tr");
      let cells = "";
      if (index === 0 && firstSection)
        cells += `<th rowspan="${sectionUnits.reduce((n, u) => n + u.fields.length, 0)}" scope="rowgroup">${esc(section.title)}<br>（${section.maxPoints}）</th>`;
      if (index === 0 && firstQuestion)
        cells += `<td rowspan="${questionUnits.reduce((n, u) => n + u.fields.length, 0)}">${question}</td>`;
      cells += `<th scope="row"><span class="answer-symbol">${esc(f.label)}</span></th><td>${[...new Set(patterns.map((p) => answerMark(f, p[index])))].map(esc).join(" / ")}</td>`;
      if (index === 0)
        cells += `<td rowspan="${u.fields.length}">${u.maxPoints}${u.fields.length > 1 ? "＊" : ""}</td>`;
      for (const old of older) {
        const unit = old.result.units.find((x) => x.id === u.id);
        cells += `<td>${esc(answerMark(f, unit?.answers[index]))}</td>`;
        if (index === 0)
          cells += `<td rowspan="${u.fields.length}">${unit ? unit.points : "—"}</td>`;
      }
      cells += `<td class="your-answer">${esc(answerMark(f, u.answers[index]))}</td>`;
      if (index === 0)
        cells += `<td rowspan="${u.fields.length}" class="${u.correct ? "correct" : u.points > 0 ? "partial" : "incorrect"}">${historyExpanded ? u.points : scoreMark(u)}</td><td rowspan="${u.fields.length}" data-unit-rate="${u.id}">—</td>`;
      tr.innerHTML = cells;
      out.append(tr);
    });
  }
  const table = $("#unit-table");
  table.classList.toggle("with-history", historyExpanded);
  $("#unit-block").classList.toggle("expanded", historyExpanded);
  $("#toggle-history").textContent = historyExpanded
    ? "過去の成績を閉じる"
    : "過去の成績も表示する";
}
let resultStats = null;
function applyResultStats(stats, r) {
  for (const section of r.sections) {
    const v = stats.sections[section.id];
    $(`#avg-${section.id}`).textContent =
      v.points === null ? "—" : v.points.toFixed(1) + "点";
    $(`#rate-${section.id}`).textContent =
      v.rate === null ? "—" : (v.rate * 100).toFixed(1) + "%";
  }
  for (const u of stats.units) {
    const el = document.querySelector(`[data-unit-rate="${u.id}"]`);
    if (el)
      el.textContent =
        u.averageRate === null ? "—" : (u.averageRate * 100).toFixed(1) + "%";
  }
  const relevant = r.sections.map((s) => stats.sections[s.id]);
  const ready = relevant.every((s) => s.available),
    points = ready ? relevant.reduce((n, s) => n + s.points, 0) : null;
  $("#avg-total").textContent =
    points === null ? "—" : points.toFixed(1) + "点";
  $("#rate-total").textContent =
    points === null ? "—" : ((points / r.maxPoints) * 100).toFixed(1) + "%";
}
function renderResults({ record = false } = {}) {
  setView("results");
  closeAnswer();
  const seq = ++uiSequence;
  frameObserver?.disconnect();
  secondaryObserver?.disconnect();
  solution = false;
  readingMode = false;
  const current = attempt,
    r = sliceResult(current.result, navigationContext.scopeSectionId);
  if (!r) return renderWorkspace();
  app.innerHTML = `<section class="results"><div class="result-heading"><div><p class="eyebrow">${esc(examLabel(exam))}${archivedEdition(exam.id, exam.version) ? "（改訂前）" : ""} / RESULT</p><h1>採点結果</h1></div></div><div class="summary-block"><div class="actions result-actions" id="result-actions"></div><div class="table-wrap"><table class="summary-table"><thead><tr><th>大問</th><th>あなたの<wbr>得点</th><th>あなたの<wbr>得点率</th><th>平均<wbr>得点</th><th>平均<wbr>得点率</th></tr></thead><tbody id="section-results"></tbody><tfoot><tr><th>合計</th><td>${r.points} / <span class="score-maximum">${r.maxPoints}点</span></td><td>${((r.points / r.maxPoints) * 100).toFixed(1)}%</td><td id="avg-total">—</td><td id="rate-total">—</td></tr></tfoot></table></div></div><div class="unit-block" id="unit-block"><div class="unit-heading"><h2>解答・採点</h2><button id="toggle-history" class="subtle-button">過去の成績も表示する</button></div><div class="table-wrap unit-table-wrap"><table id="unit-table"><thead id="unit-head"></thead><tbody id="unit-results"></tbody></table></div><p class="muted score-footnote">＊は複数の解答欄をまとめて採点します。</p></div></section>`;
  if (isInterrupted(current))
    $("#result-actions").append(button("解答を再開", () => resumeGraded(), "resume-action"));
  $("#result-actions").append(
    button("解説を読む", openReading),
    button("一覧に戻る", () => leave("catalog"), "back-to-catalog"),
    button("学習履歴に戻る", () => leave("history"), "back-to-history"),
    button(
      "この採点結果を破棄する",
      () =>
        requestDiscard(
          current.id,
          navigationContext.scopeSectionId && current.mode !== "section"
            ? navigationContext.scopeSectionId
            : null,
        ),
      "subtle-danger discard-result",
    ),
  );
  $(".discard-result").id = "discard-result";
  for (const section of r.sections)
    $("#section-results").insertAdjacentHTML(
      "beforeend",
      `<tr><th>${esc(section.title)}</th><td>${section.points} / <span class="score-maximum">${section.maxPoints}点</span></td><td>${((section.points / section.maxPoints) * 100).toFixed(1)}%</td><td id="avg-${section.id}">—</td><td id="rate-${section.id}">—</td></tr>`,
    );
  const runs = store
    .list()
    .filter(
      (a) =>
        a.examId === current.examId &&
        compatibleVersion(a.examId, a.examVersion) === current.examVersion &&
        a.mode === current.mode &&
        a.sectionIds.join() === current.sectionIds.join() &&
        a.result &&
        a.createdAt <= current.createdAt,
    )
    .sort((a, b) => a.createdAt - b.createdAt);
  renderUnitTable(r, runs);
  $("#toggle-history").onclick = () => {
    historyExpanded = !historyExpanded;
    setView("results");
    renderUnitTable(r, runs);
    if (resultStats) applyResultStats(resultStats, r);
  };
  resultStats = null;
  resetTop();
  const activeExam = exam;
  const update = (rows) => {
    if (seq !== uiSequence || attempt !== current) return;
    resultStats = calculateStats(activeExam, rows);
    applyResultStats(resultStats, r);
  };
  // Save and start sending immediately. The report itself never waits for the network.
  let delivery;
  if (record && !reviewing) {
    try {
      store.save(current);
      delivery = sendUnsentUnits(activeExam, current, store).catch(() => null);
    } catch { /* Never submit a result that could not be saved. */ }
  }
  loadResultStats(activeExam, delivery, store.storage, fetch, Date.now, update).then(update).catch(() => {});
}

function resumeGraded() {
  navigationContext.scopeSectionId = null;
  solution = false;
  readingMode = false;
  reviewing = false;
  if (
    attempt.mode === "timed" &&
    elapsed(attempt) >= exam.durationSeconds * 1000
  ) {
    ask("制限時間後の継続", [
      [
        "時間制限を外して同じ受験を続ける",
        () => {
          resume(attempt, false);
          attempt.gradeBeforeExtension = true;
          attempt.continuedAfterDeadline = true;
          attempt.originalMode ||= attempt.mode;
          attempt.mode = "untimed";
          persist();
          renderWorkspace();
        },
      ],
    ]);
  } else {
    resume(attempt, false);
    persist();
    renderWorkspace();
  }
}
window.addEventListener("atlas:applied", (event) => {
  if (!event.detail.some((g) => g === "exams" || g === "pauses" || g === "quicktry")) return;
  if (event.detail.includes("quicktry")) quickReservedFirst = null;
  if (document.body.dataset.view === "history") renderHistory();
  else if (document.body.dataset.view === "catalog") renderCatalog();
});
export async function initializeApp({ entries, view, action } = {}) {
  try {
    catalog =
      entries ||
      (await fetch("catalog.json").then((r) => {
        if (!r.ok) throw Error("模試一覧を取得できません。");
        return r.json();
      }));
    quickSummaryItems = buildQuickTryItemsFromSummary(quickTrySummary, catalog);
    if (view) Object.assign(catalogView, view);
    // Bind the full app's catalog before a potentially failing manifest request.
    // A failed first start must leave working controls available for retry.
    if (["begin", "resume", "history"].includes(action?.kind)) renderCatalog();
    let saved = window.history.state?.studyAtlasMock;
    if (!saved) {
      try {
        saved = JSON.parse(sessionStorage.getItem(navigationKey));
      } catch {}
    }
    const fragment = location.hash.slice(1);
    if (action?.kind === "quick-try") {
      await startQuickTry(
        action.settings || quickSettings,
        null,
        null,
        action.initialSelection || null,
        {
          persist: action.persist !== false,
          returnUrl: action.returnUrl || null,
        },
      );
    } else if (action?.kind === "begin")
      await begin(
        catalog.find((e) => e.id === action.examId),
        action.mode,
        action.sectionId,
      );
    else if (action?.kind === "resume") await openAttempt(action.id, "resume");
    else if (action?.kind === "result") await openAttempt(action.id, "result");
    else if (action?.kind === "history") renderHistory(action.filter);
    else if (
      saved &&
      ((fragment === "history" && saved.view === "history") ||
        (fragment === "quick-try" && saved.view === "quick-try") ||
        (fragment && fragment === saved.id))
    )
      await restoreNavigation(saved);
    else if (fragment === "history") renderHistory();
    else if (fragment === "quick-try") {
      const launchParams = parseQuickTryLaunchParams(location.search, location.origin);
      if (launchParams) {
        await startQuickTry(launchParams.settings, null, null, null, {
          persist: false,
          returnUrl: launchParams.returnUrl,
        });
      } else {
        await startQuickTry(quickSettings);
      }
    }
    else {
      const launchParams = !fragment
        ? parseQuickTryLaunchParams(location.search, location.origin)
        : null;
      if (launchParams) {
        await startQuickTry(launchParams.settings, null, null, null, {
          persist: false,
          returnUrl: launchParams.returnUrl,
        });
      } else {
        const stored = fragment ? store.load(fragment) : null;
        if (stored?.mode === "timed" && stored.status === "paused" && !stored.result)
          await renderCatalog();
        else if (stored) await openAttempt(fragment);
        else await renderCatalog();
      }
    }
    window.addEventListener("popstate", (event) => {
      const fragment = location.hash.slice(1);
      const stored =
        fragment && fragment !== "history" && fragment !== "quick-try"
          ? store.load(fragment)
          : null;
      const routed = event.state?.studyAtlasMock;
      const matches =
        routed &&
        (fragment === "history"
          ? routed.view === "history"
          : fragment === "quick-try"
            ? routed.view === "quick-try"
            : fragment
              ? routed.id === fragment
              : routed.view === "catalog");
      const state =
        (matches ? routed : null) ||
        (fragment === "history"
          ? { view: "history" }
          : fragment === "quick-try"
            ? { view: "quick-try" }
            : stored
              ? { view: stored.result ? "results" : "workspace", id: fragment }
              : { view: "catalog" });
      restoreNavigation(state).catch(() => {
        navigationReplay = false;
        if (!documentLeaving) leave("catalog");
      });
    });
  } catch (e) {
    app.innerHTML = `<p class="error-note">読み込みに失敗しました。${esc(e.message)}</p>`;
  }
}
