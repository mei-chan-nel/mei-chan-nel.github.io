import { createSheetEdge, createSheetMotion, layoutBox } from "./reader-sheets.js?v=2026120205";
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
  let preservedY;
  let touchY = null;
  let prependPending = false;
  let prependFailed = false;
  let explicitRequest = 0;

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

  // Both approaches to one boundary share the same space and the same cached plan.
  function showFace(point, direction, force = false) {
    const edge = point.down;
    if (!point.plan || (!force && edge.nav.dataset.readerDirection === direction)) return;
    if (direction === "up" && !point.next) return;
    edge.face(direction);
    edge.nav.style.removeProperty("--reader-progress");
    edge.nav.style.removeProperty("--reader-blend");
    if (direction === "down") {
      const { options, primary } = point.plan;
      edge.render(options, primary, (candidate, link) => void extend(point, candidate, true, link));
      edge.select(point.next?.candidate ?? primary);
      return;
    }
    const next = point.next;
    const options = next.origin ? route.returnChoices(next, point.plan.options) : [point.candidate];
    edge.render(options, point.candidate, (candidate, link) => {
      if (candidate.url === point.candidate.url) {
        explicitRequest++;
        goTo(point, link.getBoundingClientRect());
      } else {
        void extend(point, candidate, true, link);
      }
    });
  }

  function updateStart() {
    if (!start) return;
    const candidate = previous(points[0].candidate);
    start.render(candidate ? [candidate] : [], candidate, () => void prepend(true));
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

  function activate(point) {
    if (active === point) return;
    active = point;
    if (point.before?.next === point) showFace(point.before, "up");
    if (!upward) showFace(point, "down");
    const { article } = point;
    document.title = article.title;
    if (location.href !== article.url) {
      history.scrollRestoration = "manual";
      history.replaceState(history.state, "", article.url);
    }
    onActive?.(article);
  }

  function goTo(point, from) {
    if (!point.article) return;
    sheets.finishArrival();
    sheets.reset();
    const { element } = point.article;
    const heading = element.querySelector("h1, h2") ?? element;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    const distant = Math.abs(layoutBox(element).top) > window.innerHeight * 1.5;
    element.scrollIntoView({ block: "start", behavior: from || distant || motion.matches ? "instant" : "smooth" });
    if (from) {
      activate(point);
      sheets.reveal(element, from);
    }
    schedule();
  }

  async function extend(point, candidate, explicit, link, retry = false) {
    if (!point.article || (!explicit && (point.next || point.pending || (point.failed && !retry)))) return;
    const control = point.down;
    const request = explicit ? ++explicitRequest : null;
    const pending = {};
    point.pending = pending;
    point.failed = false;
    const stillCurrent = () => !disposed && point.article && point.pending === pending
      && (!explicit || request === explicitRequest);
    if (link) link.dataset.readerEngaged = "";
    let timer;
    try {
      const { primary } = await route.choices(point);
      if (!stillCurrent()) return;
      candidate ??= primary;
      if (!candidate) return;
      if (point.next?.candidate.url === candidate.url) {
        if (explicit) {
          goTo(point.next, link?.getBoundingClientRect());
        }
        return;
      }
      timer = setTimeout(() => {
        if (stillCurrent()) control.setStatus("loading");
      }, 250);
      const html = await load(candidate, retry).html;
      if (!stillCurrent()) return;
      const added = prepare(html, candidate, `reader-${++sequence}-`);
      const next = route.child(point, candidate, primary);
      const from = link?.getBoundingClientRect();
      withoutScrollAnchor(() => {
        sheets.reset();
        const after = points.indexOf(point) + 1;
        for (const removed of points.splice(after)) unmount(removed);
        points.push(next);
        point.next = next;
        point.down.nav.after(added.element);
        mount(next, added);
        updateBoundary();
        showFace(point, "down", true);
        if (explicit) {
          if (!active.article) activate(next);
          goTo(next, from);
        }
      });
    } catch {
      if (!stillCurrent()) return;
      point.failed = true;
      control.setStatus("error", () => void extend(point, candidate, explicit, link, true));
    } finally {
      clearTimeout(timer);
      if (point.pending === pending) {
        point.pending = null;
        if (link) delete link.dataset.readerEngaged;
        if (!point.failed) control.setStatus(null);
      }
      schedule();
    }
  }

  async function prepend(explicit, retry = false) {
    if (prependPending || !start || (prependFailed && !explicit && !retry)) return;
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
        preservedY = lastScrollY = window.scrollY;
      });
      prependFailed = false;
      if (explicit) goTo(newHead);
    } catch {
      prependFailed = true;
      start.setStatus("error", () => void prepend(explicit, true));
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
    const readingLine = window.innerHeight * .35;
    const line = readingLine + (layoutBox(active.article.element).top > readingLine + ACTIVE_MARGIN_PX
      ? ACTIVE_MARGIN_PX : -ACTIVE_MARGIN_PX);
    // Browsers can round prepend compensation by one CSS pixel on the next frame.
    if (preservedY !== undefined && Math.abs(window.scrollY - preservedY) > 2) preservedY = undefined;
    if (preservedY === undefined) {
      let low = 0;
      let high = points.length - 1;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (layoutBox(points[middle].article.element).top <= line) low = middle;
        else high = middle - 1;
      }
      activate(points[low]);
    }
    if (!upward && active.down.nav.getBoundingClientRect().top > readingLine) showFace(active, "down");
    let nearest;
    let distance = Infinity;
    const stages = stageObserver ? visibleStages : [active.before?.down.nav, active.down.nav].filter(Boolean);
    for (const stage of stages) {
      const point = owners.get(stage);
      if (!point?.next || stage.dataset.readerCount < 2) continue;
      const { top, bottom } = stage.getBoundingClientRect();
      const offset = Math.abs((top + bottom - innerHeight) / 2);
      if (top < innerHeight && bottom > 0 && offset < distance) {
        distance = offset;
        nearest = { point, top, bottom };
      }
    }
    if (nearest) {
      const { point, top, bottom } = nearest;
      const up = point.down.nav.dataset.readerDirection === "up";
      sheets.paint(point.down, (up ? point : point.next).article.element, top, bottom);
    } else {
      sheets.paint(null);
    }
    onViewportChange?.();
    const last = points.at(-1);
    const bounds = last.down.nav.hidden ? layoutBox(last.article.element) : last.down.nav.getBoundingClientRect();
    const edgeTop = last.down.nav.hidden ? bounds.bottom : bounds.top;
    if (edgeTop <= window.innerHeight + LOAD_AHEAD_PX) {
      if (last.plan?.primary) void extend(last, last.plan.primary, false);
      else if (!last.plan) last.down.setStatus("loading");
    }
    if (start && upward) {
      const top = start.nav.getBoundingClientRect().top;
      if (top >= -LOAD_AHEAD_PX && top <= window.innerHeight) void prepend(false);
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
      if (bottom > 0) visible.push({ article, top });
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
      explicitRequest++;
      goTo(nearest);
    }
    return Boolean(nearest);
  }

  function onScroll() {
    if (window.scrollY !== lastScrollY) {
      upward = window.scrollY < lastScrollY;
      lastScrollY = window.scrollY;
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
  motion.addEventListener?.("change", () => { sheets.finishArrival(); schedule(); }, { signal });
  for (const type of ["wheel", "pointerdown", "keydown"]) {
    window.addEventListener(type, sheets.finishArrival, { passive: true, signal });
  }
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
    sheets.finishArrival();
    sheets.reset();
    onDispose?.();
  }, { signal });
  mount(initial, first);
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
