import { createReadingRoute } from "./reading-route.js";

const LOAD_AHEAD_PX = 450;
const ACTIVE_MARGIN_PX = 20;
const CACHE_SIZE = 12;
const TYPES = { term: "用語解説", lecture: "講義ノート", lab: "ラボ" };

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
    if (url.origin !== location.origin) return Promise.reject(new Error("Expected a same-origin article"));
    const key = url.pathname + url.search;
    let pending = retry ? null : cache.get(key);
    if (!pending) {
      pending = fetch(url, { mode: "same-origin", priority: "low", signal: AbortSignal.timeout(10000) })
        .then((response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.text();
        });
    }
    cache.delete(key);
    cache.set(key, pending);
    if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
    return pending;
  }

  function preload(options) {
    for (const candidate of options) void load(candidate).catch(() => {});
  }

  function schedule() {
    if (!frame && !disposed && !document.hidden) frame = requestAnimationFrame(update);
  }

  function edge(direction) {
    const nav = document.createElement("nav");
    nav.className = "atlas-reader-edge";
    nav.dataset.readerDirection = direction;
    const label = direction === "up" ? "前の教材" : "次の教材";
    nav.setAttribute("aria-label", label);
    const heading = document.createElement("p");
    heading.className = "atlas-reader-edge-label";
    heading.textContent = label;
    const cards = document.createElement("div");
    cards.className = "atlas-reader-choices";
    const status = document.createElement("p");
    status.className = "atlas-reader-status";
    status.setAttribute("role", "status");
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "再試行";
    retry.hidden = true;
    let retryAction;
    retry.addEventListener("click", () => retryAction?.());
    nav.append(heading, cards, status, retry);
    nav.hidden = true;

    function setStatus(state, action) {
      const message = state === "error" ? "教材を読み込めませんでした。"
        : state === "loading" ? "教材を読み込んでいます…" : "";
      if (status.textContent !== message) status.textContent = message;
      retry.hidden = state !== "error";
      retryAction = action;
      nav.hidden = !cards.childElementCount && !message;
    }

    function render(options, primary, choose) {
      cards.replaceChildren(...options.map((option) => {
        const link = document.createElement("a");
        link.href = option.url;
        link.dataset.readerKind = option.kind;
        link.dataset.readerCandidate = "";
        const badge = document.createElement("span");
        badge.className = "atlas-reader-choice-type";
        badge.textContent = TYPES[option.kind];
        if (option === primary) {
          link.dataset.readerDefault = "";
          badge.textContent += " · 既定";
        }
        const name = document.createElement("strong");
        name.textContent = option.label;
        link.append(badge, name);
        link.addEventListener("click", (event) => {
          if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          choose(option);
        });
        return link;
      }));
      setStatus(null);
    }

    function select(candidate) {
      for (const link of cards.children) {
        if (candidate && link.href === candidate.url) link.setAttribute("aria-current", "true");
        else link.removeAttribute("aria-current");
      }
    }

    return { nav, render, setStatus, select };
  }

  const start = previous(first) ? edge("up") : null;
  if (start) {
    start.nav.dataset.lectureEdge = "previous";
    first.element.before(start.nav);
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
    point.down = edge("down");
    element.after(point.down.nav);
    if (article.kind === "term") point.down.nav.classList.add("term-reading-status");
    onMount?.(article);
    const { alternatives, lab } = route.relations(point);
    preload((point.origin ? [lab] : alternatives).filter(Boolean));

    const render = ({ primary, options }) => {
      if (point.article !== article || disposed) return;
      point.down.render(options, primary, (candidate) => void extend(point, candidate, true));
      point.down.select(point.next?.candidate);
      preload(options);
      schedule();
    };
    if (point.plan) render(point.plan);
    else void route.choices(point).then((plan) => {
      point.plan = plan;
      render(plan);
    });

    if (point.origin) {
      point.up = edge("up");
      element.before(point.up.nav);
      void route.returnChoices(point).then((options) => {
        if (point.article !== article || disposed) return;
        point.up.render(options, options[0], (candidate) => {
          if (candidate === point.origin.candidate) {
            explicitRequest++;
            goTo(point.origin);
          }
          else void extend(point.origin, candidate, true, point.up);
        });
        preload(options);
      });
    }
  }

  function updateBoundary() {
    stream.querySelector('[data-lecture-edge="next"]')?.removeAttribute("data-lecture-edge");
    points.at(-1).down.nav.dataset.lectureEdge = "next";
  }

  function unmount(point) {
    onUnmount?.(point.article);
    point.article.element.remove();
    point.down.nav.remove();
    point.up?.nav.remove();
    point.article = point.down = point.up = null;
    point.next = null;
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
    const { article } = point;
    document.title = article.title;
    if (location.href !== article.url) {
      history.scrollRestoration = "manual";
      history.replaceState(history.state, "", article.url);
    }
    onActive?.(article);
  }

  function goTo(point) {
    if (!point.article) return;
    const { element } = point.article;
    const heading = element.querySelector("h1, h2") ?? element;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    const distant = Math.abs(element.getBoundingClientRect().top) > window.innerHeight * 1.5;
    element.scrollIntoView({ block: "start", behavior: distant || motion.matches ? "instant" : "smooth" });
    schedule();
  }

  async function extend(point, candidate, explicit, control = point.down, retry = false) {
    if (!point.article || (!explicit && (point.next || point.pending || (point.failed && !retry)))) return;
    const request = explicit ? ++explicitRequest : null;
    const pending = {};
    point.pending = pending;
    point.failed = false;
    const stillCurrent = () => !disposed && point.article && point.pending === pending
      && (!explicit || request === explicitRequest);
    let timer;
    try {
      const { primary } = await route.choices(point);
      if (!stillCurrent()) return;
      candidate ??= primary;
      if (!candidate) return;
      if (point.next?.candidate.url === candidate.url) {
        if (explicit) goTo(point.next);
        return;
      }
      timer = setTimeout(() => {
        if (stillCurrent()) control.setStatus("loading");
      }, 250);
      const html = await load(candidate, retry);
      if (!stillCurrent()) return;
      const added = prepare(html, candidate, `reader-${++sequence}-`);
      const next = route.child(point, candidate, primary);
      withoutScrollAnchor(() => {
        const after = points.indexOf(point) + 1;
        for (const removed of points.splice(after)) unmount(removed);
        points.push(next);
        point.next = next;
        point.down.nav.after(added.element);
        mount(next, added);
        updateBoundary();
        point.down.select(candidate);
        if (explicit) {
          if (!active.article) activate(next);
          goTo(next);
        }
      });
    } catch {
      if (!stillCurrent()) return;
      point.failed = true;
      control.setStatus("error", () => void extend(point, candidate, explicit, control, true));
    } finally {
      clearTimeout(timer);
      if (point.pending === pending) {
        point.pending = null;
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
      const html = await load(candidate, retry);
      if (disposed) return;
      const extra = prepare(html, candidate, `reader-${++sequence}-`);
      const newHead = route.predecessor(firstPoint);
      newHead.article = extra;
      newHead.plan = await route.choices(newHead);
      if (disposed) return;
      withoutScrollAnchor(() => {
        const top = firstPoint.article.element.getBoundingClientRect().top;
        start.nav.after(extra.element);
        points.unshift(newHead);
        firstPoint.before = newHead;
        mount(newHead, extra);
        updateStart();
        const delta = firstPoint.article.element.getBoundingClientRect().top - top;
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
    const line = readingLine + (active.article.element.getBoundingClientRect().top > readingLine + ACTIVE_MARGIN_PX
      ? ACTIVE_MARGIN_PX : -ACTIVE_MARGIN_PX);
    if (window.scrollY !== preservedY) {
      let low = 0;
      let high = points.length - 1;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (points[middle].article.element.getBoundingClientRect().top <= line) low = middle;
        else high = middle - 1;
      }
      activate(points[low]);
    }
    onViewportChange?.();
    const last = points.at(-1);
    const bounds = last.down.nav.hidden ? last.article.element.getBoundingClientRect() : last.down.nav.getBoundingClientRect();
    const edgeTop = last.down.nav.hidden ? bounds.bottom : bounds.top;
    if (edgeTop <= window.innerHeight + LOAD_AHEAD_PX && last.plan?.primary) {
      void extend(last, last.plan.primary, false);
    }
    if (start && upward) {
      const top = start.nav.getBoundingClientRect().top;
      if (top >= -LOAD_AHEAD_PX && top <= window.innerHeight) void prepend(false);
    }
  }

  function visibleArticles() {
    let index = points.indexOf(active);
    while (index > 0 && points[index - 1].article.element.getBoundingClientRect().bottom > 0) index--;
    const visible = [];
    for (; index < points.length; index++) {
      const { article } = points[index];
      const { top, bottom } = article.element.getBoundingClientRect();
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
      preservedY = undefined;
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
