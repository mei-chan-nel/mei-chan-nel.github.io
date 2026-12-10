import { createResultPanels } from "./result-panels.js?v=20261210-mobile";

export const COMPACT_MEDIA_QUERY = "(max-width: 767px), (max-height: 520px)";

/** プログラム枠の下端に置く1行要約の内容を優先順で組み立てる。 */
export function buildStepSummary({
  lineLabel = "",
  event = null,
  completed = false,
  steps = 0,
  error = "",
  pendingInput = null,
  latestOutput = "",
} = {}) {
  if (error) {
    return { badge: "エラー", text: error, tone: "error" };
  }
  if (pendingInput) {
    return { badge: "入力待ち", text: `${pendingInput.name} の値を入力してください`, tone: "input" };
  }
  if (completed && !event) {
    return { badge: "完了", text: `実行が終わりました（${steps}ステップ）`, tone: "complete" };
  }
  if (event?.condition) {
    const resolved = String(event.condition.resolved ?? "").replaceAll("<=", "≤");
    const verdict = event.condition.result ? "成り立つ" : "成り立たない";
    return {
      badge: event.condition.result ? "真" : "偽",
      text: resolved ? `${resolved} → ${verdict}` : verdict,
      tone: event.condition.result ? "true" : "false",
    };
  }
  if (latestOutput) {
    return {
      badge: "出力",
      text: String(latestOutput).replace(/\r?\n+/g, " ").trim(),
      tone: "output",
    };
  }
  if (event?.returnValue !== undefined) {
    return {
      badge: "返す",
      text: `返す値：${event.returnValue}`,
      tone: "step",
    };
  }
  if (event) {
    return {
      badge: lineLabel ? `${lineLabel}行` : "実行中",
      text: event.title || event.explanation || "",
      tone: completed ? "complete" : "step",
    };
  }
  return { badge: "準備完了", text: "「次へ」で1行目を実行", tone: "idle" };
}

/**
 * 画面幅・向きに応じて通常画面とコンパクト画面を自動で切り替え、
 * 要点ミニ帯・表示切替タブ・補助操作シートを制御する。
 */
