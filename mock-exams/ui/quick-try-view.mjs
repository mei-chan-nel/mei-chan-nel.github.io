import {
  buildQuickTryDocumentHtml,
  formatChoiceToken,
} from "../engine/quick-try.mjs";
import { calculateStats } from "../engine/scoring.mjs";
import { loadResultStats } from "../engine/stats.mjs?v=2026121312";

const VERDICT_LABEL = {
  correct: "正解",
  partial: "部分正答",
  incorrect: "不正解",
  unanswered: "未解答",
};

const VERDICT_MARK = {
  correct: "〇",
  partial: "△",
  incorrect: "×",
  unanswered: "—",
};

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatQuestionHeading(item) {
  const qs = Array.isArray(item.questions) && item.questions.length
    ? item.questions.map((n) => `問${n}`).join("・")
    : "";
  const blanks = Array.isArray(item.fieldLabels) && item.fieldLabels.length
    ? item.fieldLabels.join("・")
    : "";
  return [item.examLabel, item.sectionTitle, qs, blanks]
    .filter(Boolean)
    .join("　");
}

function formatRatePercent(rate) {
  if (rate === null || rate === undefined || Number.isNaN(rate)) return "—";
  return `${(rate * 100).toFixed(1)}%`;
}

export function renderQuickTryWorkspace({
  container,
  item,
  exam,
  examData,
  answers = {},
  result = null,
  sessionStats = {
    answeredInSession: 0,
    correctInSession: 0,
    isReviewMode: false,
    isSingleRetry: false,
    remainingCount: 0,
    totalMatching: 0,
  },
  mockExamsRootUrl = "",
  prepareProblemDoc,
  fitFrame,
  enableLinks,
  onOpenField,
  onMarkReadonly,
  onSubmit,
  onSkip,
  onNext,
  onFinish,
}) {
  const fieldMap = new Map((exam.fields || []).map((f) => [f.id, f]));
  const sectionAsset = examData.sectionAssets[item.sectionId];
  const problemSrcdoc = buildQuickTryDocumentHtml({
    sectionAsset,
    sharedFragments: examData.sharedFragments || {},
    bodyHtml: item.problemHtml,
    mode: "problem",
    mockExamsRootUrl,
  });

  const filledCount = (item.fieldIds || []).filter(
    (fid) => String(answers?.[fid] ?? "").trim() !== "",
  ).length;
  const totalFields = (item.fieldIds || []).length;
  const isGraded = Boolean(result);

  const chipsMarkup = (item.fieldIds || [])
    .map((fid, idx) => {
      const label = item.fieldLabels?.[idx] || fieldMap.get(fid)?.label || fid;
      const val = String(answers?.[fid] ?? "").trim();
      const formatted = val
        ? formatChoiceToken(val, fieldMap.get(fid))
        : "未入力";
      return `<button type="button" class="quick-field-chip${val ? " is-filled" : ""}" data-quick-field="${escapeHtml(fid)}" ${isGraded ? "disabled" : ""}>
        <span class="quick-chip-label">${escapeHtml(label)}</span>
        <span class="quick-chip-val">${escapeHtml(formatted)}</span>
      </button>`;
    })
    .join("");

  const maxPoints = (item.scoringIds || []).reduce((sum, sid) => {
    const unit = (exam.scoring || []).find((u) => u.id === sid);
    return sum + Number(unit?.maxPoints || 0);
  }, 0);

  container.innerHTML = `
    <div class="quick-try-shell${isGraded ? " is-graded" : ""}">
      <div id="quick-try-top-exit" class="quick-try-top-exit" ${isGraded ? "hidden" : ""}>
        <button type="button" id="quick-try-finish-top" class="secondary-action">演習を終了する</button>
      </div>
      <section class="quick-try-problem-card" aria-label="問題表示">
        <div class="quick-try-problem-head">
          <div class="quick-try-head-main">
            ${sessionStats.isReviewMode ? '<span class="quick-try-badge quick-try-badge-review">復習モード</span>' : ""}
            <span class="quick-try-topic">${escapeHtml(formatQuestionHeading(item))}</span>
          </div>
          <span class="quick-try-points">配点 ${maxPoints}点</span>
        </div>
        <iframe
          id="quick-try-problem"
          class="quick-try-frame"
          title="クイックトライ問題"
        ></iframe>
      </section>

      <section id="quick-try-result" class="quick-try-result" ${isGraded ? "" : "hidden"} aria-live="polite"></section>

      <div id="quick-try-dock" class="quick-try-dock" ${isGraded ? "hidden" : ""}>
        <div class="quick-try-dock-inner">
          <div class="quick-try-chips" role="group" aria-label="解答欄の状態">
            ${chipsMarkup}
          </div>
          <div class="quick-try-dock-controls">
            <span id="quick-try-filled-status" class="quick-try-filled-count">入力 ${filledCount}/${totalFields}</span>
            ${sessionStats.isSingleRetry ? "" : '<button type="button" id="quick-try-skip" class="secondary-action">スキップ</button>'}
            <button type="button" id="quick-try-submit" class="primary-action">解答する</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const problemFrame = container.querySelector("#quick-try-problem");
  const resultSection = container.querySelector("#quick-try-result");
  const dock = container.querySelector("#quick-try-dock");

  let problemObserver = null;
  let explanationObserver = null;

  const setupFrameAutoHeight = (frame, doc, isProblem) => {
    const refit = () => fitFrame?.(frame);
    refit();
    if (typeof ResizeObserver === "function") {
      const obs = new ResizeObserver(refit);
      obs.observe(doc.documentElement);
      if (doc.body) obs.observe(doc.body);
      if (isProblem) {
        problemObserver?.disconnect();
        problemObserver = obs;
      } else {
        explanationObserver?.disconnect();
        explanationObserver = obs;
      }
    }
    doc.querySelectorAll("img").forEach((img) => {
      if (!img.complete) img.addEventListener("load", refit, { once: true });
    });
  };

  problemFrame.addEventListener("load", () => {
    const doc = problemFrame.contentDocument;
    if (!doc) return;
    prepareProblemDoc?.(doc, problemFrame);
    enableLinks?.(doc);
    setupFrameAutoHeight(problemFrame, doc, true);
  });
  problemFrame.srcdoc = problemSrcdoc;

  container.querySelectorAll("[data-quick-field]").forEach((btn) => {
    btn.addEventListener("click", () => {
      onOpenField?.(btn.dataset.quickField, btn);
    });
  });

  container.querySelector("#quick-try-finish-top")?.addEventListener("click", () => {
    onFinish?.({ confirmIfSolving: true });
  });

  container.querySelector("#quick-try-skip")?.addEventListener("click", () => {
    onSkip?.();
  });

  container.querySelector("#quick-try-submit")?.addEventListener("click", () => {
    onSubmit?.();
  });

  function updateAnswerUI(nextAnswers, activeFieldId = null) {
    const nextFilled = (item.fieldIds || []).filter(
      (fid) => String(nextAnswers?.[fid] ?? "").trim() !== "",
    ).length;
    const countEl = container.querySelector("#quick-try-filled-status");
    if (countEl) countEl.textContent = `入力 ${nextFilled}/${totalFields}`;
    container.querySelectorAll("[data-quick-field]").forEach((chip) => {
      const fid = chip.dataset.quickField;
      const val = String(nextAnswers?.[fid] ?? "").trim();
      const formatted = val
        ? formatChoiceToken(val, fieldMap.get(fid))
        : "未入力";
      const valEl = chip.querySelector(".quick-chip-val");
      if (valEl) valEl.textContent = formatted;
      chip.classList.toggle("is-filled", Boolean(val));
      chip.classList.toggle("is-active", fid === activeFieldId);
    });
  }

  function renderResultInline(gradedResult, deliveryPromise, nextSessionStats = null) {
    dock.hidden = true;
    const topExit = container.querySelector("#quick-try-top-exit");
    if (topExit) topExit.hidden = true;
    container.querySelector(".quick-try-shell")?.classList.add("is-graded");
    container.querySelectorAll("[data-quick-field]").forEach((chip) => {
      chip.disabled = true;
      chip.classList.remove("is-active");
    });
    onMarkReadonly?.(problemFrame.contentDocument, gradedResult);
    resultSection.hidden = false;

    const isReviewMode = Boolean(nextSessionStats?.isReviewMode ?? sessionStats.isReviewMode);
    const isSingleRetry = Boolean(nextSessionStats?.isSingleRetry ?? sessionStats.isSingleRetry);
    const isExhausted = Boolean(nextSessionStats?.exhausted);
    const reviewStatusNote = isReviewMode
      ? gradedResult.correct
        ? "復習モードのため集計には含まれません（正答したため「間違えたまま」から外れました）"
        : "復習モードのため集計には含まれません（「間違えたまま」に残ります）"
      : "";
    const exhaustedNote = isExhausted
      ? isReviewMode
        ? "間違えたままの問題をすべて正答しました。"
        : "対象の問題をすべて解答しました。"
      : "";
    const nextButtonHtml = isSingleRetry
      ? ""
      : isExhausted
        ? `<span class="quick-try-complete-note">${escapeHtml(exhaustedNote)}</span>`
        : '<button type="button" id="quick-try-next" class="primary-action">次の問題へ進む</button>';

    const rowsHtml = gradedResult.units
      .map(
        (u) => `
      <tr>
        <td>${escapeHtml(u.fieldLabels.join(""))}</td>
        <td><span class="verdict-pill verdict-${u.verdict}">${VERDICT_MARK[u.verdict]} ${VERDICT_LABEL[u.verdict]}</span></td>
        <td>${escapeHtml(u.userDisplay)}</td>
        <td><strong>${escapeHtml(u.expectedDisplay)}</strong></td>
        <td>${u.points} / ${u.maxPoints}点</td>
        <td data-avg-unit="${escapeHtml(u.id)}">読込中…</td>
      </tr>
    `,
      )
      .join("");

    const explanationSrcdoc = buildQuickTryDocumentHtml({
      sectionAsset,
      sharedFragments: examData.sharedFragments || {},
      bodyHtml: item.explanationHtml,
      mode: "explanation",
      mockExamsRootUrl,
    });

    resultSection.innerHTML = `
      ${reviewStatusNote ? `<p class="quick-try-review-note">${escapeHtml(reviewStatusNote)}</p>` : ""}

      <div class="quick-try-table-wrap">
        <table class="quick-try-unit-table">
          <thead>
            <tr>
              <th>解答欄</th>
              <th>正誤</th>
              <th>あなたの解答</th>
              <th>正解</th>
              <th>得点</th>
              <th>全体平均得点率</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>

      <section class="quick-try-explanation-card" aria-label="解説">
        <h2 class="quick-try-explanation-heading">解説</h2>
        <iframe
          id="quick-try-explanation"
          class="quick-try-frame"
          title="クイックトライ解説"
        ></iframe>
      </section>

      <div class="quick-try-result-footer">
        ${nextButtonHtml}
        <button type="button" id="quick-try-finish" class="secondary-action">演習を終了する</button>
      </div>
    `;

    const explanationFrame = resultSection.querySelector("#quick-try-explanation");
    explanationFrame.addEventListener("load", () => {
      const doc = explanationFrame.contentDocument;
      if (!doc) return;
      enableLinks?.(doc);
      setupFrameAutoHeight(explanationFrame, doc, false);
    });
    explanationFrame.srcdoc = explanationSrcdoc;

    resultSection
      .querySelector("#quick-try-next")
      ?.addEventListener("click", () => onNext?.());
    resultSection
      .querySelector("#quick-try-finish")
      ?.addEventListener("click", () => onFinish?.());

    const applyStatsRows = (rows) => {
      if (!rows) {
        resultSection
          .querySelectorAll("[data-avg-unit]")
          .forEach((td) => (td.textContent = "—"));
        return;
      }
      try {
        const stats = calculateStats(exam, rows);
        const byUnit = new Map((stats.units || []).map((u) => [u.id, u]));
        resultSection.querySelectorAll("[data-avg-unit]").forEach((td) => {
          const stat = byUnit.get(td.dataset.avgUnit);
          td.textContent = formatRatePercent(stat?.averageRate ?? null);
        });
      } catch {
        resultSection
          .querySelectorAll("[data-avg-unit]")
          .forEach((td) => (td.textContent = "—"));
      }
    };

    try {
      const storage = typeof localStorage === "undefined" ? null : localStorage;
      loadResultStats(
        exam,
        deliveryPromise,
        storage,
        fetch,
        Date.now,
        (staleRows) => applyStatsRows(staleRows),
      )
        .then((rows) => applyStatsRows(rows))
        .catch(() => applyStatsRows(null));
    } catch {
      applyStatsRows(null);
    }

    resultSection.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function destroy() {
    problemObserver?.disconnect();
    explanationObserver?.disconnect();
  }

  return {
    getProblemDocument: () => problemFrame.contentDocument,
    updateAnswerUI,
    renderResultInline,
    destroy,
  };
}
