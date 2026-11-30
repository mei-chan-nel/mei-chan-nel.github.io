// Scroll, preparation, and history are shared across types of static content.
const LOAD_AHEAD_PX = 450;
const ACTIVE_MARGIN_PX = 20;
const MAX_CACHED_PAGES = 4;

export function startContentReader({ first, end, selectNext, prepare, onMount, onActive, onViewportChange, onStatus, onDispose }) {
  const articles = [first];
  const cache = new Map();
  let activeIndex = 0;
  let pending = null;
  let ready = null;
  let stopReason = null;
  let frame = 0;
  let sequence = 0;
  let disposed = false;
  let loadingTimer = 0;

  function schedule() {
    if (!frame && !disposed && !document.hidden) frame = requestAnimationFrame(update);
  }

  function update() {
    frame = 0;
    if (document.hidden) return;
    const readingLine = window.innerHeight * 0.35;
    const active = articles[activeIndex];
    const next = articles[activeIndex + 1];
    const searchLine = active.element.getBoundingClientRect().top > readingLine + ACTIVE_MARGIN_PX
      ? readingLine + ACTIVE_MARGIN_PX
      : readingLine - ACTIVE_MARGIN_PX;

    if (searchLine > readingLine || next?.element.getBoundingClientRect().top <= searchLine) {
      let low = 0;
      let high = articles.length - 1;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (articles[middle].element.getBoundingClientRect().top <= searchLine) low = middle;
        else high = middle - 1;
      }
      activate(low);
    }

    onViewportChange?.();

    const nearEnd = end.getBoundingClientRect().top <= window.innerHeight + LOAD_AHEAD_PX;
    if (nearEnd && ready) {
      if (ready.key === articles[activeIndex].key) {
        reconsider();
        return;
      }
      const added = ready;
      ready = null;
      onMount?.(added);
      end.before(added.element);
      articles.push(added);
      schedule();
    }

    if (!ready && !pending && !stopReason) void prefetch();
    if (nearEnd && pending && !loadingTimer) {
      loadingTimer = setTimeout(() => {
        if (pending && !document.hidden) onStatus?.("loading");
      }, 250);
    }
    if (!nearEnd) clearLoading();
  }

  function activate(index) {
    if (index === activeIndex) return;
    activeIndex = index;
    const article = articles[index];
    if (location.href !== article.url) history.replaceState(history.state, "", article.url);
    document.title = article.title;
    onActive?.(article);
    if (stopReason === "end") reconsider();
  }

  function visibleArticles() {
    let start = activeIndex;
    while (start > 0 && articles[start - 1].element.getBoundingClientRect().bottom > 0) start--;

    const visible = [];
    for (let index = start; index < articles.length; index++) {
      const article = articles[index];
      const bounds = article.element.getBoundingClientRect();
      if (bounds.top >= window.innerHeight) break;
      if (bounds.bottom > 0) visible.push({ article, top: bounds.top });
    }
    return visible;
  }

  function clearLoading() {
    clearTimeout(loadingTimer);
    loadingTimer = 0;
    onStatus?.(stopReason);
  }

  async function prefetch() {
    const controller = new AbortController();
    pending = controller;
    try {
      const candidate = await selectNext({
        current: articles[activeIndex],
        last: articles.at(-1),
      });
      if (pending !== controller) return;
      if (!candidate) {
        stopReason = "end";
        return;
      }

      const url = new URL(candidate.url, location.origin);
      if (url.origin !== location.origin) throw new Error("Expected a same-origin article");
      let html = cache.get(url.href);
      if (html === undefined) {
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
          const response = await fetch(url.href, {
            signal: controller.signal,
            mode: "same-origin",
            priority: "low",
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          html = await response.text();
        } finally {
          clearTimeout(timer);
        }
      }
      if (pending !== controller) return;

      const namespace = `reader-${++sequence}-`;
      const article = await new Promise((resolve, reject) => {
        const parse = () => {
          if (pending !== controller) {
            resolve(null);
            return;
          }
          try {
            resolve(prepare(html, candidate, url, namespace));
          } catch (error) {
            reject(error);
          }
        };
        if (typeof requestIdleCallback === "function") requestIdleCallback(parse, { timeout: 500 });
        else setTimeout(parse, 0);
      });
      if (pending !== controller || !article) return;

      cache.delete(url.href);
      cache.set(url.href, html);
      if (cache.size > MAX_CACHED_PAGES) cache.delete(cache.keys().next().value);
      ready = article;
    } catch {
      if (pending === controller) stopReason = "error";
    } finally {
      if (pending === controller) {
        pending = null;
        clearLoading();
        schedule();
      }
    }
  }

  function reconsider() {
    const previous = pending;
    pending = null;
    previous?.abort();
    ready = null;
    stopReason = null;
    clearLoading();
    schedule();
  }

  function onVisibilityChange() {
    if (document.hidden) {
      clearLoading();
    } else {
      schedule();
    }
  }

  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
  resize?.observe(end.parentElement);
  const intersection = typeof IntersectionObserver === "function"
    ? new IntersectionObserver(schedule, { rootMargin: `0px 0px ${LOAD_AHEAD_PX}px 0px` })
    : null;
  intersection?.observe(end);

  function dispose(event) {
    if (event.persisted) return;
    disposed = true;
    reconsider();
    cache.clear();
    cancelAnimationFrame(frame);
    intersection?.disconnect();
    resize?.disconnect();
    window.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    window.removeEventListener("pageshow", schedule);
    window.removeEventListener("popstate", schedule);
    window.removeEventListener("pagehide", dispose);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    onDispose?.();
  }

  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  window.addEventListener("pageshow", schedule);
  window.addEventListener("popstate", schedule);
  window.addEventListener("pagehide", dispose);
  document.addEventListener("visibilitychange", onVisibilityChange);
  onMount?.(first);
  onActive?.(first);
  schedule();
  return { reconsider, visibleArticles };
}