export function createRunnerUI({
  runner,
  workspace,
  controlPanel,
  summaryBar,
  switcher,
  moreButton,
  moreDialog,
  moreBody,
  moreItems = [],
  onLayout = () => {},
}) {
  const compactMedia = window.matchMedia(COMPACT_MEDIA_QUERY);
  const panels = createResultPanels(workspace, { onLayout });
  const anchors = new Map();
  const tabs = switcher ? [...switcher.querySelectorAll("[data-mobile-panel-tab]")] : [];
  const summaryBadge = summaryBar?.querySelector(".step-summary-badge") ?? null;
  const summaryText = summaryBar?.querySelector(".step-summary-text") ?? null;
  const summarySteps = summaryBar?.querySelector(".step-summary-steps") ?? null;
  const outputBadge = switcher?.querySelector("#output-tab-badge") ?? null;
  const outputTab = tabs.find((tab) => tab.dataset.mobilePanelTab === "output") ?? null;

  let active = false;
  let mobilePanel = "variables";
  let panelBeforeSummary = "variables";
  let unseenOutput = false;
  let lastLine = null;
  let revealFrame = null;

  function updateControlPanelHeight() {
    if (!runner || !controlPanel) return;
    runner.style.setProperty("--control-panel-height", `${Math.ceil(controlPanel.offsetHeight)}px`);
  }

  if (controlPanel && typeof ResizeObserver === "function") {
    new ResizeObserver(updateControlPanelHeight).observe(controlPanel);
  }
  updateControlPanelHeight();

  function captureAnchors() {
    for (const item of moreItems) {
      if (!item || anchors.has(item) || !item.parentNode) continue;
      const anchor = document.createComment("more-item-anchor");
      item.before(anchor);
      anchors.set(item, anchor);
    }
  }

  function moveMoreItemsToDialog() {
    if (!moreBody) return;
    for (const item of moreItems) {
      if (item && anchors.has(item)) moreBody.append(item);
    }
  }

  function restoreMoreItems() {
    for (const [item, anchor] of anchors) {
      if (anchor.isConnected) anchor.after(item);
    }
  }

  function releaseAnchors() {
    restoreMoreItems();
    for (const anchor of anchors.values()) anchor.remove();
    anchors.clear();
  }

  function closeMore() {
    if (moreDialog?.open) moreDialog.close();
  }

  function syncTabs() {
    for (const tab of tabs) {
      const selected = tab.dataset.mobilePanelTab === mobilePanel;
      tab.setAttribute("aria-pressed", String(selected));
    }
    if (outputTab) outputTab.classList.toggle("has-update", unseenOutput && mobilePanel !== "output");
  }

  function applyMode() {
    const compact = compactMedia.matches;
    runner.classList.toggle("is-compact-layout", compact);
    document.documentElement.classList.toggle("trace-compact", active && compact);
    workspace.dataset.mobilePanel = mobilePanel ?? "none";
    if (active && compact) {
      moveMoreItemsToDialog();
    } else {
      closeMore();
      restoreMoreItems();
    }
    syncTabs();
    updateControlPanelHeight();
  }

  function revealLine() {
    if (!active || !compactMedia.matches) return;
    if (revealFrame !== null) cancelAnimationFrame(revealFrame);
    revealFrame = requestAnimationFrame(() => {
      revealFrame = null;
      const list = workspace.querySelector(".program-lines");
      const line = workspace.querySelector(".program-line.is-current");
      if (!list || !line || list.clientHeight <= 0 || list.scrollHeight <= list.clientHeight) return;
      const listRect = list.getBoundingClientRect();
      const lineRect = line.getBoundingClientRect();
      const margin = Math.min(28, Math.floor(list.clientHeight / 4));
      if (lineRect.top < listRect.top + margin) {
        list.scrollTop = Math.max(0, list.scrollTop + (lineRect.top - listRect.top) - margin);
      } else if (lineRect.bottom > listRect.bottom - margin) {
        list.scrollTop += (lineRect.bottom - listRect.bottom) + margin;
      }
    });
  }

  switcher?.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-mobile-panel-tab]");
    if (!tab) return;
    const next = tab.dataset.mobilePanelTab;
    mobilePanel = mobilePanel === next ? null : next;
    panelBeforeSummary = mobilePanel && mobilePanel !== "explanation" ? mobilePanel : "variables";
    if (mobilePanel === "output") unseenOutput = false;
    applyMode();
    onLayout();
    revealLine();
  });

  summaryBar?.addEventListener("click", () => {
    if (compactMedia.matches) {
      if (mobilePanel === "explanation") {
        mobilePanel = panelBeforeSummary;
      } else {
        panelBeforeSummary = mobilePanel;
        mobilePanel = "explanation";
      }
      applyMode();
      onLayout();
      revealLine();
      return;
    }
    panels.openPanel(".explanation-panel");
  });

  moreButton?.addEventListener("click", () => {
    if (!moreDialog || moreDialog.open) return;
    moreDialog.showModal();
  });

  moreDialog?.querySelector(".close-button")?.addEventListener("click", closeMore);
  moreDialog?.addEventListener("click", (event) => {
    if (event.target !== moreDialog) return;
    const bounds = moreDialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
      closeMore();
    }
  });
  moreBody?.addEventListener("click", (event) => {
    if (event.target.closest("button:not([disabled]), a[href]")) closeMore();
  }, { capture: true });

  compactMedia.addEventListener("change", () => {
    applyMode();
    onLayout();
    revealLine();
  });

  applyMode();

  return {
    get isCompact() {
      return compactMedia.matches;
    },
    enterRunner() {
      captureAnchors();
      active = true;
      lastLine = null;
      applyMode();
    },
    leaveRunner() {
      active = false;
      closeMore();
      releaseAnchors();
      document.documentElement.classList.remove("trace-compact");
    },
    resetMobilePanel() {
      mobilePanel = "variables";
      panelBeforeSummary = "variables";
      unseenOutput = false;
      lastLine = null;
      applyMode();
    },
    closeMore,
    revealLine,
    sync({
      summary = buildStepSummary(),
      outputCount = 0,
      hasNewOutput = false,
      steps = 0,
      currentLine = null,
    } = {}) {
      panels.refresh();
      if (summaryBar && summaryBadge && summaryText) {
        summaryBar.dataset.tone = summary.tone;
        summaryBadge.textContent = summary.badge;
        summaryText.textContent = summary.text;
        if (summarySteps) summarySteps.textContent = `${steps}歩`;
        const hint = compactMedia.matches ? "タップして解説を切り替え" : "タップして解説を開く";
        summaryBar.setAttribute("aria-label", `${summary.badge}：${summary.text}。${hint}`);
      }
      if (outputBadge) {
        outputBadge.hidden = outputCount <= 0;
        outputBadge.textContent = String(outputCount);
      }
      if (hasNewOutput && mobilePanel !== "output") unseenOutput = true;
      if (outputCount === 0) unseenOutput = false;
      syncTabs();
      if (active && compactMedia.matches && currentLine !== lastLine) {
        lastLine = currentLine;
        revealLine();
      }
    },
  };
}
