// Catalog only: exam data, grading, history tables and reading UI load on demand.
import "../assets/transfer/changes.mjs";
import { bindHeaderScroll, mountCompactNav } from "../assets/atlas-compact-nav.mjs";
import { AttemptStore } from "./engine/attempt.mjs";
import {
  QuickTrySettingsStore,
  QuickTryHistoryStore,
  buildQuickTryItemsFromSummary,
  selectNextQuickTryItem,
  resolveEffectiveQuickTrySettings,
  quickTryHistorySignature,
  quickTryChunkPaths,
} from "./engine/quick-try.mjs?v=2026122002";
import {
  scheduleIdleWork,
  shouldAutoPrefetch,
  prefetchQuickTryProblem,
} from "./engine/prefetch.mjs?v=2026122002";
import {
  parseQuickTryLaunchParams,
  consumeWarmHintSelection,
} from "./engine/quick-try-launch.mjs?v=2026123003";
import {
  defaultCatalogView,
  renderCatalogContents,
} from "./ui/catalog-page.mjs?v=2026122002";
const siteHeader = document.querySelector(".site-header");
mountCompactNav(siteHeader);
bindHeaderScroll(siteHeader, { mobileOnly: true });

const target = document.querySelector("#app"),
  store = new AttemptStore(),
  quickSettingsStore = new QuickTrySettingsStore(),
  quickHistoryStore = new QuickTryHistoryStore();
const entries = JSON.parse(document.querySelector("#exam-catalog").textContent);
const summaryEl = document.querySelector("#quick-try-summary");
const quickTrySummary = summaryEl
  ? JSON.parse(summaryEl.textContent)
  : { total: 0, byExamType: { all: 0, original: 0, past: 0 }, byKey: {} };
