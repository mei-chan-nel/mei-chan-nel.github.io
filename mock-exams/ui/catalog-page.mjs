// The same catalog renderer is used by the fast entry page and the full app.
import {
  catalogSections,
  examLabel, filterExams,
  catalogProgress,
  sortCatalog,
} from "../engine/catalog.mjs";
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
import {
  SECTION_ORDER,
  SECTION_TITLES,
  defaultQuickTrySettings,
  normalizeQuickTrySettings,
  summarizeQuickTryPool,
} from "../engine/quick-try.mjs";

export const defaultCatalogView = () => ({
  mode: "quick",
  timeMode: "untimed",
  sectionId: "q1",
  order: "recommended",
  examType: "all",
});
const pressed = (a, b) => String(a === b);
export function catalogMarkup(
  catalog,
  history = [],
  catalogView = defaultCatalogView(),
  pageURL = "https://mei-chan-nel.com/mock-exams/",
  quickTry = {},
) {
  const quickSettings = normalizeQuickTrySettings(
    quickTry?.settings || defaultQuickTrySettings(),
  );
  const quickPool = summarizeQuickTryPool(
    quickTry?.summary || null,
    quickSettings,
    quickTry?.history || {},
  );
  const examTypeValue =
    catalogView.mode === "quick"
      ? quickSettings.examType
      : catalogView.examType || "all";
  const modes = [
    ["quick", "クイックトライ"],
    ["full", "回ごとに受験する"],
    ["section", "大問ごとに演習する"],
  ]
    .map(
      ([value, title]) =>
        `<button class="mode-choice" data-mode="${value}" aria-pressed="${pressed(catalogView.mode, value)}"><strong>${title}</strong></button>`,
    )
    .join("");
  const times = [
    ["untimed", "時間制限なしで解く"],
    ["timed", "60分で受験する"],
  ]
    .map(
      ([value, title]) =>
        `<button data-time="${value}" aria-pressed="${pressed(catalogView.timeMode, value)}">${title}</button>`,
    )
    .join("");
  const sections = catalogSections
    .map(
      ([value, title]) =>
        `<button data-section="${value}" aria-pressed="${pressed(catalogView.sectionId, value)}">${title}</button>`,
    )
    .join("");
  const quickSectionsMarkup = SECTION_ORDER.map(
    (sid) =>
      `<label class="quick-section-pill"><input type="checkbox" data-quick-section="${sid}" ${quickSettings.sectionIds.includes(sid) ? "checked" : ""}><span>${SECTION_TITLES[sid]}</span></label>`,
  ).join("");
  const wrongDisabled = quickPool.wrongCount === 0;
  const unansweredDisabled = quickPool.unansweredCount === 0;
  const effectiveStatus =
    (quickSettings.answerStatus === "wrong" && wrongDisabled) ||
    (quickSettings.answerStatus === "unanswered" && unansweredDisabled)
      ? "all"
      : quickSettings.answerStatus;
  const effectiveMatching =
    effectiveStatus === "wrong"
      ? quickPool.wrongCount
      : effectiveStatus === "unanswered"
        ? quickPool.unansweredCount
        : quickPool.allCount;
  const quickStatusMarkup = [
    ["all", "すべて", false],
    ["wrong", `誤答復習（${quickPool.wrongCount}）`, wrongDisabled],
    ["unanswered", `未回答のみ（${quickPool.unansweredCount}）`, unansweredDisabled],
  ]
    .map(
      ([value, label, isDisabled]) =>
        `<button type="button" data-quick-status="${value}" aria-pressed="${pressed(effectiveStatus, value)}"${isDisabled ? " disabled" : ""}>${label}</button>`,
    )
    .join("");
  const quickOrdersMarkup = [
    ["unit-random", "小問ごとにランダム"],
    ["section-random", "大問ごとにランダム"],
    ["sequential", "順番に出題"],
  ]
    .map(
      ([value, label]) =>
        `<button type="button" data-quick-order="${value}" aria-pressed="${pressed(quickSettings.order, value)}">${label}</button>`,
    )
    .join("");
  const sectionTitle = catalogSections.find(
    ([id]) => id === catalogView.sectionId,
  )[1];
  const cards = sortCatalog(
    filterExams(catalog, catalogView.examType),
    history,
    catalogView.mode,
    catalogView.sectionId,
    catalogView.order,
  )
    .map((entry) => {
      const progress = catalogProgress(
        entry,
        history,
        catalogView.mode,
        catalogView.sectionId,
      );
      const statusClass =
        progress.status === "中断中"
          ? "in-progress"
          : progress.status === "採点済み"
            ? "completed"
            : "";
      const startLabel = progress.status === "未受験"
        ? '<span class="exam-start-list-label">選択</span><span class="exam-start-confirm-label">始める</span>'
        : progress.resume ? "最初から解く" : "選択";
      const fresh = `<button class="primary" data-start="${esc(entry.id)}">${startLabel}</button>`;
      const resume = progress.resume
        ? `<button class="primary" data-resume="${esc(progress.resume.id)}">再開</button>`
        : "";
      const result = progress.latestResult
        ? `<button data-result="${esc(progress.latestResult.id)}">結果</button>`
        : "";
      const links = [
        ["problem", "問題冊子PDF"],
        ["solution", "解答解説PDF"],
      ]
        .map(
          ([kind, title]) =>
            `<a href="${esc(pageURL ? new URL(kind + ".pdf", new URL(".", new URL(entry.manifest, pageURL))).href : entry.manifest.replace("exam.json", kind + ".pdf"))}" download="情報Ⅰ_実戦演習_${esc(examLabel(entry))}_${title}.pdf">${title}</a>`,
        )
        .join("");
      const cardId = "catalog-exam-" + esc(entry.id);
      return `<article class="exam-card catalog-exam" data-exam-id="${esc(entry.id)}">
        <div class="exam-card-title">
          <h3 id="${cardId}-title">${esc(examLabel(entry))}${catalogView.mode === "section" ? "の" + esc(sectionTitle) : ""}</h3>
          <span id="${cardId}-status" class="exam-status ${statusClass}">${progress.status}</span>
        </div>
        <button type="button" class="exam-card-trigger" aria-haspopup="dialog" aria-controls="catalog-exam-dialog" aria-labelledby="${cardId}-title ${cardId}-status"></button>
        <div class="actions exam-card-actions">${resume}${fresh}${result}<div class="pdf-links">${links}</div></div>
      </article>`;
    })
    .join("");
  return `
    <div class="catalog-page">
      <nav class="breadcrumb" aria-label="パンくずリスト"><a href="../">学習トップ</a><span aria-hidden="true">/</span><span aria-current="page">実戦演習</span></nav>
      <h1 class="visually-hidden">情報Ⅰ 実戦演習</h1>
      <nav id="exam-modes" class="mode-choices" aria-label="受験方式を選ぶ">${modes}</nav>
      <section class="section-picker" aria-labelledby="exam-type-title">
        <h2 id="exam-type-title">試験選択</h2>
        <div id="catalog-type" class="time-options" role="group" aria-label="試験選択">${[["all","すべて"],["original","オリジナル模試のみ","模試のみ"],["past","共通テスト過去問のみ","過去問のみ"]].map(([value,label,short])=>`<button data-exam-type="${value}" aria-pressed="${pressed(examTypeValue,value)}">${short ? `<span class="filter-label-full">${label}</span><span class="filter-label-short">${short}</span>` : label}</button>`).join("")}</div>
      </section>
      <div id="quick-try-setup" ${catalogView.mode === "quick" ? "" : "hidden"}>
        <section id="quick-section-picker" class="section-picker" aria-labelledby="quick-section-picker-title">
          <h2 id="quick-section-picker-title">出題大問を選ぶ</h2>
          <div id="quick-sections" class="quick-section-grid" role="group" aria-label="出題大問">${quickSectionsMarkup}</div>
        </section>
        <section id="quick-status-picker" class="section-picker" aria-labelledby="quick-status-picker-title">
          <h2 id="quick-status-picker-title">回答状況</h2>
          <div id="quick-status" class="time-options quick-status-options" role="group" aria-label="回答状況">${quickStatusMarkup}</div>
        </section>
        <section id="quick-order-picker" class="section-picker" aria-labelledby="quick-order-picker-title">
          <h2 id="quick-order-picker-title">出題順を選ぶ</h2>
          <div id="quick-orders" class="time-options quick-order-options" role="group" aria-label="出題順">${quickOrdersMarkup}</div>
        </section>
        <section id="quick-start-panel" class="quick-start-panel" aria-label="クイックトライ開始">
          <div class="quick-start-actions">
            <button type="button" id="start-quick-try" class="primary-action" ${effectiveMatching === 0 ? "disabled" : ""}>演習を始める</button>
            <button type="button" id="open-quick-history" class="secondary-action">学習履歴</button>
          </div>
        </section>
      </div>
      <section id="time-picker" class="section-picker" aria-labelledby="time-picker-title" ${catalogView.mode === "full" ? "" : "hidden"}>
        <h2 id="time-picker-title">受験時間を選ぶ</h2>
        <div class="time-options" id="catalog-time" role="group" aria-label="受験時間">${times}</div>
      </section>
      <section id="section-picker" class="section-picker" aria-labelledby="section-picker-title" ${catalogView.mode === "section" ? "" : "hidden"}>
        <h2 id="section-picker-title">大問を選ぶ</h2>
        <div class="section-grid" id="catalog-sections" role="group" aria-label="演習する大問">${sections}</div>
      </section>
      <section class="exam-picker" aria-labelledby="exam-picker-title" ${catalogView.mode === "quick" ? "hidden" : ""}>
        <div class="catalog-list-heading">
          <div><h2 id="exam-picker-title">試験を選ぶ</h2></div>
          <div class="catalog-list-tools"><label class="catalog-sort">並び順<select id="catalog-sort"><option value="recommended" ${catalogView.order === "recommended" ? "selected" : ""}>おすすめ順</option><option value="newest" ${catalogView.order === "newest" ? "selected" : ""}>新しい順</option><option value="number" ${catalogView.order === "number" ? "selected" : ""}>番号順</option></select></label><button id="open-history">学習履歴</button></div>
        </div>
        <div id="exam-list">${cards}</div>
      </section>
      <dialog id="catalog-exam-dialog" aria-labelledby="catalog-exam-dialog-title" data-nosnippet>
        <header><h2 id="catalog-exam-dialog-title"></h2><button type="button" class="exam-dialog-close" autofocus>閉じる</button></header>
        <p id="catalog-exam-confirm" hidden>${catalogView.mode === "section" ? "演習" : "受験"}を始めますか？</p>
      </dialog>
      <details class="past-exam-permission">
        <summary>共通テスト過去問掲載について</summary>
        <p>大学入学共通テストの過去問は、独立行政法人大学入試センターの許諾を得て掲載しています。</p>
        <p>過去問の「問題冊子PDF」からは、大学入試センターが公表した本試験・追・再試験の問題冊子を原本のままダウンロードできます。サイトの画面では、解答・閲覧に合わせてレイアウトや解答欄などの体裁を整えています。</p>
        <p>解説はStudy Atlasが独自に作成しています。</p>
        <p>このサイトに掲載している過去問は、ダウンロードした問題冊子PDFを含め、再配布できません。二次利用については、大学入試センターへお問い合わせください。<a href="https://www.dnc.ac.jp/about_site.html">大学入試センター「試験問題の利用について」</a></p>
      </details>
    </div>`;
}
export function renderCatalogContents({
  target,
  catalog,
  history,
  catalogView,
  quickTrySummary = null,
  quickTrySettings = null,
  quickTryHistory = {},
  onChange,
  onQuickSettingsChange = () => {},
  onStart,
  onStartQuickTry = () => {},
  onResume,
  onResult,
  onHistory,
  onError = () => {},
  pageURL = location.href,
}) {
  const activeQuick = normalizeQuickTrySettings(
    quickTrySettings || defaultQuickTrySettings(),
  );
  const activePool = summarizeQuickTryPool(
    quickTrySummary,
    activeQuick,
    quickTryHistory,
  );
  const effectiveQuick =
    (activeQuick.answerStatus === "wrong" && activePool.wrongCount === 0) ||
    (activeQuick.answerStatus === "unanswered" && activePool.unansweredCount === 0)
      ? { ...activeQuick, answerStatus: "all" }
      : activeQuick;
  target.innerHTML = catalogMarkup(catalog, history, catalogView, pageURL, {
    summary: quickTrySummary,
    settings: activeQuick,
    history: quickTryHistory,
  });
  const dialog = target.querySelector("#catalog-exam-dialog");
  const confirmText = dialog.querySelector("#catalog-exam-confirm");
  const closeButton = dialog.querySelector(".exam-dialog-close");
  let openCard;
  dialog.addEventListener("close", () => {
    openCard?.append(dialog.querySelector(".exam-card-actions"));
    openCard = null;
  });
  closeButton.onclick = () => dialog.close();
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    if (
      event.clientX < left || event.clientX > right ||
      event.clientY < top || event.clientY > bottom
    )
      dialog.close();
  });
  for (const trigger of target.querySelectorAll(".exam-card-trigger")) {
    trigger.onclick = () => {
      if (openCard) return;
      openCard = trigger.closest(".catalog-exam");
      dialog.querySelector("h2").textContent = openCard.querySelector("h3").textContent;
      const actions = openCard.querySelector(".exam-card-actions");
      const confirm = Boolean(actions.querySelector(".exam-start-confirm-label"));
      confirmText.hidden = !confirm;
      closeButton.textContent = confirm ? "キャンセル" : "閉じる";
      if (confirm) dialog.setAttribute("aria-describedby", confirmText.id);
      else dialog.removeAttribute("aria-describedby");
      dialog.append(actions);
      trigger.focus({ preventScroll: true });
      dialog.showModal();
    };
  }
  const change = (key, value, focus) => {
    catalogView[key] = value;
    onChange();
    target.querySelector(focus)?.focus({ preventScroll: true });
  };
  const changeQuick = (patch, focus) => {
    const next = normalizeQuickTrySettings({ ...activeQuick, ...patch });
    onQuickSettingsChange(next);
    target.querySelector(focus)?.focus({ preventScroll: true });
  };
  const bind = (selector, fn) => {
    for (const b of target.querySelectorAll(selector))
      b.onclick = async () => {
        if (b.disabled) return;
        if (dialog.contains(b)) dialog.close();
        b.disabled = true;
        try {
          await fn(b);
        } catch (e) {
          onError(e);
        } finally {
          b.disabled = false;
        }
      };
  };
  bind("[data-exam-type]", (b) => {
    if (catalogView.mode === "quick") {
      catalogView.examType = b.dataset.examType;
      changeQuick(
        { examType: b.dataset.examType },
        '#catalog-type [aria-pressed="true"]',
      );
    } else {
      change(
        "examType",
        b.dataset.examType,
        '#catalog-type [aria-pressed="true"]',
      );
    }
  });
  bind("[data-mode]", (b) =>
    change("mode", b.dataset.mode, '#exam-modes [aria-pressed="true"]'),
  );
  bind("[data-time]", (b) =>
    change("timeMode", b.dataset.time, '#catalog-time [aria-pressed="true"]'),
  );
  bind("[data-section]", (b) =>
    change(
      "sectionId",
      b.dataset.section,
      '#catalog-sections [aria-pressed="true"]',
    ),
  );
  for (const cb of target.querySelectorAll("[data-quick-section]")) {
    cb.onchange = () => {
      const checked = Array.from(
        target.querySelectorAll("[data-quick-section]:checked"),
      ).map((el) => el.dataset.quickSection);
      changeQuick(
        { sectionIds: checked },
        `[data-quick-section="${cb.dataset.quickSection}"]`,
      );
    };
  }
  bind("[data-quick-status]", (b) =>
    changeQuick(
      { answerStatus: b.dataset.quickStatus },
      '#quick-status [aria-pressed="true"]',
    ),
  );
  bind("[data-quick-order]", (b) =>
    changeQuick(
      { order: b.dataset.quickOrder },
      '#quick-orders [aria-pressed="true"]',
    ),
  );
  bind("#start-quick-try", () => onStartQuickTry(effectiveQuick));
  target.querySelector("#catalog-sort").onchange = (e) =>
    change("order", e.target.value, "#catalog-sort");
  bind("[data-start]", (b) =>
    onStart(
      catalog.find((e) => e.id === b.dataset.start),
      catalogView.mode === "section" ? "section" : catalogView.timeMode,
      catalogView.mode === "section" ? catalogView.sectionId : undefined,
    ),
  );
  bind("[data-resume]", (b) => onResume(b.dataset.resume));
  bind("[data-result]", (b) => onResult(b.dataset.result));
  bind("#open-history", () => onHistory());
  bind("#open-quick-history", () => onHistory("quick"));
}
