import { SECTION_ORDER, SECTION_TITLES, isQuickTryWrong } from "../engine/quick-try.mjs";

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

function scoreRatioText(attempts, correct) {
  return `${attempts}問中${correct}問正解`;
}

export function renderQuickTryHistoryPanel({
  container,
  indexData,
  historyState,
  filters = { examType: "all", sectionId: "all", status: "all" },
  onFilterChange,
  onStartItem,
  onReviewWrong,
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

  const filteredItems = items.filter((item) => {
    if (filters.examType !== "all" && item.examKind !== filters.examType) {
      return false;
    }
    if (filters.sectionId !== "all" && item.sectionId !== filters.sectionId) {
      return false;
    }
    const h = entries[item.id];
    const isWrong = isQuickTryWrong(h);
    if (filters.status === "unsolved" && h?.attempts > 0) return false;
    if (filters.status === "missed" && !isWrong) return false;
    if (filters.status === "correct" && (!h || isWrong)) return false;
    return true;
  });

  const sectionRows = SECTION_ORDER.map((sid) => {
    const s = bySection[sid];
    return `<tr>
      <td>${SECTION_TITLES[sid]}</td>
      <td>${s.solved} / ${s.total}問</td>
      <td>${s.attempts > 0 ? scoreRatioText(s.attempts, s.correct) : "—"}</td>
      <td>${rateText(s.correct, s.attempts)}</td>
      <td>${s.wrong}問</td>
    </tr>`;
  }).join("");

  const itemRows = filteredItems
    .map((item) => {
      const h = entries[item.id];
      const isWrong = isQuickTryWrong(h);
      const statusHtml = !h
        ? '<span class="qt-hist-status is-none">未解答</span>'
        : isWrong
          ? '<span class="qt-hist-status is-wrong">間違えたまま</span>'
          : '<span class="qt-hist-status is-correct">正答済み</span>';
      const qs = (item.questions || []).map((q) => `問${q}`).join("・");
      const blanks = (item.fieldLabels || []).join("・");
      return `<tr>
        <td>${escapeHtml(item.examLabel)}</td>
        <td>${escapeHtml(item.sectionTitle)} ${escapeHtml(qs)}（${escapeHtml(blanks)}）</td>
        <td class="qt-hist-title">${escapeHtml(item.title)}</td>
        <td>${h ? `${scoreRatioText(h.attempts, h.correct)}（${rateText(h.correct, h.attempts)}）` : "未解答"}</td>
        <td>${statusHtml}</td>
        <td>${h ? escapeHtml(formatDateTime(h.lastAnsweredAt)) : "—"}</td>
        <td><button type="button" class="secondary-action qt-retry-btn" data-qt-solve="${escapeHtml(item.id)}">${h ? "解き直す" : "解く"}</button></td>
      </tr>`;
    })
    .join("");

  container.innerHTML = `
    <div class="quick-try-history">
      <div class="qt-hist-summary-grid">
        <div class="qt-hist-card">
          <span class="qt-hist-label">累計成績</span>
          <strong class="qt-hist-value">${scoreRatioText(totalAttempts, totalCorrect)}</strong>
          <span class="qt-hist-sub">正答率 ${rateText(totalCorrect, totalAttempts)}</span>
        </div>
        <div class="qt-hist-card">
          <span class="qt-hist-label">解答済み問題</span>
          <strong class="qt-hist-value">${solvedCount} / ${items.length}問</strong>
        </div>
        <div class="qt-hist-card">
          <span class="qt-hist-label">間違えたまま</span>
          <strong class="qt-hist-value">${wrongCount}問</strong>
          ${wrongCount > 0 ? '<button type="button" id="qt-hist-review-wrong" class="primary-action qt-review-btn">間違えたままを復習する</button>' : ""}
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

      <div class="qt-hist-controls">
        <label>
          <span>試験種別</span>
          <select id="qt-hist-type">
            <option value="all"${filters.examType === "all" ? " selected" : ""}>すべて</option>
            <option value="original"${filters.examType === "original" ? " selected" : ""}>オリジナル模試</option>
            <option value="past"${filters.examType === "past" ? " selected" : ""}>共通テスト過去問</option>
          </select>
        </label>
        <label>
          <span>大問</span>
          <select id="qt-hist-section">
            <option value="all"${filters.sectionId === "all" ? " selected" : ""}>すべて</option>
            ${SECTION_ORDER.map((sid) => `<option value="${sid}"${filters.sectionId === sid ? " selected" : ""}>${SECTION_TITLES[sid]}</option>`).join("")}
          </select>
        </label>
        <label>
          <span>状況</span>
          <select id="qt-hist-status">
            <option value="all"${filters.status === "all" ? " selected" : ""}>すべて</option>
            <option value="unsolved"${filters.status === "unsolved" ? " selected" : ""}>未解答</option>
            <option value="missed"${filters.status === "missed" ? " selected" : ""}>間違えたまま</option>
            <option value="correct"${filters.status === "correct" ? " selected" : ""}>正答済み</option>
          </select>
        </label>
        <button type="button" id="qt-hist-clear" class="secondary-action" ${solvedCount === 0 ? "disabled" : ""}>履歴を削除</button>
      </div>

      <div class="quick-try-table-wrap">
        ${
          filteredItems.length
            ? `<table class="qt-hist-table">
                <thead>
                  <tr>
                    <th>試験</th>
                    <th>大問・設問</th>
                    <th>内容</th>
                    <th>累計成績</th>
                    <th>状態</th>
                    <th>最終日時</th>
                    <th>演習</th>
                  </tr>
                </thead>
                <tbody>${itemRows}</tbody>
              </table>`
            : `<p class="empty-history">条件に一致する問題がありません。</p>`
        }
      </div>
    </div>
  `;

  const readFilters = () => ({
    examType: container.querySelector("#qt-hist-type")?.value || "all",
    sectionId: container.querySelector("#qt-hist-section")?.value || "all",
    status: container.querySelector("#qt-hist-status")?.value || "all",
  });

  for (const id of ["#qt-hist-type", "#qt-hist-section", "#qt-hist-status"]) {
    container.querySelector(id)?.addEventListener("change", () => {
      onFilterChange?.(readFilters());
    });
  }

  container.querySelectorAll("[data-qt-solve]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetItem = items.find((it) => it.id === btn.dataset.qtSolve);
      if (targetItem) onStartItem?.(targetItem);
    });
  });

  container.querySelector("#qt-hist-review-wrong")?.addEventListener("click", () => {
    onReviewWrong?.();
  });

  container.querySelector("#qt-hist-clear")?.addEventListener("click", () => {
    onClearHistory?.();
  });
}