const quickSummaryItems = buildQuickTryItemsFromSummary(quickTrySummary, entries);
let quickSettings = quickSettingsStore.load();
// Opening the catalog starts at the top, without replaying a saved scroll offset.
history.scrollRestoration = "manual";
const view = defaultCatalogView();
let application, samples;
let reservedFirst = null;
let cancelWarmup = null;
const notify = (error) => {
  document.querySelector("#notice").textContent =
    error.message || "操作を完了できませんでした。もう一度お試しください。";
};
function loadQuickHistorySafe() {
  try {
    return quickHistoryStore.load().items;
  } catch {
    return {};
  }
}
function reservationKey(effectiveSettings, historyItems) {
  return JSON.stringify(effectiveSettings) + "|" + quickTryHistorySignature(historyItems);
}
function reserveFirstQuickTry(settings = quickSettings, historyItems = loadQuickHistorySafe()) {
  if (!quickSummaryItems.length) {
    reservedFirst = null;
    return null;
  }
  const { settings: effective } = resolveEffectiveQuickTrySettings(
    quickTrySummary,
    settings,
    historyItems,
  );
  const key = reservationKey(effective, historyItems);
  if (reservedFirst?.key === key && reservedFirst?.selection?.item) {
    return reservedFirst;
  }
  const selection = selectNextQuickTryItem({
    items: quickSummaryItems,
    settings: effective,
    historyItems,
  });
  reservedFirst = selection?.item ? { key, selection } : null;
  return reservedFirst;
}
function stopWarmup() {
  if (cancelWarmup) {
    cancelWarmup();
    cancelWarmup = null;
  }
}
function warmupQuickTry({ delayMs = 350 } = {}) {
  stopWarmup();
  if (
    application ||
    view.mode !== "quick" ||
    !shouldAutoPrefetch() ||
    !quickSummaryItems.length
  ) {
    if (view.mode !== "quick") reservedFirst = null;
    return;
  }
  const historyItems = loadQuickHistorySafe();
  const reserved = reserveFirstQuickTry(quickSettings, historyItems);
  if (!reserved?.selection?.item) return;
  const { key, selection } = reserved;
  const item = selection.item;
  cancelWarmup = scheduleIdleWork(
    () => {
      cancelWarmup = null;
      if (application || view.mode !== "quick" || reservedFirst?.key !== key) return;
      import("./app.mjs?v=2026123003").catch(() => {});
      const entry = entries.find((e) => e.id === item.examId);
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
function sampleHistory() {
  if (!document.querySelector('meta[name="mock-exams-preview-samples"]'))
    return Promise.resolve();
  return (samples ||= import("./engine/preview-history.mjs")
    .then(({ seedPreviewHistory }) => seedPreviewHistory(entries, store))
    .catch(() => notify(new Error("サンプル履歴を準備できませんでした。"))));
}
async function launch(action) {
  stopWarmup();
  if (application) return application;
  application = (async () => {
    if (action?.kind === "history" || (!action && location.hash))
      await sampleHistory();
    const { initializeApp } = await import("./app.mjs?v=2026123003");
    await initializeApp({ entries, view, action });
  })().catch((error) => {
    application = null;
    notify(error);
  });
  return application;
}
function render() {
  if (application) return;
  document.body.dataset.view = "catalog";
  let records = [];
  let quickHistoryItems = {};
  try {
    records = store.list();
    quickHistoryItems = quickHistoryStore.load().items;
  } catch {
    notify(new Error("ブラウザ保存を利用できません。設定を確認してください。"));
  }
  renderCatalogContents({
    target,
    catalog: entries,
    history: records,
    catalogView: view,
    quickTrySummary,
    quickTrySettings: quickSettings,
    quickTryHistory: quickHistoryItems,
    onChange: () => {
      render();
      if (view.mode === "quick") warmupQuickTry({ delayMs: 80 });
      else stopWarmup();
    },
    onQuickSettingsChange: (next) => {
      quickSettings = quickSettingsStore.save(next);
      render();
      warmupQuickTry({ delayMs: 80 });
    },
    onStart: (entry, mode, sectionId) =>
      launch({ kind: "begin", examId: entry.id, mode, sectionId }),
    onStartQuickTry: (settings) => {
      stopWarmup();
      const historyItems = loadQuickHistorySafe();
      const { settings: effective } = resolveEffectiveQuickTrySettings(
        quickTrySummary,
        settings,
        historyItems,
      );
      const key = reservationKey(effective, historyItems);
      const initialSelection =
        reservedFirst?.key === key && reservedFirst?.selection?.item
          ? reservedFirst.selection
          : null;
      return launch({ kind: "quick-try", settings, initialSelection });
    },
    onResume: (id) => launch({ kind: "resume", id }),
    onResult: (id) => launch({ kind: "result", id }),
    onHistory: (filter) => launch({ kind: "history", filter }),
    onError: notify,
  });
}
window.addEventListener("atlas:applied", (event) => {
  if (event.detail.some((g) => g === "exams" || g === "pauses" || g === "quicktry")) {
    if (event.detail.includes("quicktry")) reservedFirst = null;
    render();
    if (!application && view.mode === "quick") warmupQuickTry({ delayMs: 200 });
  }
});
const launchParams = !location.hash
  ? parseQuickTryLaunchParams(location.search, location.origin)
  : null;
if (location.hash) launch();
else if (launchParams) {
  const historyItems = loadQuickHistorySafe();
  const initialSelection =
    consumeWarmHintSelection({
      items: quickSummaryItems,
      settings: launchParams.settings,
      historyItems,
    }) ||
    selectNextQuickTryItem({
      items: quickSummaryItems,
      settings: launchParams.settings,
      historyItems,
    });
  if (initialSelection?.item && shouldAutoPrefetch()) {
    const entry = entries.find((e) => e.id === initialSelection.item.examId);
    if (entry) {
      const rootUrl = new URL(".", location.href).href;
      const manifestUrl = new URL(entry.manifest, rootUrl).href;
      const { problemFile } = quickTryChunkPaths(initialSelection.item);
      const problemUrl = new URL(problemFile, rootUrl).href;
      prefetchQuickTryProblem({
        item: initialSelection.item,
        manifestUrl,
        problemUrl,
        mockExamsRootUrl: rootUrl,
      }).catch(() => {});
    }
  }
  launch({
    kind: "quick-try",
    settings: launchParams.settings,
    persist: false,
    returnUrl: launchParams.returnUrl,
    initialSelection: initialSelection?.item ? initialSelection : null,
  });
} else {
  // Fresh visits start with the catalog defaults. The full app handles in-page navigation.
  render();
  warmupQuickTry({ delayMs: 350 });
  // Preview fixtures are unrelated to first paint.
  const prepare = () =>
    sampleHistory().then(() => {
      if (!application) render();
    });
  if ("requestIdleCallback" in window)
    requestIdleCallback(prepare, { timeout: 2000 });
  else setTimeout(prepare, 0);
}
window.addEventListener("popstate", () => {
  if (!application) {
    if (location.hash) launch();
    else render();
  }
});
