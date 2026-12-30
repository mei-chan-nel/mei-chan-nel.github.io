import { createSheetEdge, createSheetMotion, layoutBox } from "./reader-sheets.js?v=2026123001";
import { createReadingRoute } from "./reading-route.js?v=2026123001";

const LOAD_AHEAD_PX = 450;
const ACTIVE_MARGIN_PX = 20;
const CACHE_SIZE = 12;
const EDGE_VIEW_MS = 400;
const WHEEL_GAP_MS = 180;

export const MOCK_RETURN_SCROLL_KEY = "study-atlas:reader:v1:return-to-end";
const RETURN_SCROLL_MAX_AGE_MS = 5 * 60 * 1000;

export function consumeReturnToEnd(
  pathname = globalThis.location?.pathname,
  {
    storage = typeof sessionStorage === "undefined" ? null : sessionStorage,
    now = Date.now(),
  } = {},
) {
  if (!pathname || !storage) return false;
  try {
    const raw = storage.getItem(MOCK_RETURN_SCROLL_KEY);
    if (!raw) return false;
    storage.removeItem(MOCK_RETURN_SCROLL_KEY);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return false;
    if (parsed.pathname !== pathname) return false;
    if (typeof parsed.ts === "number" && now - parsed.ts > RETURN_SCROLL_MAX_AGE_MS) return false;
    return true;
  } catch {
    return false;
  }
}

function resolveMockHref(candidate, articleUrl) {
  try {
    const target = new URL(candidate.url, location.origin);
    const current = new URL(articleUrl || location.href, location.origin);
    if (current.origin === location.origin && /^\/(archive|LectureNote|terms)\//.test(current.pathname)) {
      target.searchParams.set("return", current.pathname + current.search + current.hash);
    }
    return target.href;
  } catch {
    return candidate.url;
  }
}

export async function fetchReadingResource(url, { format = "text", timeout = 10000, priority = "low" } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { mode: "same-origin", priority, signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await (format === "json" ? response.json() : response.text());
  } finally {
    clearTimeout(timer);
  }
}

const PREWARM_CACHE_SIZE = 6;
const prewarmedSources = new Map();

export function prewarmReadingDocument(targetUrl) {
  let url;
  try {
    url = new URL(targetUrl, location.href);
  } catch {
    return null;
  }
  if (url.origin !== location.origin) return null;
  const key = url.pathname + url.search + url.hash;
  if (prewarmedSources.has(key)) return prewarmedSources.get(key);
  const source = fetchReadingResource(url, { priority: "low" }).then((html) => {
    const template = document.createElement("template");
    template.innerHTML = html;
    return template.content;
  });
  source.catch(() => {
    if (prewarmedSources.get(key) === source) prewarmedSources.delete(key);
  });
  prewarmedSources.set(key, source);
  if (prewarmedSources.size > PREWARM_CACHE_SIZE) {
    prewarmedSources.delete(prewarmedSources.keys().next().value);
  }
  return source;
}