const ID_REFERENCES = [
  "aria-activedescendant", "aria-controls", "aria-describedby", "aria-details",
  "aria-errormessage", "aria-flowto", "aria-labelledby", "aria-owns",
  "for", "form", "headers", "list",
];
const URL_ATTRIBUTES = ["href", "src", "poster", "action", "formaction"];

export function extractArticle(html, { selector, url, namespace }) {
  // Template contents stay inert until the selected article is inserted.
  const parsed = document.createElement("template");
  parsed.innerHTML = html;
  const element = parsed.content.querySelector(selector);
  const title = parsed.content.querySelector("title")?.textContent.trim();
  if (!element || !title) throw new Error("Article markup is incomplete");

  element.querySelectorAll("script, style, link, meta, base, iframe, object, embed").forEach((node) => node.remove());
  const ids = new Map();
  const nodes = [element, ...element.querySelectorAll("*")];
  for (const node of nodes) {
    if (node.id) {
      const id = namespace + node.id;
      ids.set(node.id, id);
      node.id = id;
    }
  }
  for (const node of nodes) {
    for (const name of node.getAttributeNames()) {
      if (name.startsWith("on")) node.removeAttribute(name);
      if (ID_REFERENCES.includes(name)) {
        node.setAttribute(name, node.getAttribute(name).split(/\s+/).map((id) => ids.get(id) ?? id).join(" "));
      }
      if (URL_ATTRIBUTES.includes(name)) {
        const value = node.getAttribute(name);
        const target = new URL(value, url);
        const isLocalFragment = name === "href" && target.origin === url.origin
          && target.pathname === url.pathname && target.hash.length > 1;
        const localId = isLocalFragment && ids.get(decodeURIComponent(target.hash.slice(1)));
        if (localId) node.setAttribute(name, `#${localId}`);
        else if (["http:", "https:", "mailto:", "tel:"].includes(target.protocol)) node.setAttribute(name, target.href);
        else node.removeAttribute(name);
      }
      if (name === "name" && node.matches("details, input[type='radio']")) {
        node.setAttribute(name, namespace + node.getAttribute(name));
      }
    }
  }
  return { element, title, source: parsed.content };
}
