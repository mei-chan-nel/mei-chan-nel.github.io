import { createSheetEdge, createSheetMotion, layoutBox } from "./reader-sheets.js?v=2026120207";
import { createReadingRoute } from "./reading-route.js?v=2026120204";

const LOAD_AHEAD_PX = 450;
const ACTIVE_MARGIN_PX = 20;
const CACHE_SIZE = 12;

export async function fetchReadingResource(url, { format = "text", timeout = 10000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { mode: "same-origin", priority: "low", signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await (format === "json" ? response.json() : response.text());
  } finally {
    clearTimeout(timer);
  }
}

export function startContentReader({
  first, stream, defaultNext, related, previous, prepare, onMount, onUnmount, onActive, onViewportChange, onDispose,
}) {
  const route = createReadingRoute({
    defaultNext: (point) => defaultNext(point, active.candidate),
    related,
    previous,
  });
  const initial = route.node({
    kind: first.kind, key: first.key, label: first.label, url: first.canonicalUrl,
  });
  const points = [initial];
  const cache = new Map();
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const sheets = createSheetMotion(motion);
  const owners = new WeakMap();
  const visibleStages = new Set();
  const stageObserver = typeof IntersectionObserver === "function" && new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) visibleStages.add(target);
      else visibleStages.delete(target);
    }
    schedule();
  }, { rootMargin: "80px 0px" });
  let active = initial;
  let sequence = 0;
  let frame = 0;
  let disposed = false;
  let upward = false;
  let lastScrollY = window.scrollY;
  let lastReverseY = lastScrollY;
  let preservedY;
  let touchY = null;
  let prependPending = false;
  let prependFailed = false;
  let staged;
  let switching;
  const historySession = performance.timeOrigin;
  const historyPoints = new Map([[0, initial]]);
  initial.historyId = 0;

  function writeHistory(point, back = null, method = "replaceState") {
    if (point.historyId === undefined) {
      point.historyId = historyPoints.size;
      historyPoints.set(point.historyId, point);
    }
    history[method]({
      ...history.state,
      atlasReader: { session: historySession, point: point.historyId, back },
    }, "", point.article.url);
  }

  function load(candidate, retry = false) {
    const url = new URL(candidate.url);
    if (url.origin !== location.origin) return { html: Promise.reject(new Error("Expected a same-origin article")) };
    const key = url.pathname + url.search;
    let pending = retry ? null : cache.get(key);
    if (!pending) {
      pending = { html: fetchReadingResource(url) };
    }
    cache.delete(key);
    cache.set(key, pending);
    if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
    return pending;
  }

  function preload(options) {
    for (const candidate of options) void load(candidate).html.catch(() => {});
  }

  function schedule() {
    if (!frame && !disposed && !document.hidden) frame = requestAnimationFrame(update);
  }

  const start = previous(first) ? createSheetEdge("up", load) : null;
  if (start) {
    start.nav.dataset.lectureEdge = "previous";
    first.element.before(start.nav);
  }

  function stageChoice(point, candidate, direction) {
    if (staged?.point !== point || switching) cancelChoice();
    const alreadySelected = direction === "up" ? point.candidate.url === candidate.url
      : (point.next?.candidate ?? point.plan.primary)?.url === candidate.url;
    staged = alreadySelected ? null : { point, candidate, direction, y: window.scrollY };
    point.down.select(candidate);
    point.down.nav.toggleAttribute("data-reader-awaiting", Boolean(staged) && direction === "down");
    point.down.nav.style.removeProperty("--reader-progress");
    point.down.nav.style.removeProperty("--reader-blend");
    schedule();
  }

  // Both approaches to one boundary share the same space and the same cached plan.
  function showFace(point, direction, force = false) {
    const edge = point.down;
    if (!point.plan || (!force && edge.nav.dataset.readerDirection === direction)) return;
    if (direction === "up" && !point.next) return;
    if (staged?.point === point && staged.direction !== direction) staged = null;
    edge.face(direction);
    edge.nav.toggleAttribute("data-reader-awaiting", staged?.point === point && direction === "down");
    edge.nav.style.removeProperty("--reader-progress");
    edge.nav.style.removeProperty("--reader-blend");
    const { options, primary } = point.plan;
    const next = point.next;
    const goingBack = direction === "up";
    const candidates = goingBack
      ? (next.origin ? route.returnChoices(next, options) : [point.candidate])
      : options;
    edge.render(candidates, goingBack ? point.candidate : primary,
      (candidate) => stageChoice(point, candidate, direction));
    edge.select(staged?.point === point ? staged.candidate
      : goingBack ? point.candidate : next?.candidate ?? primary);
    edge.setReturn(goingBack && next.origin ? () => {
      if (active !== point && point.historyId === history.state?.atlasReader?.back) {
        history.back();
      } else {
        cancelChoice();
        goTo(point, "instant");
      }
    } : null);
  }

  function updateStart() {
    if (!start) return;
    const candidate = previous(points[0].candidate);
    start.render(candidate ? [candidate] : [], candidate, () => {});
    if (candidate) preload([candidate]);
  }

  function mount(point, article) {
    point.article = article;
    const { element } = article;
    element.classList.add("atlas-reader-article");
    element.dataset.readerArticle = article.kind;
    point.down = createSheetEdge("down", load);
    owners.set(point.down.nav, point);
    stageObserver?.observe?.(point.down.nav);
    element.after(point.down.nav);
    if (article.kind === "term") point.down.nav.classList.add("term-reading-status");
    onMount?.(article);
    const { alternatives, lab } = route.relations(point);
    preload((point.origin ? [lab] : alternatives).filter(Boolean));

    const render = (plan) => {
      if (point.article !== article || disposed) return;
      point.plan = plan;
      // Keep the boundary height stable when returning from a three-way branch.
      point.down.nav.toggleAttribute("data-reader-branch", plan.options.length > 1);
      showFace(point, point.down.nav.dataset.readerDirection, true);
      preload(plan.options);
      schedule();
    };
    if (point.plan) render(point.plan);
    else void route.choices(point).then(render);
  }

  function updateBoundary() {
    stream.querySelector('[data-lecture-edge="next"]')?.removeAttribute("data-lecture-edge");
    points.at(-1).down.nav.dataset.lectureEdge = "next";
  }

  function unmount(point) {
    onUnmount?.(point.article);
    point.article.element.remove();
    stageObserver?.unobserve?.(point.down.nav);
    visibleStages.delete(point.down.nav);
    point.down.nav.remove();
    point.article = point.down = null;
    point.next = null;
    point.pending = null;
    if (staged?.point === point) staged = null;
  }

  function withoutScrollAnchor(change) {
    const style = document.documentElement.style;
    const original = style.overflowAnchor;
    style.overflowAnchor = "none";
    try {
      change();
    } finally {
      style.overflowAnchor = original;
    }
  }

  function activate(point, fromHistory = false) {
    if (active === point && !fromHistory) return;
    const current = history.state?.atlasReader;
    // Keep the source on its own history entry when the stream takes a branch.
    const source = point.origin ?? (current?.back == null && point !== initial ? initial : null);
    if (!fromHistory && source?.article && current?.back !== source.historyId && points.indexOf(active) <= points.indexOf(source)) {
      writeHistory(source, current?.back);
      writeHistory(point, source.historyId, "pushState");
    } else {
      writeHistory(point, current?.back);
    }
    active = point;
    if (point.before?.next === point) showFace(point.before, "up");
    if (!upward) showFace(point, "down");
    document.title = point.article.title;
    onActive?.(point.article);
  }

  function goTo(point, behavior, fromHistory) {
    if (!point.article) return;
    sheets.reset();
    const { element } = point.article;
    const heading = element.querySelector("h1, h2") ?? element;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    const distant = Math.abs(layoutBox(element).top) > window.innerHeight * 1.5;
    element.scrollIntoView({ block: "start", behavior: behavior ?? (distant || motion.matches ? "instant" : "smooth") });
    if (behavior === "instant") {
      preservedY = window.scrollY;
      activate(point, fromHistory);
    }
    schedule();
  }

  function cancelChoice() {
    const pending = staged ?? switching;
    staged = null;
    switching = null;
    if (pending?.point.article) showFace(pending.point, pending.point.down.nav.dataset.readerDirection, true);
  }

  function restoreHistory(event) {
    const saved = event.state?.atlasReader;
    if (saved?.session !== historySession) return;
    let point = historyPoints.get(saved.point);
    while (point && !point.article) point = point.before;
    if (!point) return;
    cancelChoice();
    goTo(point, "instant", true);
  }

  async function extend(point, candidate, chosen = null, retry = false) {
    if (!point.article || (!chosen && (point.next || point.pending || (point.failed && !retry)))) return;
    const control = point.down;
    const pending = {};
    point.pending = pending;
    point.failed = false;
    const stillCurrent = () => !disposed && point.article && point.pending === pending
      && (!chosen || switching === chosen);
    let timer;
    try {
      const { primary } = await route.choices(point);
      if (!stillCurrent() || point.next?.candidate.url === candidate.url) return;
      timer = setTimeout(() => {
        if (stillCurrent()) control.setStatus("loading");
      }, 250);
      const html = await load(candidate, retry).html;
      if (!stillCurrent()) return;
      const added = prepare(html, candidate, `reader-${++sequence}-`);
      const next = route.child(point, candidate, primary);
      withoutScrollAnchor(() => {
        if (chosen) sheets.reset();
        const after = points.indexOf(point) + 1;
        for (const removed of points.splice(after)) unmount(removed);
        points.push(next);
        point.next = next;
        point.down.nav.after(added.element);
        mount(next, added);
        updateBoundary();
        showFace(point, "down", true);
        if (!active.article) activate(next);
        if (chosen?.direction === "up") goTo(next);
        // A fling can reach beyond the shorter replacement before its layout is available.
        if (chosen?.direction === "down"
          && layoutBox(added.element).bottom <= window.innerHeight * .35 + ACTIVE_MARGIN_PX) {
          goTo(next, "instant");
        }
      });
    } catch {
      if (!stillCurrent()) return;
      point.failed = true;
      control.setStatus("error", () => {
        if (chosen) switching = chosen;
        void extend(point, candidate, chosen, true);
      });
    } finally {
      clearTimeout(timer);
      if (switching && switching === chosen) switching = null;
      if (point.pending === pending) {
        if (staged?.point !== point) control.nav.removeAttribute("data-reader-awaiting");
        point.pending = null;
        if (!point.failed) control.setStatus(null);
      }
      schedule();
    }
  }

  function commitChoice() {
    if (!staged) return;
    const { point, direction, y, candidate } = staged;
    const { top, bottom } = point.down.nav.getBoundingClientRect();
    const ready = direction === "down" ? window.scrollY > y && top <= innerHeight * .74
      : window.scrollY < y && bottom >= innerHeight * .48;
    if (!ready) return;
    switching = staged;
    staged = null;
    void extend(point, candidate, switching);
  }

  async function prepend(retry = false) {
    if (prependPending || !start || (prependFailed && !retry)) return;
    const firstPoint = points[0];
    const candidate = previous(firstPoint.candidate);
    if (!candidate) return;
    prependPending = true;
    let timer = setTimeout(() => start.setStatus("loading"), 250);
    try {
      const html = await load(candidate, retry).html;
      if (disposed) return;
      const extra = prepare(html, candidate, `reader-${++sequence}-`);
      const newHead = route.predecessor(firstPoint);
      newHead.article = extra;
      newHead.plan = await route.choices(newHead);
      if (disposed) return;
      withoutScrollAnchor(() => {
        const top = layoutBox(firstPoint.article.element).top;
        start.nav.after(extra.element);
        points.unshift(newHead);
        firstPoint.before = newHead;
        mount(newHead, extra);
        showFace(newHead, "up");
        updateStart();
        const delta = layoutBox(firstPoint.article.element).top - top;
        window.scrollBy({ top: delta, behavior: "instant" });
        preservedY = lastReverseY = lastScrollY = window.scrollY;
      });
      prependFailed = false;
    } catch {
      prependFailed = true;
      start.setStatus("error", () => void prepend(true));
    } finally {
      clearTimeout(timer);
      prependPending = false;
      upward = false;
      schedule();
    }
  }

  function update() {
    frame = 0;
    if (document.hidden) return;
    commitChoice();
    const readingLine = window.innerHeight * .35;
    const activeTop = layoutBox(active.article.element).top;
    const line = activeTop > readingLine + ACTIVE_MARGIN_PX
      ? readingLine + ACTIVE_MARGIN_PX : readingLine - ACTIVE_MARGIN_PX;
    // Browsers can round prepend compensation by one CSS pixel on the next frame.
    if (preservedY !== undefined && Math.abs(window.scrollY - preservedY) > 2) preservedY = undefined;
    if (preservedY === undefined && !switching) {
      let low = 0;
      let high = points.length - 1;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (layoutBox(points[middle].article.element).top <= line) low = middle;
        else high = middle - 1;
      }
      // The current page stays active within the dead band, even if the scroll direction changes.
      if (low >= points.indexOf(active) || activeTop > readingLine + ACTIVE_MARGIN_PX) activate(points[low]);
    }
    if (!upward && window.scrollY - lastReverseY >= ACTIVE_MARGIN_PX
      && active.down.nav.getBoundingClientRect().top > readingLine + ACTIVE_MARGIN_PX) showFace(active, "down");
    let nearest;
    let distance = Infinity;
    const stages = stageObserver ? visibleStages : [active.before?.down.nav, active.down.nav].filter(Boolean);
    for (const stage of stages) {
      const point = owners.get(stage);
      // Returning uses the previous article in its normal layout. Moving a whole article
      // above the viewport can perturb scroll anchoring and the browser's visibility estimates.
      if (stage.dataset.readerDirection !== "down" || !stage.hasAttribute("data-reader-branch")
        || !point?.next || staged?.point === point || switching?.point === point) continue;
      const { top, bottom } = stage.getBoundingClientRect();
      const offset = Math.abs((top + bottom - innerHeight) / 2);
      if (top < innerHeight && bottom > 0 && offset < distance) {
        distance = offset;
        nearest = { point, top, bottom };
      }
    }
    if (nearest) {
      const { point, top, bottom } = nearest;
      sheets.paint(point.down, point.next.article.element, top, bottom);
    } else {
      sheets.paint(null);
    }
    onViewportChange?.();
    const last = points.at(-1);
    const bounds = last.down.nav.hidden ? layoutBox(last.article.element) : last.down.nav.getBoundingClientRect();
    const edgeTop = last.down.nav.hidden ? bounds.bottom : bounds.top;
    if (edgeTop <= window.innerHeight + LOAD_AHEAD_PX) {
      if (last.plan?.primary && staged?.point !== last && switching?.point !== last) void extend(last, last.plan.primary);
      else if (!last.plan) last.down.setStatus("loading");
    }
    if (start && upward) {
      const top = start.nav.getBoundingClientRect().top;
      if (top >= -LOAD_AHEAD_PX && top <= window.innerHeight) void prepend();
    }
  }

  function visibleArticles() {
    let index = points.indexOf(active);
    while (index > 0 && layoutBox(points[index - 1].article.element).bottom > 0) index--;
    const visible = [];
    for (; index < points.length; index++) {
      const { article } = points[index];
      const { top, bottom } = layoutBox(article.element);
      if (top >= window.innerHeight) break;
      if (bottom > 0 && !article.element.previousElementSibling?.hasAttribute("data-reader-awaiting")) {
        visible.push({ article, top });
      }
    }
    return visible;
  }

  function followMounted(kind, key) {
    const index = points.indexOf(active);
    let nearest;
    let distance = Infinity;
    points.forEach((point, position) => {
      if (point.candidate.kind === kind && point.candidate.key === key && Math.abs(index - position) < distance) {
        nearest = point;
        distance = Math.abs(index - position);
      }
    });
    if (nearest) {
      cancelChoice();
      goTo(nearest);
    }
    return Boolean(nearest);
  }

  function onScroll() {
    if (window.scrollY !== lastScrollY) {
      upward = window.scrollY < lastScrollY;
      lastScrollY = window.scrollY;
      if (upward) lastReverseY = lastScrollY;
    }
    schedule();
  }

  function onWheel(event) {
    if (event.deltaY < 0 && !event.ctrlKey && !event.defaultPrevented) {
      upward = true;
      schedule();
    }
  }

  function onTouchStart(event) {
    touchY = event.touches.length === 1 ? event.touches[0].clientY : null;
  }

  function onTouchMove(event) {
    if (touchY !== null && event.touches.length === 1 && event.touches[0].clientY - touchY > 12) {
      upward = true;
      schedule();
    }
  }

  function onKeyDown(event) {
    if (["ArrowUp", "PageUp", "Home"].includes(event.key) && !event.defaultPrevented
      && !event.target.closest?.("input, textarea, select, [contenteditable], dialog[open]")) {
      upward = true;
      schedule();
    }
  }

  function followFragment(event) {
    const link = event.target.closest("a[data-reader-fragment]");
    if (!link || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = document.getElementById(link.dataset.readerFragment);
    if (!target) return;
    event.preventDefault();
    target.scrollIntoView();
  }

  const events = new AbortController();
  const { signal } = events;
  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
  resize?.observe(stream);
  stream.addEventListener("click", followFragment, { signal });
  motion.addEventListener?.("change", schedule, { signal });
  window.addEventListener("popstate", restoreHistory, { signal });
  window.addEventListener("scroll", onScroll, { passive: true, signal });
  window.addEventListener("resize", schedule, { signal });
  document.addEventListener("visibilitychange", schedule, { signal });
  window.addEventListener("pageshow", schedule, { signal });
  if (start) {
    window.addEventListener("wheel", onWheel, { passive: true, signal });
    window.addEventListener("touchstart", onTouchStart, { passive: true, signal });
    window.addEventListener("touchmove", onTouchMove, { passive: true, signal });
    window.addEventListener("keydown", onKeyDown, { signal });
  }
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) return;
    disposed = true;
    events.abort();
    cache.clear();
    cancelAnimationFrame(frame);
    resize?.disconnect();
    stageObserver?.disconnect?.();
    visibleStages.clear();
    sheets.reset();
    onDispose?.();
  }, { signal });
  history.scrollRestoration = "manual";
  mount(initial, first);
  writeHistory(initial);
  updateStart();
  updateBoundary();
  onActive?.(first);
  schedule();
  return { visibleArticles, followMounted };
}