export function startContentReader({
  first, stream, defaultNext, related, practice, mock, previous, prepare, preloadStyles, warmReaderFrame, onMount, onUnmount, onActive, onViewportChange, onReturnToOrigin, onDispose,
}) {
  const route = createReadingRoute({
    defaultNext: (point) => defaultNext(point, active.candidate),
    related, practice, mock,
    previous,
  });
  const initial = route.node({
    kind: first.kind, key: first.key, label: first.label, url: first.canonicalUrl,
    ...(first.field ? { field: first.field } : {}),
    ...(first.fieldLabel ? { fieldLabel: first.fieldLabel } : {}),
    ...(first.isAppSummary ? { isAppSummary: true, subtitle: first.subtitle, excerpt: first.excerpt } : {}),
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
  let lastWheel = -Infinity;
  let wheelTimer;
  let visibleEdge = null;
  let visibleSince = 0;
  let guarding = false;
  let stoppedAt = null;
  let prependPending = false;
  let prependFailed = false;
  let staged;
  let switching;
  let autoScrollFrame = 0;
  let preparingElement = null;
  let scrollToken = 0;
  let stopAutoScrollListeners = null;
  let pendingReturnToEnd = consumeReturnToEnd(location.pathname);
  let holdAutoExtend = pendingReturnToEnd;
  function scrollInitialToEnd() {
    if (disposed || !initial.down?.nav) return;
    const rect = initial.down.nav.getBoundingClientRect();
    const top = Math.max(0, Math.round(window.scrollY + rect.bottom - window.innerHeight + 24));
    window.scrollTo({ top, left: 0, behavior: "instant" });
    preservedY = lastScrollY = window.scrollY;
    upward = false;
  }
  const historySession = performance.timeOrigin;
  const historyPoints = new Map([[0, initial]]);
  initial.historyId = 0;

  function writeHistory(point, back = null, method = "replaceState", offset = null) {
    if (point.historyId === undefined) {
      point.historyId = historyPoints.size;
      historyPoints.set(point.historyId, point);
    }
    const readerState = { session: historySession, point: point.historyId, back };
    if (typeof offset === "number" && Number.isFinite(offset)) readerState.offset = offset;
    history[method]({
      ...history.state,
      atlasReader: readerState,
    }, "", point.article.url);
  }

  function load(candidate, retry = false, priority = "low") {
    const url = new URL(candidate.url);
    if (url.origin !== location.origin) return { source: Promise.reject(new Error("Expected a same-origin article")) };
    // App previews and direct mock-exam links use local metadata only.
    if (candidate.kind === "app" || candidate.kind === "mock") {
      return { source: Promise.resolve(null), take: () => (candidate.kind === "app" ? prepare(null, candidate) : null) };
    }
    const key = url.pathname + url.search + url.hash;
    let pending = retry ? null : cache.get(key);
    if (!pending) {
      const source = (!retry && prewarmedSources.get(key)) || fetchReadingResource(url, { priority }).then((html) => {
        const template = document.createElement("template");
        template.innerHTML = html;
        return template.content;
      });
      const resource = {};
      const makeArticle = (root) => prepare(root, candidate, `reader-${++sequence}-`);
      let prepared;
      let taken = false;
      resource.source = source;
      resource.take = (root) => {
        taken = true;
        const article = prepared ?? makeArticle(root);
        prepared = null;
        return article;
      };
      void source.then((root) => {
        const warm = () => {
          if (!taken && !disposed && cache.get(key) === resource) {
            try { prepared = makeArticle(root); } catch { /* Report invalid content if the reader opens it. */ }
          }
        };
        if (window.requestIdleCallback) window.requestIdleCallback(warm);
        else setTimeout(warm, 0);
      }).catch(() => {});
      preloadStyles?.(candidate);
      pending = resource;
    }
    cache.delete(key);
    cache.set(key, pending);
    if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
    return pending;
  }

  function preload(options) {
    for (const candidate of options) void load(candidate).source.catch(() => {});
  }

  function schedule() {
    if (!frame && !disposed && !document.hidden) frame = requestAnimationFrame(update);
  }

  const start = previous(first) ? createSheetEdge("up", load) : null;
  if (start) {
    start.nav.dataset.lectureEdge = "previous";
    first.element.before(start.nav);
  }

  function stopAutoScroll(reschedule = false) {
    releaseBoundary();
    scrollToken += 1;
    if (autoScrollFrame) {
      cancelAnimationFrame(autoScrollFrame);
      autoScrollFrame = 0;
    }
    if (preparingElement) {
      preparingElement.removeAttribute("data-reader-preparing");
      preparingElement = null;
    }
    stopAutoScrollListeners?.abort();
    stopAutoScrollListeners = null;
    if (reschedule) schedule();
  }

  async function scrollAcrossEdge(point, { revealCards = false } = {}) {
    const nextElement = point.next?.article?.element;
    if (!nextElement) return;
    stopAutoScroll();
    const token = scrollToken;

    const targetTop = () => Math.max(0, window.scrollY + layoutBox(nextElement).top - 12);
    if (motion.matches) {
      if (targetTop() > window.scrollY + 2 || revealCards) {
        window.scrollTo({ top: targetTop(), behavior: "instant" });
        lastScrollY = window.scrollY;
        upward = false;
      }
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      if (point.next?.candidate?.isAppSummary && point.next !== initial) {
        completeReturnToOrigin(point.next);
        const heading = initial.article.element.querySelector("h1, h2") ?? initial.article.element;
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
        return;
      }
      update();
      const heading = nextElement.querySelector("h1, h2") ?? nextElement;
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      return;
    }

    const interrupt = new AbortController();
    stopAutoScrollListeners = interrupt;
    const cancelByUser = () => stopAutoScroll(true);
    for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) {
      window.addEventListener(type, cancelByUser, { passive: true, capture: true, signal: interrupt.signal });
    }

    preparingElement = nextElement;
    nextElement.dataset.readerPreparing = "";
    const stylesReady = point.next.article.stylesReady;
    if (stylesReady) {
      await Promise.race([stylesReady, new Promise((resolve) => setTimeout(resolve, 250))]);
    }
    await new Promise((resolve) => requestAnimationFrame(resolve));
    if (token !== scrollToken || disposed || point.next?.article?.element !== nextElement) return;

    const startY = window.scrollY;
    let expectedY = startY;
    const initialGoal = targetTop();
    const distance = initialGoal - startY;
    if (distance <= 2) {
      stopAutoScroll();
      if (point.next?.candidate?.isAppSummary && point.next !== initial) {
        completeReturnToOrigin(point.next);
        return;
      }
      update();
      return;
    }

    const revealTop = () => point.down?.nav
      ? Math.max(startY, window.scrollY + point.down.nav.getBoundingClientRect().top - window.innerHeight * 0.58)
      : startY;
    const initialReveal = revealCards ? revealTop() : startY;
    const needApproach = revealCards && initialReveal > startY + 24;
    const approachDuration = needApproach ? Math.min(560, Math.max(260, (initialReveal - startY) * 0.28)) : 0;
    const pauseDuration = needApproach ? 120 : 0;
    const morphDuration = needApproach
      ? Math.min(860, Math.max(580, Math.max(1, initialGoal - initialReveal) * 0.85))
      : nextElement.classList.contains("atlas-reader-frame")
        ? Math.min(520, Math.max(360, distance * 0.55))
        : Math.min(860, Math.max(520, distance * 0.78));
    const totalDuration = approachDuration + pauseDuration + morphDuration;
    const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
    const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    let prevTime = null;
    let elapsed = 0;

    const step = (now) => {
      if (token !== scrollToken || disposed || point.next?.article?.element !== nextElement) {
        stopAutoScroll();
        return;
      }
      if (Math.abs(window.scrollY - expectedY) > 4) {
        stopAutoScroll(true);
        return;
      }
      if (prevTime === null) prevTime = now;
      elapsed += Math.min(32, Math.max(0, now - prevTime));
      prevTime = now;

      const goal = targetTop();
      let currentY;
      if (needApproach) {
        const currentReveal = Math.min(goal, revealTop());
        const beat = Math.min(14, Math.max(0, (goal - currentReveal) * 0.04));
        if (elapsed < approachDuration) {
          const p = Math.min(1, elapsed / approachDuration);
          currentY = startY + (currentReveal - startY) * easeOutCubic(p);
        } else if (elapsed < approachDuration + pauseDuration) {
          const p = Math.min(1, (elapsed - approachDuration) / pauseDuration);
          currentY = currentReveal + beat * p;
        } else {
          const morphStart = currentReveal + beat;
          const p = Math.min(1, (elapsed - approachDuration - pauseDuration) / morphDuration);
          currentY = morphStart + (goal - morphStart) * easeInOutCubic(p);
        }
      } else {
        const p = Math.min(1, elapsed / morphDuration);
        currentY = startY + (goal - startY) * easeInOutCubic(p);
      }
      window.scrollTo({ top: currentY, behavior: "instant" });
      expectedY = window.scrollY;
      lastScrollY = expectedY;
      upward = false;
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      paintBoundary();
      const stillExpanding = elapsed >= totalDuration
        && (nextElement.hasAttribute("aria-busy") || point.next?.pending)
        && layoutBox(nextElement).top > window.innerHeight * 0.35
        && elapsed < 2500;
      if (elapsed < totalDuration || stillExpanding) {
        autoScrollFrame = requestAnimationFrame(step);
      } else {
        stopAutoScroll();
        window.scrollTo({ top: targetTop(), behavior: "instant" });
        lastScrollY = window.scrollY;
        upward = false;
        if (frame) {
          cancelAnimationFrame(frame);
          frame = 0;
        }
        if (point.next?.candidate?.isAppSummary && point.next !== initial) {
          completeReturnToOrigin(point.next);
          const heading = initial.article.element.querySelector("h1, h2") ?? initial.article.element;
          heading.tabIndex = -1;
          heading.focus({ preventScroll: true });
          return;
        }
        update();
        const heading = nextElement.querySelector("h1, h2") ?? nextElement;
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    };
    autoScrollFrame = requestAnimationFrame(step);
  }

  function completeReturnToOrigin(returnPoint, { offset = null } = {}) {
    if (disposed || !initial.candidate.isAppSummary || !initial.article) return;
    const preservedOffset = offset ?? (returnPoint?.article?.element
      ? Math.max(0, -layoutBox(returnPoint.article.element).top)
      : 0);
    withoutScrollAnchor(() => {
      stopAutoScroll();
      sheets.reset();
      for (const removed of points.splice(1)) unmount(removed);
      initial.next = null;
      initial.children.clear();
      initial.initialNext = null;
      initial.plan = { primary: null, options: [] };
      if (initial.down) {
        initial.down.nav.removeAttribute("data-reader-preview");
        initial.down.render([], null, () => {});
        initial.down.setStatus(null);
      }
      active = initial;
      document.title = initial.article.title;
      writeHistory(initial, null, "replaceState");
      onActive?.(initial.article);
      onReturnToOrigin?.();
      const targetY = Math.max(0, window.scrollY + layoutBox(initial.article.element).top + preservedOffset);
      window.scrollTo({ top: targetY, behavior: "instant" });
      preservedY = lastScrollY = window.scrollY;
      upward = false;
    });
    schedule();
  }

  function handleChoice(point, candidate, open = false) {
    if (!point.article || disposed) return;
    holdAutoExtend = false;
    if (candidate.kind === "mock") {
      location.assign(resolveMockHref(candidate, point.article.url));
      return;
    }
    const selected = staged?.point === point
      ? staged.candidate
      : switching?.point === point
        ? switching.candidate
        : (point.next?.candidate ?? point.plan?.primary);
    if (!open && selected?.url !== candidate.url) {
      stopAutoScroll();
      if (staged?.point !== point || switching) cancelChoice();
      const reusable = point.next && !point.next.returnToOrigin ? point.next.candidate : null;
      const mounted = reusable ?? (point.next ? null : point.plan?.primary);
      staged = mounted?.url === candidate.url ? null : { point, candidate, y: window.scrollY };
      if (staged && (candidate.kind === "app" || candidate.kind === "lab")) {
        warmReaderFrame?.(candidate, load(candidate).source);
      }
      point.down.select(candidate);
      point.down.nav.toggleAttribute("data-reader-awaiting", Boolean(staged));
      paintBoundary();
      schedule();
      return;
    }

    if (switching?.point === point && switching?.candidate.url === candidate.url) {
      switching.autoScroll = true;
      return;
    }
    stopAutoScroll();
    point.returnOffset = null;
    if (point.next?.candidate.url === candidate.url && !point.next.returnToOrigin) {
      staged = null;
      cancelChoice();
      point.down.select(candidate);
      scrollAcrossEdge(point);
      return;
    }
    staged = null;
    cancelChoice();
    point.down.select(candidate);
    point.down.nav.setAttribute("data-reader-awaiting", "");
    const choice = { point, candidate, y: window.scrollY, autoScroll: true };
    switching = choice;
    void extend(point, candidate, choice).then((mounted) => {
      if (mounted && choice.autoScroll && !disposed && point.next?.candidate.url === candidate.url) {
        scrollAcrossEdge(point);
      }
    });
  }

  function renderChoices(point) {
    const edge = point.down;
    const { options, primary } = point.plan;
    edge.nav.toggleAttribute("data-reader-awaiting", staged?.point === point || switching?.point === point);
    edge.render(options, primary, (candidate) => handleChoice(point, candidate), {
      resolveHref: (option) => option.kind === "mock" ? resolveMockHref(option, point.article?.url) : option.url,
      onWarm: (option) => warmReaderFrame?.(option),
    });
    edge.select(staged?.point === point ? staged.candidate : switching?.point === point ? switching.candidate : (point.next?.candidate ?? primary));
    if (primary?.kind === "mock") warmReaderFrame?.(primary);
  }

  function updateStart() {
    if (!start) return;
    const candidate = previous(points[0].candidate);
    start.setStatus(null);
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
    if (article.kind === "app" && !article.isAppSummary && point.origin) {
      article.continuation = point.origin.plan.primary;
      // Keep the original candidate URL as the identity of this branch. Only
      // the mounted article and its history entry follow subsequent draws.
      article.onRetry = (ids) => {
        const url = new URL(article.url);
        url.searchParams.set("challenge", ids.join(","));
        article.url = url.href;
        if (active === point) writeHistory(point, history.state?.atlasReader?.back);
      };
      article.continueReading = () => {
        if (article.continuation) handleChoice(point, article.continuation, true);
      };
    }
    onMount?.(article);

    const render = (plan) => {
      if (point.article !== article || disposed) return;
      point.plan = plan;
      // Keep this boundary in flow so returning retraces the same animation.
      point.down.nav.toggleAttribute("data-reader-preview", plan.options.length > 0);
      if (plan.primary) void load(plan.primary, false, "auto").source.catch(() => {});
      renderChoices(point);
      if (point === initial && pendingReturnToEnd) {
        pendingReturnToEnd = false;
        scrollInitialToEnd();
        requestAnimationFrame(() => {
          if (holdAutoExtend) scrollInitialToEnd();
        });
        document.fonts?.ready?.then(() => {
          if (holdAutoExtend) scrollInitialToEnd();
        }).catch(() => {});
        article.stylesReady?.then?.(() => {
          if (holdAutoExtend) scrollInitialToEnd();
        }).catch(() => {});
      }
      schedule();
    };
    if (article.kind === "video") {
      article.openedQuestions = [];
      article.onAnswerOpen = (event) => {
        const panel = event.target;
        if (!panel.open || !panel.matches("details.video-answer-panel")) return;
        const number = Number(panel.closest(".video-question-card").id.split("q-").pop());
        article.openedQuestions = article.openedQuestions.filter((n) => n !== number);
        article.openedQuestions.push(number);
        // Do not overwrite a branch already selected by the reader.
        if (point.next?.origin || staged?.point === point || switching?.point === point) return;
        void route.refresh(point).then(render);
      };
      element.addEventListener("toggle", article.onAnswerOpen, true);
    }
    if (point.plan) render(point.plan);
    else void route.choices(point).then(render);
  }

  function updateBoundary() {
    stream.querySelector('[data-lecture-edge="next"]')?.removeAttribute("data-lecture-edge");
    points.at(-1).down.nav.dataset.lectureEdge = "next";
  }

  function unmount(point) {
    if (point.article.onAnswerOpen) {
      point.article.element.removeEventListener("toggle", point.article.onAnswerOpen, true);
    }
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
      const sourceOffset = source.returnOffset ?? (source === active && current?.point === source.historyId && typeof current?.offset === "number"
        ? current.offset
        : null);
      source.returnOffset = null;
      writeHistory(source, current?.back, "replaceState", sourceOffset);
      writeHistory(point, source.historyId, "pushState");
    } else {
      const offset = fromHistory ? current?.offset ?? null : null;
      writeHistory(point, current?.back, "replaceState", offset);
    }
    active = point;
    document.title = point.article.title;
    onActive?.(point.article);
  }

  function highlightReturnTrigger(trigger) {
    if (!trigger?.isConnected) return;
    trigger.classList.remove("is-return-highlight");
    void trigger.offsetWidth;
    trigger.classList.add("is-return-highlight");
    setTimeout(() => trigger.classList.remove("is-return-highlight"), 1600);
  }

  function scrollToPointOffset(point, offset, trigger = null, fromHistory = false) {
    if (!point?.article) return;
    stopAutoScroll();
    sheets.reset();
    const { element } = point.article;
    const targetY = Math.max(0, window.scrollY + layoutBox(element).top + offset);
    window.scrollTo({ top: targetY, behavior: "instant" });
    lastScrollY = window.scrollY;
    upward = false;
    preservedY = window.scrollY;
    activate(point, fromHistory);
    if (trigger?.isConnected) {
      trigger.focus({ preventScroll: true });
      highlightReturnTrigger(trigger);
    }
    schedule();
  }

  function goTo(point, behavior, fromHistory) {
    if (!point.article) return;
    stopAutoScroll();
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
    const waiting = staged;
    staged = null;
    const pending = switching;
    switching = null;
    for (const point of new Set([waiting?.point, pending?.point])) {
      if (point?.article) {
        point.down.nav.removeAttribute("data-reader-awaiting");
        point.down.select(point.next?.candidate ?? point.plan.primary);
      }
    }
  }

  function restoreHistory(event) {
    const saved = event.state?.atlasReader;
    if (saved?.session !== historySession) return;
    let point = historyPoints.get(saved.point);
    while (point && !point.article) point = point.before;
    if (!point) return;
    cancelChoice();
    const override = point.overrideRestore;
    point.overrideRestore = null;
    if (override && typeof override.offset === "number") {
      scrollToPointOffset(point, override.offset, override.trigger, true);
      return;
    }
    if (point === initial && initial.candidate.isAppSummary && points.length > 1) {
      completeReturnToOrigin(null, { offset: typeof saved.offset === "number" && Number.isFinite(saved.offset) ? saved.offset : 0 });
      return;
    }
    if (typeof saved.offset === "number" && Number.isFinite(saved.offset)) {
      scrollToPointOffset(point, saved.offset, point.lastReturnTrigger, true);
      return;
    }
    goTo(point, "instant", true);
  }

  async function extend(point, candidate, chosen = null, retry = false) {
    if (!point.article || candidate?.kind === "mock" || (!chosen && (point.next || point.pending || (point.failed && !retry)))) return false;
    const control = point.down;
    const pending = {};
    point.pending = pending;
    point.failed = false;
    const returnToOrigin = Boolean(chosen?.returnToOrigin);
    const stillCurrent = () => !disposed && point.article && point.pending === pending
      && (!chosen || switching === chosen);
    let timer;
    try {
      const { primary } = await route.choices(point);
      if (!stillCurrent() || (point.next?.candidate.url === candidate.url && Boolean(point.next.returnToOrigin) === returnToOrigin)) {
        return false;
      }
      timer = setTimeout(() => {
        if (stillCurrent()) control.setStatus("loading");
      }, 250);
      const resource = load(candidate, retry, "auto");
      const source = await resource.source;
      if (!stillCurrent()) return false;
      const added = resource.take(source);
      const next = route.child(point, candidate, primary, { returnToOrigin });
      withoutScrollAnchor(() => {
        if (chosen) sheets.reset();
        const after = points.indexOf(point) + 1;
        for (const removed of points.splice(after)) unmount(removed);
        points.push(next);
        point.next = next;
        point.down.nav.after(added.element);
        mount(next, added);
        updateBoundary();
        if (retry) renderChoices(point);
        point.down.select(staged?.point === point ? staged.candidate : candidate);
        if (!active.article) activate(next);
        // A fling can reach beyond the shorter replacement before its layout is available.
        if (chosen && !chosen.autoScroll
          && layoutBox(added.element).bottom <= window.innerHeight * .35 + ACTIVE_MARGIN_PX) {
          goTo(next, "instant");
        }
      });
      return true;
    } catch {
      if (!stillCurrent()) return false;
      point.failed = true;
      control.setStatus("error", () => {
        const retryChoice = chosen
          ? { point, candidate, y: window.scrollY, autoScroll: Boolean(chosen.autoScroll), returnToOrigin }
          : null;
        if (retryChoice) switching = retryChoice;
        void extend(point, candidate, retryChoice, true).then((mounted) => {
          if (mounted && retryChoice?.autoScroll && !disposed
            && point.next?.candidate.url === candidate.url && Boolean(point.next.returnToOrigin) === returnToOrigin) {
            scrollAcrossEdge(point);
          }
        });
      });
      return false;
    } finally {
      clearTimeout(timer);
      if (switching && switching === chosen) switching = null;
      if (point.pending === pending) {
        if (staged?.point !== point) control.nav.removeAttribute("data-reader-awaiting");
        point.pending = null;
        if (!point.failed) control.setStatus(null);
      }
      if (point.next && !disposed && !document.hidden) paintBoundary();
      schedule();
    }
  }

  function commitChoice() {
    if (!staged || staged.candidate.kind === "mock") return;
    const { point, y, candidate } = staged;
    const { top } = point.down.nav.getBoundingClientRect();
    if (stoppedAt === point || window.scrollY <= y || top > innerHeight * .74) return;
    // Before the first neighbor loads a fast swipe can hit the document end
    // with the chosen app still below the reading line. Finish that transition.
    const atEnd = window.scrollY + innerHeight >= document.documentElement.scrollHeight - 1;
    const choice = { point, y, candidate, autoScroll: candidate.kind === "app" && !point.next && atEnd };
    switching = choice;
    staged = null;
    void extend(point, candidate, choice).then((mounted) => {
      if (mounted && choice.autoScroll && !disposed && point.next?.candidate.url === candidate.url) {
        scrollAcrossEdge(point);
      }
    });
  }

  async function openInlineTerm(articleElement, candidate, triggerElement = null) {
    const point = points.find((item) => item.article?.element === articleElement);
    if (!point || !candidate || disposed) return false;
    stopAutoScroll();
    staged = null;
    cancelChoice();
    const returnOffset = Math.round(-layoutBox(point.article.element).top);
    point.returnOffset = returnOffset;
    point.lastReturnTrigger = triggerElement;
    if (active === point && history.state?.atlasReader?.point === point.historyId) {
      writeHistory(point, history.state?.atlasReader?.back ?? null, "replaceState", returnOffset);
    }

    const plan = point.plan ?? await route.choices(point);
    if (disposed || !point.article) return false;
    const options = plan.options.filter((option) => option.kind !== "term");
    options.push(candidate);
    point.plan = { ...plan, options };
    point.down.nav.toggleAttribute("data-reader-preview", options.length > 0);

    if (point.next?.candidate.url !== candidate.url || !point.next.returnToOrigin) {
      point.down.select(candidate);
      point.down.nav.setAttribute("data-reader-awaiting", "");
      const choice = { point, candidate, y: window.scrollY, autoScroll: true, returnToOrigin: true };
      switching = choice;
      renderChoices(point);
      const mounted = await extend(point, candidate, choice);
      if (!mounted || disposed || point.next?.candidate.url !== candidate.url || !point.next.returnToOrigin) return false;
    } else {
      point.down.nav.removeAttribute("data-reader-awaiting");
      renderChoices(point);
      point.down.select(candidate);
    }

    void scrollAcrossEdge(point, { revealCards: true });
    return true;
  }

  async function openTarget(candidate) {
    if (!initial.article || !candidate || disposed) return false;
    stopAutoScroll();
    staged = null;
    cancelChoice();
    initial.initialNext = candidate;
    initial.plan = { primary: candidate, options: [candidate] };
    initial.down.nav.toggleAttribute("data-reader-preview", true);
    initial.down.nav.setAttribute("data-reader-awaiting", "");
    renderChoices(initial);
    initial.down.select(candidate);
    const choice = { point: initial, candidate, y: window.scrollY, autoScroll: true, returnToOrigin: true };
    switching = choice;
    const mounted = await extend(initial, candidate, choice);
    if (!mounted || disposed || initial.next?.candidate.url !== candidate.url) return false;
    void scrollAcrossEdge(initial, { revealCards: true });
    return true;
  }

  async function prepend(retry = false) {
    if (prependPending || !start || (prependFailed && !retry)) return;
    const firstPoint = points[0];
    const candidate = previous(firstPoint.candidate);
    if (!candidate) return;
    prependPending = true;
    let timer = setTimeout(() => start.setStatus("loading"), 250);
    try {
      const resource = load(candidate, retry, "auto");
      const source = await resource.source;
      if (disposed) return;
      const extra = resource.take(source);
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
        updateStart();
        const delta = layoutBox(firstPoint.article.element).top - top;
        window.scrollBy({ top: delta, behavior: "instant" });
        preservedY = lastScrollY = window.scrollY;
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

  function paintBoundary() {
    let nearest;
    let distance = Infinity;
    // Include the reading position immediately, even before observer notifications arrive.
    const stages = new Set(visibleStages);
    stages.add(active.down.nav);
    if (active.before?.down) stages.add(active.before.down.nav);
    for (const stage of stages) {
      const point = owners.get(stage);
      if (stage.hidden || !stage.hasAttribute("data-reader-preview") || !point) continue;
      const { top, bottom } = stage.getBoundingClientRect();
      const offset = Math.abs((top + bottom - innerHeight) / 2);
      if (top < innerHeight && bottom > 0 && offset < distance) {
        distance = offset;
        nearest = { point, top, bottom };
      }
    }
    if (nearest) {
      const { point, top, bottom } = nearest;
      const awaiting = point.down.nav.hasAttribute("data-reader-awaiting");
      sheets.paint(point.down, awaiting ? null : point.next?.article.element, top, bottom);
    } else {
      sheets.paint(null);
    }
  }

  function update() {
    frame = 0;
    if (document.hidden) return;
    checkBoundary();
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
    paintBoundary();
    if (
      initial.candidate.isAppSummary
      && points.length > 1
      && active !== initial
      && active.candidate.isAppSummary
      && !autoScrollFrame
      && (
        motion.matches
        || active.before?.down?.nav?.hasAttribute("data-reader-settled")
        || layoutBox(active.article.element).top <= 32
      )
    ) {
      completeReturnToOrigin(active);
      return;
    }
    onViewportChange?.();
    const last = points.at(-1);
    const bounds = last.down.nav.hidden ? layoutBox(last.article.element) : last.down.nav.getBoundingClientRect();
    const edgeTop = last.down.nav.hidden ? bounds.bottom : bounds.top;
    // The temporary height of a loading frame is much smaller than a typical lab.
    // Wait for its real size before building a second, usually offscreen article.
    if (edgeTop <= window.innerHeight + LOAD_AHEAD_PX && !last.article.element.hasAttribute("aria-busy")) {
      if (last.plan?.primary?.kind === "mock") warmReaderFrame?.(last.plan.primary);
      else if (last.plan?.primary && (!holdAutoExtend || last !== initial) && staged?.point !== last && switching?.point !== last) void extend(last, last.plan.primary);
      else if (!last.plan) last.down.setStatus("loading");
    }
    if (start && upward) {
      const top = layoutBox(points[0].article.element).top;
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

  function clearLimit() {
    clearTimeout(wheelTimer);
    document.documentElement.removeAttribute("data-reader-limit");
    document.body.style.removeProperty("--reader-limit");
    stoppedAt = null;
  }

  function releaseBoundary() {
    guarding = false;
    lastWheel = -Infinity;
    clearLimit();
  }

  function edgeEnd({ top, bottom }) {
    // Keep the first choice visible on short screens.
    return Math.min(bottom + 16, top + innerHeight * .5);
  }

  function limitAt(bounds) {
    const height = Math.round(edgeEnd(bounds) - document.body.getBoundingClientRect().top);
    document.body.style.setProperty("--reader-limit", height + "px");
    document.documentElement.setAttribute("data-reader-limit", "");
  }

  // The browser handles momentum against a real scroll boundary. Never rewind
  // the viewport from a scroll event, even for a very large fling.
  function checkBoundary(newGesture = false) {
    const edge = active.down.nav;
    if (!edge.hasAttribute("data-reader-preview") || document.hidden) {
      visibleEdge = null;
      clearLimit();
      return;
    }
    const bounds = edge.getBoundingClientRect();
    const { top, bottom } = bounds;
    const now = performance.now();
    // Count continuous viewing time once the first card is clearly visible.
    if (top > innerHeight - 48 || bottom <= 0) visibleEdge = null;
    else if (visibleEdge !== edge) {
      visibleEdge = edge;
      visibleSince = now;
    }
    if (!guarding) return;

    const remaining = edgeEnd(bounds) - innerHeight;
    const seen = visibleEdge === edge && now - visibleSince >= EDGE_VIEW_MS;
    // A slow drag can keep going. At rest, wait for fresh input so the tail
    // of the previous fling cannot carry the reader into the next article.
    const wheelIdle = lastWheel !== -Infinity && now - lastWheel >= WHEEL_GAP_MS;
    if (remaining < -2 || (seen && (stoppedAt !== active || newGesture || wheelIdle))) {
      // Even a very large wheel delta should not skip another boundary.
      const next = active.next?.down.nav;
      if (next?.hasAttribute("data-reader-preview")) {
        stoppedAt = null;
        clearTimeout(wheelTimer);
        limitAt(next.getBoundingClientRect());
      } else clearLimit();
      return;
    }
    stoppedAt = remaining <= 2 ? active : null;
    // The wheel's scroll range must already be open before the next event.
    if (stoppedAt && lastWheel !== -Infinity) {
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(schedule, Math.max(visibleSince + EDGE_VIEW_MS, lastWheel + WHEEL_GAP_MS) - now);
    }
    limitAt(bounds);
  }

  function onScroll() {
    if (window.scrollY !== lastScrollY) {
      if (holdAutoExtend && Math.abs(window.scrollY - lastScrollY) > 24) {
        holdAutoExtend = false;
      }
      upward = window.scrollY < lastScrollY;
      lastScrollY = window.scrollY;
    }
    if (!autoScrollFrame) schedule();
  }

  function onWheel(event) {
    if (event.ctrlKey || event.defaultPrevented || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    if (holdAutoExtend) {
      holdAutoExtend = false;
      schedule();
    }
    if (event.deltaY > 0) {
      guarding = true;
      const now = performance.now();
      const newGesture = now - lastWheel > WHEEL_GAP_MS;
      lastWheel = now;
      checkBoundary(newGesture);
    } else if (event.deltaY < 0) {
      lastWheel = -Infinity;
      upward = true;
      schedule();
    }
  }

  function onTouchStart(event) {
    clearTimeout(wheelTimer);
    lastWheel = -Infinity;
    touchY = event.touches.length === 1 ? event.touches[0].clientY : null;
    if (touchY === null) return releaseBoundary();
    guarding = true;
    checkBoundary(true);
  }

  function onTouchMove(event) {
    if (holdAutoExtend) {
      holdAutoExtend = false;
      schedule();
    }
    if (stoppedAt && performance.now() - visibleSince >= EDGE_VIEW_MS) checkBoundary(true);
    if (start && touchY !== null && event.touches.length === 1 && event.touches[0].clientY - touchY > 12) {
      upward = true;
      schedule();
    }
  }

  function onKeyDown(event) {
    if (holdAutoExtend && ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) {
      holdAutoExtend = false;
      schedule();
    }
    releaseBoundary();
    if (start && ["ArrowUp", "PageUp", "Home"].includes(event.key) && !event.defaultPrevented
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
  document.addEventListener("visibilitychange", () => {
    visibleEdge = null;
    schedule();
  }, { signal });
  window.addEventListener("pageshow", schedule, { signal });
  // Install the native boundary before the first scroll delta is applied.
  window.addEventListener("wheel", onWheel, { passive: false, signal });
  window.addEventListener("touchstart", onTouchStart, { passive: false, signal });
  window.addEventListener("touchmove", onTouchMove, { passive: true, signal });
  window.addEventListener("keydown", onKeyDown, { signal });
  function teardown({ detachInitial = false } = {}) {
    if (disposed) return;
    disposed = true;
    stopAutoScroll();
    events.abort();
    cache.clear();
    cancelAnimationFrame(frame);
    frame = 0;
    resize?.disconnect();
    stageObserver?.disconnect?.();
    visibleStages.clear();
    sheets.reset();
    if (detachInitial) {
      for (const removed of points.splice(1)) unmount(removed);
      if (initial.article) {
        onUnmount?.(initial.article);
        initial.article.element.classList.remove("atlas-reader-article");
        initial.article.element.removeAttribute("data-reader-article");
      }
      stageObserver?.unobserve?.(initial.down?.nav);
      initial.down?.nav?.remove();
      start?.nav?.remove();
      initial.next = null;
      initial.children.clear();
      if (history.state?.atlasReader?.session === historySession && initial.article?.url) {
        const nextState = { ...history.state };
        delete nextState.atlasReader;
        history.replaceState(nextState, "", initial.article.url);
      }
      if (initial.article?.title) document.title = initial.article.title;
    }
    onDispose?.();
  }

  window.addEventListener("pagehide", (event) => {
    if (event.persisted) return;
    teardown({ detachInitial: false });
  }, { signal });
  history.scrollRestoration = "manual";
  mount(initial, first);
  writeHistory(initial);
  updateStart();
  updateBoundary();
  onActive?.(first);
  schedule();
  return {
    visibleArticles,
    followMounted,
    openInlineTerm,
    openTarget,
    dispose: () => teardown({ detachInitial: true }),
  };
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
  // Reassigning a live stylesheet's href can briefly drop all its rules.
  // The reader resolves loaded styles by CSSStyleSheet.href across history changes.
  for (const node of document.querySelectorAll(
    "a[href], img[src], source[src], [srcset], video[poster], video[src], track[src], form[action]",
  )) {
    for (const name of URL_ATTRIBUTES) {
      const value = node.getAttribute(name);
      if (value && !value.startsWith("#")) node.setAttribute(name, new URL(value, url).href);
    }
    if (node.hasAttribute("srcset")) node.setAttribute("srcset", absoluteSrcset(node.getAttribute("srcset"), url));
  }
}


export function extractArticle(source, { selector, url, namespace }) {
  // Each occurrence gets its own IDs and controls. The cached template stays inert.
  const element = source.querySelector(selector)?.cloneNode(true);
  const title = source.querySelector("title")?.textContent.trim();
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
  return { element, title };
}
