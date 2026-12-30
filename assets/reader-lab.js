// The first selection may be cancelled. Fetch only inert same-origin resources.
// No lab, analytics, ads or quiz session runs before the reader commits.
const pools = new Map();
const hinted = new Set();

function questionPool(file) {
  if (!/^[a-z0-9-]+\.json\?v=[a-f0-9]{12}$/.test(file)) return null;
  if (pools.has(file)) return pools.get(file);
  const request = fetch("/data/reader-pools/" + file, {
    mode: "same-origin", cache: "force-cache", signal: AbortSignal.timeout?.(3000),
  }).then(response => {
    if (!response.ok) throw new Error("Practice pool unavailable");
    return response.json();
  }).catch(() => {
    // A failed first tap should fall back immediately on confirmation, not
    // wait for the same failed request a second time.
    setTimeout(() => {
      if (pools.get(file) === request) pools.delete(file);
    }, 10000);
    return null;
  });
  pools.set(file, request);
  if (pools.size > 6) pools.delete(pools.keys().next().value);
  return request;
}

function hint(url) {
  if (url.origin !== location.origin || hinted.has(url.href)) return;
  const link = document.createElement("link");
  link.rel = "prefetch";
  link.href = url.href;
  link.addEventListener("load", () => link.remove(), { once: true });
  link.addEventListener("error", () => {
    link.remove();
    hinted.delete(url.href);
  }, { once: true });
  hinted.add(url.href);
  document.head.append(link);
}

const MOCK_WARM_HINT_KEY = "study-atlas:quick-try:v1:warm-hint";
const warmedMockKeys = new Set();

export function warmMockQuickTry(candidate) {
  if (typeof navigator !== "undefined" && (navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType))) {
    return;
  }
  const settings = candidate?.quickTry || {
    examType: "original",
    sectionIds: ["q3"],
    order: "section-random",
    answerStatus: "all",
  };
  const key = [
    settings.examType,
    (settings.sectionIds || []).join(","),
    settings.order,
    settings.answerStatus,
  ].join("|");
  if (warmedMockKeys.has(key)) return;
  warmedMockKeys.add(key);

  const mockRootUrl = new URL("/mock-exams/", location.origin);

  const run = async () => {
    try {
      const htmlRes = await fetch(mockRootUrl.href, {
        mode: "same-origin",
        priority: "low",
      });
      if (!htmlRes.ok) return;
      const html = await htmlRes.text();
      const doc = new DOMParser().parseFromString(html, "text/html");

      for (const node of doc.querySelectorAll('link[rel="stylesheet"][href], script[type="module"][src]')) {
        const ref = node.getAttribute("href") || node.getAttribute("src");
        if (!ref) continue;
        const assetUrl = new URL(ref, mockRootUrl);
        if (assetUrl.origin === location.origin) hint(assetUrl);
      }

      const entryScript = doc.querySelector('script[type="module"][src^="entry.mjs"]');
      const entrySrc = entryScript?.getAttribute("src") || "";
      const entryVersion = /\?v=([^&]+)/.exec(entrySrc)?.[1] || "";
      const appUrl = new URL(
        entryVersion ? `app.mjs?v=${entryVersion}` : "app.mjs",
        mockRootUrl,
      );
      hint(appUrl);

      const catalogEl = doc.querySelector("#exam-catalog");
      const summaryEl = doc.querySelector("#quick-try-summary");
      if (!catalogEl?.textContent || !summaryEl?.textContent) return;
      const entries = JSON.parse(catalogEl.textContent);
      const summary = JSON.parse(summaryEl.textContent);

      const qtMod = await import(new URL("engine/quick-try.mjs?v=2026122002", mockRootUrl).href);
      const prefetchMod = await import(new URL("engine/prefetch.mjs?v=2026122002", mockRootUrl).href);
      hint(new URL("engine/quick-try-launch.mjs?v=2026123007", mockRootUrl));
      hint(new URL("ui/quick-try-view.mjs?v=2026123001", mockRootUrl));

      const historyStore = new qtMod.QuickTryHistoryStore();
      let historyItems = {};
      try {
        historyItems = historyStore.load().items;
      } catch {}

      const items = qtMod.buildQuickTryItemsFromSummary(summary, entries);
      const selection = qtMod.selectNextQuickTryItem({
        items,
        settings,
        historyItems,
      });
      if (!selection?.item) return;

      const entry = entries.find((e) => e.id === selection.item.examId);
      if (!entry) return;
      const { problemFile } = qtMod.quickTryChunkPaths(selection.item);
      const manifestUrl = new URL(entry.manifest, mockRootUrl).href;
      const problemUrl = new URL(problemFile, mockRootUrl).href;

      try {
        const now = Date.now();
        const maxAgeMs = 10 * 60 * 1000;
        let nextHints = {};
        try {
          const prevRaw = sessionStorage.getItem(MOCK_WARM_HINT_KEY);
          if (prevRaw) {
            const prev = JSON.parse(prevRaw);
            const source = prev?.hints && typeof prev.hints === "object"
              ? prev.hints
              : prev?.key ? { [prev.key]: prev } : {};
            for (const [k, v] of Object.entries(source)) {
              if (v && typeof v === "object" && (typeof v.ts !== "number" || now - v.ts <= maxAgeMs)) {
                nextHints[k] = v;
              }
            }
          }
        } catch {}
        nextHints[key] = {
          key,
          itemId: selection.item.id,
          examId: selection.item.examId,
          sectionId: selection.item.sectionId,
          groupKey: selection.groupKey,
          historySig: qtMod.quickTryHistorySignature(historyItems),
          ts: now,
        };
        sessionStorage.setItem(MOCK_WARM_HINT_KEY, JSON.stringify({ hints: nextHints }));
      } catch {}

      await prefetchMod.prefetchQuickTryProblem({
        item: selection.item,
        manifestUrl,
        problemUrl,
        mockExamsRootUrl: mockRootUrl.href,
      });
    } catch {
      warmedMockKeys.delete(key);
    }
  };

  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(() => void run(), { timeout: 2000 });
  } else {
    setTimeout(() => void run(), 120);
  }
}