const ID_REFERENCES = [
  "aria-activedescendant", "aria-controls", "aria-describedby", "aria-details",
  "aria-errormessage", "aria-flowto", "aria-labelledby", "aria-owns",
  "for", "form", "headers", "list",
];
const URL_ATTRIBUTES = ["href", "src", "poster", "action", "formaction"];

function absoluteSrcset(value, url) {
  // Source sets in the published articles use local files, optionally with width descriptors.
  return value.split(",").map((entry) => {
    const [src, descriptor] = entry.trim().split(/\s+/, 2);
    return src && [new URL(src, url).href, descriptor].filter(Boolean).join(" ");
  }).filter(Boolean).join(", ");
}

export function preserveDocumentLinks(url) {
  for (const node of document.querySelectorAll(
    "a[href], link[rel=stylesheet][href], img[src], source[src], [srcset], video[poster], video[src], track[src], form[action]",
  )) {
    for (const name of URL_ATTRIBUTES) {
      const value = node.getAttribute(name);
      if (value && !value.startsWith("#")) node.setAttribute(name, new URL(value, url).href);
    }
    if (node.hasAttribute("srcset")) node.setAttribute("srcset", absoluteSrcset(node.getAttribute("srcset"), url));
  }
}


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
      if (name === "srcset") node.setAttribute(name, absoluteSrcset(node.getAttribute(name), url));
      if (URL_ATTRIBUTES.includes(name)) {
        const value = node.getAttribute(name);
        const target = new URL(value, url);
        const isLocalFragment = name === "href" && target.origin === url.origin
          && target.pathname === url.pathname && target.hash.length > 1;
        let localId;
        if (isLocalFragment) {
          try { localId = ids.get(decodeURIComponent(target.hash.slice(1))); } catch { /* Keep the original URL. */ }
        }
        if (localId) {
          node.setAttribute(name, `#${localId}`);
          if (node.matches("a")) {
            node.setAttribute(name, target.href);
            node.dataset.readerFragment = localId;
          }
        } else if (["http:", "https:", "mailto:", "tel:"].includes(target.protocol)) node.setAttribute(name, target.href);
        else node.removeAttribute(name);
      }
      if (name === "name" && node.matches("details, input[type='radio']")) {
        node.setAttribute(name, namespace + node.getAttribute(name));
      }
    }
  }
  return { element, title, source: parsed.content };
}
