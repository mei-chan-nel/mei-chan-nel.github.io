// Scroll, preparation, and history are shared across types of static content.
const LOAD_AHEAD_PX = 450;
const ACTIVE_MARGIN_PX = 20;
const MAX_CACHED_PAGES = 4;

export function startContentReader({
  first, start, end, selectPrevious, selectNext, prepare, onMount, onActive, onViewportChange, onStatus, onDispose,
}) {
  const articles = [first];
  const next = { name: "next", edge: end, select: selectNext };
  const previous = start && selectPrevious ? { name: "previous", edge: start, select: selectPrevious } : null;
  const directions = previous ? [previous, next] : [next];
  const cache = new Map();
  let activeIndex = 0;
  let frame = 0;
  let sequence = 0;
  let disposed = false;
  let previousRequested = false;
  let lastScrollY = window.scrollY;
  let prependedAtScrollY;
  let touchStartY = null;

  function schedule() {
    if (!frame && !disposed && !document.hidden) frame = requestAnimationFrame(update);
  }

  function update() {
    frame = 0;
    if (document.hidden) return;
    const readingLine = window.innerHeight * 0.35;
    const active = articles[activeIndex];
    const nextArticle = articles[activeIndex + 1];
    const searchLine = active.element.getBoundingClientRect().top > readingLine + ACTIVE_MARGIN_PX
      ? readingLine + ACTIVE_MARGIN_PX
      : readingLine - ACTIVE_MARGIN_PX;

    if (window.scrollY !== prependedAtScrollY
      && (searchLine > readingLine || nextArticle?.element.getBoundingClientRect().top <= searchLine)) {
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

    for (const direction of directions) updateEdge(direction);
  }

  function updateEdge(direction) {
    const isPrevious = direction === previous;
    const edgeTop = direction.edge.getBoundingClientRect().top;
    const near = isPrevious
      ? previousRequested && edgeTop >= -LOAD_AHEAD_PX && edgeTop <= window.innerHeight
      : edgeTop <= window.innerHeight + LOAD_AHEAD_PX;

    if (near && direction.ready) {
      const added = direction.ready;
      if (added.key === articles[activeIndex].key) {
        reset(direction);
        return;
      }
      direction.ready = null;
      if (isPrevious) {
        prepend(added, direction.edge);
        previousRequested = false;
      } else {
        direction.edge.before(added.element);
        articles.push(added);
        onMount?.(added);
      }
      schedule();
    }

    if (!direction.ready && !direction.pending && !direction.stopReason) void prefetch(direction);
    if (near && direction.pending && !direction.loadingTimer) {
      direction.loadingTimer = setTimeout(() => {
        if (direction.pending && !document.hidden) onStatus?.("loading", direction.name);
      }, 250);
    }
    if (!near) clearLoading(direction);
  }

  function prepend(added, edge) {
    const firstElement = articles[0].element;
    const top = firstElement.getBoundingClientRect().top;
    const rootStyle = document.documentElement.style;
    const anchoring = rootStyle.overflowAnchor;
    rootStyle.overflowAnchor = "none";
    edge.after(added.element);
    articles.unshift(added);
    activeIndex++;
    onMount?.(added);
    const delta = firstElement.getBoundingClientRect().top - top;
    window.scrollBy({ top: delta, behavior: "instant" });
    rootStyle.overflowAnchor = anchoring;
    lastScrollY = window.scrollY;
    // Preserve the reading position even when the course header initially sits above it.
    prependedAtScrollY = lastScrollY;
  }

  function activate(index) {
    if (index === activeIndex) return;
    activeIndex = index;
    const article = articles[index];
    document.title = article.title;
    if (location.href !== article.url) history.replaceState(history.state, "", article.url);
    onActive?.(article);
    if (!previous && next.stopReason === "end") reset(next);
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

  function clearLoading(direction) {
    clearTimeout(direction.loadingTimer);
    direction.loadingTimer = 0;
    onStatus?.(direction.stopReason ?? null, direction.name);
  }

  async function prefetch(direction) {
    const controller = new AbortController();
    direction.pending = controller;
    try {
      const candidate = await direction.select({
        current: articles[activeIndex],
        first: articles[0],
        last: articles.at(-1),
      });
      if (direction.pending !== controller) return;
      if (!candidate) {
        direction.stopReason = "end";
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
      if (direction.pending !== controller) return;

      const namespace = `reader-${++sequence}-`;
      const article = await new Promise((resolve, reject) => {
        const parse = () => {
          if (direction.pending !== controller) {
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
      if (direction.pending !== controller || !article) return;

      cache.delete(url.href);
      cache.set(url.href, html);
      if (cache.size > MAX_CACHED_PAGES) cache.delete(cache.keys().next().value);
      direction.ready = article;
    } catch {
      if (direction.pending === controller) direction.stopReason = "error";
    } finally {
      if (direction.pending === controller) {
        direction.pending = null;
        clearLoading(direction);
        schedule();
      }
    }
  }

  function reset(direction) {
    const controller = direction.pending;
    direction.pending = null;
    controller?.abort();
    direction.ready = null;
    direction.stopReason = null;
    clearLoading(direction);
    schedule();
  }

  function reconsider(directionName) {
    for (const direction of directions) {
      if (typeof directionName !== "string" || direction.name === directionName) reset(direction);
    }
  }

  function requestPrevious() {
    previousRequested = true;
    schedule();
  }

  function onScroll() {
    if (previous && window.scrollY !== lastScrollY) {
      previousRequested = window.scrollY < lastScrollY;
      prependedAtScrollY = undefined;
    }
    lastScrollY = window.scrollY;
    schedule();
  }

  // At the top of a direct entry, an upward gesture may produce no scroll event.
  function onWheel(event) {
    if (event.deltaY < 0 && !event.ctrlKey && !event.defaultPrevented) requestPrevious();
  }

  function onTouchStart(event) {
    touchStartY = event.touches.length === 1 ? event.touches[0].clientY : null;
  }

  function onTouchMove(event) {
    if (touchStartY !== null && event.touches.length === 1 && event.touches[0].clientY - touchStartY > 12) requestPrevious();
  }

  function onKeyDown(event) {
    if (["ArrowUp", "PageUp", "Home"].includes(event.key) && !event.defaultPrevented
      && !event.target.closest?.("input, textarea, select, [contenteditable], dialog[open]")) requestPrevious();
  }

  function onVisibilityChange() {
    if (document.hidden) directions.forEach(clearLoading);
    else schedule();
  }

  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
  resize?.observe(end.parentElement);
  const intersection = typeof IntersectionObserver === "function"
    ? new IntersectionObserver(schedule, { rootMargin: `0px 0px ${LOAD_AHEAD_PX}px 0px` })
    : null;
  intersection?.observe(end);
  if (previous) {
    intersection?.observe(start);
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("keydown", onKeyDown);
  }

  function dispose(event) {
    if (event.persisted) return;
    disposed = true;
    reconsider();
    cache.clear();
    cancelAnimationFrame(frame);
    intersection?.disconnect();
    resize?.disconnect();
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("wheel", onWheel);
    window.removeEventListener("touchstart", onTouchStart);
    window.removeEventListener("touchmove", onTouchMove);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("resize", schedule);
    window.removeEventListener("pageshow", schedule);
    window.removeEventListener("popstate", schedule);
    window.removeEventListener("pagehide", dispose);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    onDispose?.();
  }

  window.addEventListener("scroll", onScroll, { passive: true });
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