export function warmReaderFrame(candidate, source) {
  if (navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType)) return;
  if (candidate.kind === "mock") {
    warmMockQuickTry(candidate);
  } else if (candidate.kind === "app") {
    questionPool(candidate.poolFile);
    hint(new URL(candidate.url));
  } else if (candidate.kind === "lab") {
    void source.then(root => {
      for (const node of root.querySelectorAll('link[rel="stylesheet"][href],script[type="module"][src]')) {
        const url = new URL(node.getAttribute("href") || node.getAttribute("src"), candidate.url);
        if (url.pathname.startsWith("/lab/")) hint(url);
      }
    }).catch(() => {});
  }
}

// Each lab or learning app keeps its document so its styles, IDs and interactive state stay local.
// In the reading stream, the document fits its content and the outer page scrolls it.
export function mountReaderFrame(article, stream) {
  const { element, label, url, kind, continuation } = article;
  const app = kind === "app";
  const frame = document.createElement("iframe");
  frame.title = app ? "学習アプリ・" + label : label;
  frame.src = url;
  frame.allowFullscreen = true;
  if (app) {
    const labels = { term: "次の用語へ", lecture: "次の講義ノートへ", video: "次の解説動画へ" };
    frame.dataset.readerAppFrame = labels[continuation?.kind] ?? "次の教材へ";
    frame.dataset.readerPoolSize = article.poolSize;
    frame.readerQuestionPool = questionPool(article.poolFile);
    frame.readerTermGuides = window.StudyAtlasTermGuides;
    frame.retryReaderQuestions = (previous, available) => {
      const ids = article.sampleRetry(previous, available);
      if (ids.length) article.onRetry(ids);
      return ids;
    };
    frame.addEventListener("atlas:continue", article.continueReading);
  } else {
    frame.dataset.readerLabFrame = "";
  }
  element.setAttribute("aria-busy", "true");

  const events = new AbortController();
  const { signal } = events;
  let disconnectDocument;
  let connected;
  const placeholder = document.createElement("div");
  placeholder.className = "atlas-reader-placeholder";
  placeholder.setAttribute("role", "status");
  placeholder.textContent = app ? label + "の問題を準備しています…" : label + "を準備しています…";
  element.append(placeholder);

  function fitWidth() {
    const left = stream.getBoundingClientRect().left;
    element.style.setProperty("--reader-lab-left", `${-left}px`);
    element.style.setProperty("--reader-lab-width", `${document.documentElement.clientWidth}px`);
  }

  const streamSize = new ResizeObserver(fitWidth);
  streamSize.observe(stream);
  window.addEventListener("resize", fitWidth, { signal });
  fitWidth();

  // The child signals as soon as its UI works. The native load event remains
  // a fallback for older documents and must not install the observers twice.
  function connect() {
    const lab = frame.contentDocument;
    if (connected === lab || lab?.documentElement.hasAttribute("data-reader-app-pending")) return;
    if (!lab?.querySelector("main") || !lab.head) {
      const link = document.createElement("a");
      link.href = url;
      link.textContent = label + "を直接開く";
      placeholder.replaceChildren(link);
      element.removeAttribute("aria-busy");
      return;
    }
    connected = lab;
    disconnectDocument?.();
    const root = lab.documentElement;
    const view = lab.defaultView;

    const style = lab.createElement("style");
    style.textContent = `
      body > :is(.site-header, .site-footer, .skip-link) { display: none !important; }
      html { scroll-padding-top: 0 !important; --site-header-height: 0px !important; }
      html[data-reader-inline-lab] { overflow: hidden; }
      html[data-reader-inline-lab] body { display: flow-root; }
    `;
    const base = lab.createElement("base");
    base.target = "_top";
    lab.head.append(style, base);
    const labEvents = new AbortController();
    const local = { signal: labEvents.signal };
    let overlay = false;

    function fitHeight() {
      if (overlay || lab.fullscreenElement) return;
      // The body's box can shrink when results or an open panel are cleared.
      // The document's scrollHeight has the old frame height as a minimum.
      const height = Math.ceil(lab.body.getBoundingClientRect().height);
      if (height > 0) element.style.setProperty("--reader-lab-height", `${height}px`);
    }

    function viewportChanged() {
      root.style.setProperty("--reader-viewport-height", `${window.innerHeight}px`);
      root.style.setProperty("--reader-vh", `${window.innerHeight / 100}px`);
    }

    function updateOverlay() {
      // Mobile fallback fullscreen and native modal dialogs need the real viewport.
      const next = !lab.fullscreenElement && Boolean(lab.querySelector(
        "dialog:modal, dialog.fallback-dialog[open], .is-fullscreen, .game-console.is-viewport, html.statistics-immersive",
      ));
      if (next === overlay) return;
      const scrollInside = Math.max(0, -element.getBoundingClientRect().top);
      overlay = next;
      element.toggleAttribute("data-reader-lab-overlay", overlay);
      root.toggleAttribute("data-reader-inline-lab", !overlay);
      view.scrollTo({ top: overlay ? scrollInside : 0, behavior: "instant" });
      fitHeight();
    }

    function followLink(event) {
      if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest?.('a[href^="#"]:not([target])');
      if (!link || link.hash.length < 2) return;
      let target;
      try { target = lab.getElementById(decodeURIComponent(link.hash.slice(1))); } catch { return; }
      if (!target) return;
      event.preventDefault();
      if (overlay) { target.scrollIntoView(); return; }
      window.scrollBy({
        top: frame.getBoundingClientRect().top + target.getBoundingClientRect().top - 80,
        behavior: "instant",
      });
    }

    function changeLab(event) {
      if (event.target.id !== "lab-picker") return;
      event.stopImmediatePropagation();
      location.assign(new URL(`../${event.target.value}/`, url));
    }

    root.setAttribute("data-reader-inline-lab", "");
    viewportChanged();
    fitHeight();
    placeholder.remove();
    frame.dataset.ready = "";
    element.removeAttribute("aria-busy");
    const size = new ResizeObserver(fitHeight);
    size.observe(lab.body);
    const mode = new MutationObserver((records) => {
      // Skip class churn from simulations that are not in an overlay.
      if (overlay || records.some(({ type, target, attributeName }) => type === "childList" || attributeName === "open"
        || target.matches?.(".is-fullscreen, .game-console.is-viewport, html.statistics-immersive"))) {
        updateOverlay();
      }
    });
    mode.observe(root, { attributes: true, attributeFilter: ["open", "class"], subtree: true, childList: true });
    lab.addEventListener("fullscreenchange", updateOverlay, local);
    lab.addEventListener("click", followLink, local);
    lab.addEventListener("change", changeLab, { ...local, capture: true });
    window.addEventListener("resize", viewportChanged, local);
    disconnectDocument = () => {
      size.disconnect();
      mode.disconnect();
      labEvents.abort();
    };
  }
  frame.addEventListener("atlas:reader-ready", connect, { signal });
  frame.addEventListener("load", connect, { signal });

  element.append(frame);
  return () => {
    disconnectDocument?.();
    streamSize.disconnect();
    events.abort();
    if (app) frame.removeEventListener("atlas:continue", article.continueReading);
  };
}
