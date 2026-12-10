import { createResultPanels } from "./result-panels.js?v=20261210-mobile2";

export const COMPACT_MEDIA_QUERY = "(max-width: 767px), (max-height: 520px)";
export const LANDSCAPE_COMPACT_MEDIA_QUERY = "(max-height: 520px) and (min-width: 520px)";
export const MIN_MOBILE_PROGRAM_HEIGHT = 108;
export const MIN_MOBILE_RESULT_HEIGHT = 110;
export const MOBILE_SPLITTER_HEIGHT = 18;

/** コンパクト表示の上下領域の境界ドラッグ／キー移動に対する下段パネルの高さを計算する。 */
export function resizedSplitHeight(
  workspaceHeight,
  resultHeight,
  delta,
  {
    minProgram = MIN_MOBILE_PROGRAM_HEIGHT,
    minResult = MIN_MOBILE_RESULT_HEIGHT,
    splitter = MOBILE_SPLITTER_HEIGHT,
  } = {},
) {
  const maxResult = Math.max(minResult, workspaceHeight - minProgram - splitter);
  return Math.round(Math.max(minResult, Math.min(maxResult, resultHeight - delta)));
}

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
  const landscapeCompactMedia = window.matchMedia(LANDSCAPE_COMPACT_MEDIA_QUERY);
  const panels = createResultPanels(workspace, { onLayout });
  const anchors = new Map();
  const resultColumn = workspace.querySelector(".result-column");
  const splitter = document.createElement("div");
  splitter.className = "workspace-splitter";
  splitter.tabIndex = 0;
  splitter.setAttribute("role", "separator");
  splitter.setAttribute("aria-orientation", "horizontal");
  splitter.setAttribute("aria-label", "プログラムと下の表示領域の大きさを変更");
  splitter.setAttribute("aria-valuemin", "20");
  splitter.setAttribute("aria-valuemax", "80");
  splitter.title = "上下にドラッグして高さを変更。矢印キーでも調整できます。";
  if (resultColumn) resultColumn.before(splitter);
  const tabs = switcher ? [...switcher.querySelectorAll("[data-mobile-panel-tab]")] : [];
  const summaryBadge = summaryBar?.querySelector(".step-summary-badge") ?? null;
  const summaryText = summaryBar?.querySelector(".step-summary-text") ?? null;
  const outputBadge = switcher?.querySelector("#output-tab-badge") ?? null;
  const outputTab = tabs.find((tab) => tab.dataset.mobilePanelTab === "output") ?? null;

  let active = false;
  let mobilePanel = "variables";
  let panelBeforeSummary = "variables";
  let unseenOutput = false;
  let lastLine = null;
  let revealFrame = null;
  let splitDrag = null;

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

  function isStackedCompact() {
    return compactMedia.matches && !landscapeCompactMedia.matches;
  }

  function applySplitHeight(nextHeight, workspaceHeight) {
    if (workspaceHeight <= 0) return;
    const clamped = resizedSplitHeight(workspaceHeight, nextHeight, 0);
    const pct = (clamped / workspaceHeight) * 100;
    workspace.style.setProperty("--mobile-result-height", `${pct.toFixed(2)}%`);
    splitter.setAttribute("aria-valuenow", String(Math.round(pct)));
  }

  function finishSplitDrag() {
    if (!splitDrag) return;
    const { pointerId } = splitDrag;
    splitDrag = null;
    if (splitter.hasPointerCapture?.(pointerId)) splitter.releasePointerCapture(pointerId);
    splitter.classList.remove("is-dragging");
    document.documentElement.classList.remove("is-resizing-panel");
    onLayout();
    revealLine();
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
    const stacked = isStackedCompact();
    runner.classList.toggle("is-compact-layout", compact);
    document.documentElement.classList.toggle("trace-compact", active && compact);
    workspace.dataset.mobilePanel = mobilePanel ?? "none";
    splitter.hidden = !active || !stacked || mobilePanel === null;
    if (!splitter.hidden && resultColumn && workspace.clientHeight > 0) {
      splitter.setAttribute("aria-valuenow", String(Math.round((resultColumn.offsetHeight / workspace.clientHeight) * 100)));
    }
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

  splitter.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || splitter.hidden || !resultColumn) return;
    event.preventDefault();
    splitter.focus({ preventScroll: true });
    splitDrag = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: resultColumn.offsetHeight,
      workspaceHeight: workspace.clientHeight,
    };
    splitter.setPointerCapture(event.pointerId);
    splitter.classList.add("is-dragging");
    document.documentElement.classList.add("is-resizing-panel");
  });
  splitter.addEventListener("pointermove", (event) => {
    if (!splitDrag || splitDrag.pointerId !== event.pointerId) return;
    const next = resizedSplitHeight(splitDrag.workspaceHeight, splitDrag.startHeight, event.clientY - splitDrag.startY);
    applySplitHeight(next, splitDrag.workspaceHeight);
  });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
    splitter.addEventListener(name, finishSplitDrag);
  }
  splitter.addEventListener("keydown", (event) => {
    if (splitter.hidden || !resultColumn || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const wsHeight = workspace.clientHeight;
    if (wsHeight <= 0) return;
    const step = event.shiftKey ? 80 : 24;
    const next = event.key === "Home"
      ? resizedSplitHeight(wsHeight, wsHeight, 0)
      : event.key === "End"
        ? resizedSplitHeight(wsHeight, 0, 0)
        : resizedSplitHeight(wsHeight, resultColumn.offsetHeight, event.key === "ArrowUp" ? -step : step);
    applySplitHeight(next, wsHeight);
    onLayout();
    revealLine();
  });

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

  function handleViewportChange() {
    finishSplitDrag();
    applyMode();
    onLayout();
    revealLine();
  }
  compactMedia.addEventListener("change", handleViewportChange);
  landscapeCompactMedia.addEventListener("change", handleViewportChange);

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
      finishSplitDrag();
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
      currentLine = null,
    } = {}) {
      panels.refresh();
      if (summaryBar && summaryBadge && summaryText) {
        summaryBar.dataset.tone = summary.tone;
        summaryBadge.textContent = summary.badge;
        summaryText.textContent = summary.text;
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
