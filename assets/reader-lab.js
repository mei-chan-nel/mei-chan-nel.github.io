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

  function fitWidth() {
    const left = stream.getBoundingClientRect().left;
    element.style.setProperty("--reader-lab-left", `${-left}px`);
    element.style.setProperty("--reader-lab-width", `${document.documentElement.clientWidth}px`);
  }

  const streamSize = new ResizeObserver(fitWidth);
  streamSize.observe(stream);
  window.addEventListener("resize", fitWidth, { signal });
  fitWidth();

  frame.addEventListener("load", () => {
    disconnectDocument?.();
    const lab = frame.contentDocument;
    const main = lab?.querySelector("main");
    if (!main || !lab.head) return;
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
  }, { signal });

  element.append(frame);
  return () => {
    disconnectDocument?.();
    streamSize.disconnect();
    events.abort();
    if (app) frame.removeEventListener("atlas:continue", article.continueReading);
  };
}
