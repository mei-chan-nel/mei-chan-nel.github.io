import {
  SECTION_ORDER,
  SECTION_TITLES,
  isQuickTryWrong,
  quickTryHistoryRows,
} from "../engine/quick-try.mjs?v=2026122002";
import {
  applyHistoryGrid,
  emptyGridState,
  historyDay,
} from "../engine/history-grid.mjs";
import {
  openColumnMenu,
  closeMovedMenu,
} from "./history-grid.mjs";

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDateTime(ts) {
  if (!ts) return "—";
  try {
    return new Intl.DateTimeFormat("ja-JP", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ts));
  } catch {
    return "—";
  }
}

function rateText(correct, attempts) {
  if (!attempts) return "—";
  return `${Math.round((correct / attempts) * 100)}%`;
}

function fractionText(correct, attempts) {
  return `${correct} / ${attempts}問`;
}

export const quickTryHistoryColumns = [
  {
    key: "date",
    label: "解答日時",
    kind: "date",
    filterValue: (r) => historyDay(r.date),
    labelValue: (r) => historyDay(r.date).replaceAll("-", "/"),
  },
  {
    key: "exam",
    label: "試験",
    kind: "text",
  },
  {
    key: "question",
    label: "大問・設問",
    kind: "text",
  },
  {
    key: "result",
    label: "正誤",
    kind: "text",
  },
  {
    key: "points",
    label: "得点",
    kind: "number",
    labelValue: (r) =>
      r.maxPoints !== null && r.maxPoints !== undefined
        ? `${r.points} / ${r.maxPoints}点`
        : `${r.points}点`,
  },
];

