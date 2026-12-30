// Apply the same document presentation to answering, focused questions and
// the problem pane shown beside an explanation (including archived editions).
export function prepareBookDocument(document) {
  for (const mark of document.querySelectorAll(".opt-index,.option-index")) {
    const value = mark.textContent.trim();
    if (/^[0-9]$/.test(value)) mark.textContent = "⓪①②③④⑤⑥⑦⑧⑨"[Number(value)];
  }
  for (const table of document.querySelectorAll("table")) {
    if (table.parentElement.classList.contains("table-scroll")) continue;
    const wrapper = document.createElement("div");
    wrapper.className = "table-scroll";
    table.before(wrapper);
    wrapper.append(table);
  }
  enableReadingLinks(document);
  setBookLayout(document);
  updateTableHints(document);
}

// The parent opens learner-selected references and Studio exercises. The
// embedded documents keep their existing sandbox on both reading layouts.
export function enableReadingLinks(document) {
  for (const link of document.querySelectorAll(".studio-program-link a[href], .sources a[href]")) {
    const url = new URL(link.href);
    if (!["http:", "https:"].includes(url.protocol)) continue;
    link.target = "_blank";
    link.rel = "noopener";
    link.addEventListener("click", (event) => {
      if (event.defaultPrevented || !event.isTrusted) return;
      event.preventDefault();
      window.open(url.href, "_blank", "noopener");
    });
  }
}

function isChoiceTable(table) {
  return (
    table.classList.contains("choice-table") ||
    Boolean(table.closest(".option-matrix, [data-choice-fields]"))
  );
}

function isTableCramped(table, maxCols) {
  for (const cell of table.querySelectorAll("th, td")) {
    if (cell.querySelector("br")) continue;
    const compact = (cell.textContent || "").replace(/\s+/g, "");
    if (compact.length >= 2 && compact.length <= 8) {
      const r = cell.getBoundingClientRect();
      if (r.width > 0 && r.width < 32 && r.height > 44) return true;
    }
  }
  if (maxCols >= 5) {
    for (const th of table.querySelectorAll("th")) {
      const r = th.getBoundingClientRect();
      if (r.width > 0 && r.width < 52 && r.height > 52) return true;
    }
  }
  return false;
}

function resetFitInlineStyles(stage, inner) {
  if (stage) stage.style.height = "";
  if (inner) {
    inner.style.width = "";
    inner.style.transform = "";
  }
}

export function fitMobileTables(
  document,
  outerWidth = globalThis.innerWidth || 1024,
) {
  for (const wrapper of document.querySelectorAll(".table-scroll")) {
    const table = wrapper.querySelector("table");
    if (!table || isChoiceTable(table)) continue;

    let stage = wrapper.querySelector(":scope > .table-fit-stage");
    let inner = stage?.querySelector(":scope > .table-fit-inner");

    if (outerWidth > 800) {
      if (wrapper.dataset.tableFitted === "true" || stage) {
        wrapper.dataset.tableFitted = "false";
        delete wrapper.dataset.fittedWidth;
        resetFitInlineStyles(stage, inner);
      }
      continue;
    }

    const availW = wrapper.clientWidth;
    if (availW <= 0) continue;

    const prevW = Number(wrapper.dataset.fittedWidth || 0);
    if (prevW > 0 && Math.abs(availW - prevW) <= 2) continue;

    resetFitInlineStyles(stage, inner);

    const maxCols = Math.max(
      0,
      ...[...table.querySelectorAll("tr")].map((tr) => tr.children.length),
    );
    const overflow = table.scrollWidth > availW + 2;
    const cramped = isTableCramped(table, maxCols);

    if (overflow || cramped) {
      if (!stage || !inner) {
        stage = document.createElement("div");
        stage.className = "table-fit-stage";
        inner = document.createElement("div");
        inner.className = "table-fit-inner";
        table.before(stage);
        stage.appendChild(inner);
        inner.appendChild(table);
      }
      table.classList.add("table-fit-measure");
      const measuredW = Math.ceil(table.getBoundingClientRect().width);
      table.classList.remove("table-fit-measure");

      const naturalW = Math.min(
        Math.max(measuredW, Math.ceil(availW + 40)),
        Math.round(availW * 2.25),
      );
      inner.style.width = `${naturalW}px`;
      const innerH = Math.ceil(inner.scrollHeight);
      const scale = Math.min(1, availW / naturalW);
      inner.style.transform = `scale(${scale})`;
      stage.style.height = `${Math.ceil(innerH * scale)}px`;
      wrapper.dataset.tableFitted = "true";
      wrapper.dataset.fittedWidth = String(Math.round(availW));
    } else {
      resetFitInlineStyles(stage, inner);
      wrapper.dataset.tableFitted = "false";
      wrapper.dataset.fittedWidth = String(Math.round(availW));
    }
  }
}

export function updateTableHints(document) {
  fitMobileTables(document);
  for (const wrapper of document.querySelectorAll(".table-scroll")) {
    const fitted = wrapper.dataset.tableFitted === "true";
    const overflow = !fitted && wrapper.scrollWidth > wrapper.clientWidth + 1;
    wrapper.dataset.overflow = String(overflow);
  }
  for (const hint of document.querySelectorAll(".table-hint")) {
    const wrapper = hint.parentElement.querySelector(".table-scroll");
    const fitted = wrapper?.dataset.tableFitted === "true";
    const overflow =
      !fitted && !!wrapper && wrapper.scrollWidth > wrapper.clientWidth + 1;
    hint.hidden = !overflow;
    hint.dataset.overflow = String(overflow);
  }
}

// Use the outer viewport: a narrow document pane on a PC is still paper mode.
export function setBookLayout(document, width = globalThis.innerWidth || 1024) {
  if (document.documentElement.hasAttribute("data-quick-try") || !document.querySelector("[data-field]")) return;
  const layout = width <= 800 ? "continuous" : "paper";
  if (document.documentElement.dataset.bookLayout !== layout)
    document.documentElement.dataset.bookLayout = layout;
}