export function renderQuickTryHistoryPanel({
  container,
  indexData,
  historyState,
  gridState = emptyGridState(),
  onGridChange,
  onResetGrid,
  onStartItem,
  onClearHistory,
}) {
  const items = indexData?.items || [];
  const entries = historyState?.items || {};

  let totalAttempts = 0;
  let totalCorrect = 0;
  let solvedCount = 0;
  let wrongCount = 0;
  const bySection = Object.fromEntries(
    SECTION_ORDER.map((sid) => [
      sid,
      { total: 0, solved: 0, attempts: 0, correct: 0, wrong: 0 },
    ]),
  );

  for (const item of items) {
    const sec = bySection[item.sectionId];
    if (sec) sec.total++;
    const h = entries[item.id];
    if (h && h.attempts > 0) {
      solvedCount++;
      totalAttempts += h.attempts;
      totalCorrect += h.correct;
      const isWrong = isQuickTryWrong(h);
      if (isWrong) wrongCount++;
      if (sec) {
        sec.solved++;
        sec.attempts += h.attempts;
        sec.correct += h.correct;
        if (isWrong) sec.wrong++;
      }
    }
  }

  const rows = quickTryHistoryRows(indexData, historyState);
  const shown = applyHistoryGrid(rows, gridState, quickTryHistoryColumns);
  const active = Object.keys(gridState.filters || {}).filter(
    (k) => gridState.filters[k],
  );

  const sectionRows = SECTION_ORDER.map((sid) => {
    const s = bySection[sid];
    return `<tr>
      <td>${SECTION_TITLES[sid]}</td>
      <td>${s.solved} / ${s.total}問</td>
      <td>${s.attempts > 0 ? fractionText(s.correct, s.attempts) : "—"}</td>
      <td>${rateText(s.correct, s.attempts)}</td>
      <td>${s.wrong}問</td>
    </tr>`;
  }).join("");

  const headerCells = quickTryHistoryColumns
    .map(
      (c) => `<th scope="col"><button type="button" data-history-column="${c.key}" aria-label="${c.label}の並び替え・絞り込み"><span>${c.label}</span><span class="column-indicator" aria-hidden="true">${gridState.sort?.key === c.key ? (gridState.sort.direction === "asc" ? "↑" : "↓") : ""}${active.includes(c.key) ? " ●" : " ▾"}</span></button></th>`,
    )
    .join("");

  const bodyRows = shown
    .map((r) => {
      const pointsText =
        r.maxPoints !== null && r.maxPoints !== undefined
          ? `${r.points} / ${r.maxPoints}点`
          : `${r.points}点`;
      return `<tr data-row-key="${escapeHtml(r.key)}">
        <td>${escapeHtml(formatDateTime(r.date))}</td>
        <td>${escapeHtml(r.exam)}</td>
        <td>${escapeHtml(r.question)}</td>
        <td>${escapeHtml(r.result)}</td>
        <td>${escapeHtml(pointsText)}</td>
        <td><button type="button" class="secondary-action qt-retry-btn" data-qt-solve="${escapeHtml(r.itemId)}">解き直す</button></td>
      </tr>`;
    })
    .join("");

  container.innerHTML = `
    <div class="quick-try-history">
      <div class="qt-hist-summary-grid">
        <div class="qt-hist-card">
          <span class="qt-hist-label">累計成績</span>
          <strong class="qt-hist-value">${fractionText(totalCorrect, totalAttempts)}</strong>
          <span class="qt-hist-sub">正答率 ${rateText(totalCorrect, totalAttempts)}</span>
        </div>
        <div class="qt-hist-card">
          <span class="qt-hist-label">解答済み問題</span>
          <strong class="qt-hist-value">${solvedCount} / ${items.length}問</strong>
        </div>
        <div class="qt-hist-card">
          <span class="qt-hist-label">間違えたまま</span>
          <strong class="qt-hist-value">${wrongCount}問</strong>
        </div>
      </div>

      <section class="qt-hist-section-block" aria-label="大問別内訳">
        <div class="quick-try-table-wrap">
          <table class="qt-hist-table">
            <thead>
              <tr>
                <th>大問</th>
                <th>解答済み</th>
                <th>累計成績</th>
                <th>正答率</th>
                <th>間違えたまま</th>
              </tr>
            </thead>
            <tbody>${sectionRows}</tbody>
          </table>
        </div>
      </section>

      <div class="history-grid-tools">
        <p class="history-row-count" role="status">${shown.length}件 / ${rows.length}件</p>
        <div class="qt-hist-grid-actions">
          <button type="button" class="grid-reset">表示条件をリセット</button>
          <button type="button" id="qt-hist-clear" class="secondary-action" ${rows.length === 0 && solvedCount === 0 ? "disabled" : ""}>履歴を削除</button>
        </div>
      </div>
      <div class="history-filter-chips"></div>

      <div class="quick-try-table-wrap" id="qt-hist-table-wrap">
        <table class="history-table qt-hist-table">
          <thead>
            <tr>
              ${headerCells}
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>
      <p class="muted" ${shown.length ? "hidden" : ""}>該当する学習履歴はありません。</p>
    </div>
  `;

  container.querySelector(".grid-reset")?.addEventListener("click", () => {
    onResetGrid?.();
  });

  const chipsEl = container.querySelector(".history-filter-chips");
  for (const column of quickTryHistoryColumns) {
    const b = container.querySelector(`[data-history-column="${column.key}"]`);
    if (!b) continue;
    b.classList.toggle("filtered", active.includes(column.key));
    b.closest("th")?.setAttribute(
      "aria-sort",
      gridState.sort?.key === column.key
        ? gridState.sort.direction === "asc"
          ? "ascending"
          : "descending"
        : "none",
    );
    b.addEventListener("click", () =>
      openColumnMenu(column, b, rows, gridState, () => onGridChange?.()),
    );
    if (active.includes(column.key) && chipsEl) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "filter-chip";
      chip.textContent = `${column.label} ×`;
      chip.addEventListener("click", () => {
        delete gridState.filters[column.key];
        onGridChange?.();
      });
      chipsEl.append(chip);
    }
  }

  container
    .querySelector("#qt-hist-table-wrap")
    ?.addEventListener("scroll", closeMovedMenu, { passive: true });

  container.querySelectorAll("[data-qt-solve]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetItem = items.find((it) => it.id === btn.dataset.qtSolve);
      if (targetItem) onStartItem?.(targetItem);
    });
  });

  container.querySelector("#qt-hist-clear")?.addEventListener("click", () => {
    onClearHistory?.();
  });
}
