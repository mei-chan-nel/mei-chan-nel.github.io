import { availableTerms, chooseTerm } from "./term-order.js";
import { createTermReadingProgress } from "./term-reading-progress.js";
import { installTermImageLightbox } from "./term-image-lightbox.js?v=2026122402";

const ARTICLE_SELECTOR = "[data-term-article]";

const RANKING_KEY = "studyAtlasGlobalTermRanking:v1";
const RANKING_TTL = 12 * 60 * 60 * 1000;
const PERSONAL_WAIT_MS = 350;

function readRanking(storage, terms) {
  try {
    const cached = JSON.parse(storage.getItem(RANKING_KEY));
    if (Number.isFinite(cached?.savedAt) && cached.savedAt <= Date.now()
      && Array.isArray(cached.order) && cached.order.length > 0 && cached.order.length <= terms.length
      && cached.order.every((tag) => terms.includes(tag))) return cached;
  } catch { /* Storage may be unavailable or contain invalid JSON. */ }
  return null;
}

function openRanking(terms, model, storage, loadQuestionTags) {
  const cached = readRanking(storage, terms);
  let order = cached?.order ?? [];
  const refreshGlobal = !cached || Date.now() - cached.savedAt >= RANKING_TTL;
  let worker, ready;
  let personalDeadline;
  let history;
  let requestId = 0;
  let personal = Promise.resolve([]);
  let resolvePersonal = () => {};

  function close() {
    clearTimeout(personalDeadline);
    worker?.terminate();
    worker = null;
    resolvePersonal([]);
  }

  function receive({ data }) {
    if (data.type === "global" && data.order.length) {
      // Partial results can help this visit, but must not replace a complete ranking.
      if (!data.complete && order.length) return;
      order = data.order;
      if (data.complete) {
        try {
          storage.setItem(RANKING_KEY, JSON.stringify({ savedAt: data.savedAt, order }));
        } catch { /* Keep the in-memory ranking. */ }
      }
    }
    if (data.type === "personal" && data.requestId === requestId) {
      clearTimeout(personalDeadline);
      resolvePersonal(data.order);
      // A slow reply can still guide later choices without changing the cards on screen.
      personal = Promise.resolve(data.order);
    }
  }

  function refresh() {
    const records = model.loadLearning(storage);
    const value = model.hasWrongHistory(records) ? JSON.stringify(records) : null;
    if (history === value) return;
    history = value;
    requestId++;
    resolvePersonal([]);
    clearTimeout(personalDeadline);
    personal = Promise.resolve([]);
    if (!refreshGlobal && !value) return;
    try {
      if (!worker) {
        worker = new Worker(new URL("./term-ranking-worker.js?v=2026121310", import.meta.url), { type: "module" });
        worker.addEventListener("error", close);
        worker.addEventListener("messageerror", close);
        worker.addEventListener("message", receive);
        const active = worker;
        ready = loadQuestionTags().then(questionTags => {
          if (active === worker) active.postMessage({ type: "init", terms, refreshGlobal, questionTags });
        }).catch(close);
      }
      if (value) {
        personal = new Promise((resolve) => { resolvePersonal = resolve; });
        personalDeadline = setTimeout(resolvePersonal, PERSONAL_WAIT_MS, []);
        const id = requestId;
        void ready.then(() => {
          if (id === requestId) worker?.postMessage({ type: "history", value, requestId: id });
        }).catch(close);
      }
    } catch {
      close();
    }
  }

  refresh();
  return { personal: () => personal, global: () => order, refresh, close };
}

function mountArticleTools({ element }) {
  const mixer = element.querySelector("[data-rgb-mixer]");
  if (mixer) {
    import("../terms/rgb/rgb-mixer.js?v=2026120102")
      .then(() => {
        if (mixer.isConnected) window.StudyAtlasRgbMixer(mixer);
      })
      .catch((error) => console.warn("RGBミキサーを開始できませんでした。", error));
  }
}

export function createTermTools({ stream, registry, model, store, storage, loadQuestionTags, initialElement, visibleArticles }) {
  installTermImageLightbox();
  const terms = Object.keys(registry);
  const controls = new Set();
  const events = new AbortController();
  const { signal } = events;
  let ranking;
  let pageActive = true;
  const progress = createTermReadingProgress({
    model, store, storage,
    startTime: performance.now(),
    onChange: (tag) => updateControls(tag),
  });
  if (initialElement) progress.markVisited(initialElement);

  function render(node) {
    const tag = node.dataset.termPageState;
    model.renderPageControls(node, tag, progress.get(tag));
    if (store.failed) node.parentElement.querySelector("[data-term-storage-message]").textContent =
      "このブラウザでは既読・お気に入りを保存できません。";
  }

  function updateControls(tag) {
    for (const node of controls) {
      if (!tag || node.dataset.termPageState === tag) render(node);
    }
  }

  function sample(flush = false) {
    const foreground = pageActive && document.visibilityState === "visible" && document.hasFocus();
    const visible = foreground ? visibleArticles().filter(({ article }) => article.kind === "term") : [];
    progress.sample(visible, performance.now(), window.innerHeight, flush);
  }

  function flush() {
    sample(true);
  }

  function reload() {
    progress.reload();
    ranking?.refresh();
    updateControls();
  }

  stream.addEventListener("click", (event) => {
    const node = event.target.closest("[data-term-page-state]");
    if (!node) return;
    const tag = node.dataset.termPageState;
    if (event.target.closest("[data-term-read-status]")) {
      progress.toggleRead(tag, node.closest(ARTICLE_SELECTOR));
    } else if (event.target.closest("[data-term-favorite]")) {
      progress.toggleFavorite(tag);
    }
  }, { signal });
  window.addEventListener("atlas:applied", event => {
    if (event.detail.some(g => ["read", "favorite", "learning"].includes(g))) reload();
  }, { signal });
  window.addEventListener("storage", (event) => {
    if (event.storageArea === localStorage && [null, model.CONFIG.storageKey,
      model.CONFIG.learningKey, model.CONFIG.legacyLearningKey].includes(event.key)) reload();
  }, { signal });
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    pageActive = true;
    reload();
    sample();
  }, { signal });
  window.addEventListener("pagehide", () => {
    pageActive = false;
    flush();
  }, { signal });
  window.addEventListener("focus", () => sample(), { signal });
  window.addEventListener("blur", flush, { signal });
  document.addEventListener("visibilitychange", flush, { signal });
  const timer = setInterval(flush, 1000);

  return {
    sample,
    async next(point, candidateForTag, activeTag) {
      let prior = point.before;
      while (prior && prior.candidate.kind !== "term") prior = prior.before;
      const shown = new Set(prior?.shownTerms);
      if (shown.has(point.candidate.key)) shown.clear();
      shown.add(point.candidate.key);
      point.shownTerms = shown;
      const candidates = availableTerms(terms, shown, activeTag, point.candidate.key);
      if (!candidates.length) return null;
      const read = new Set(candidates.filter((tag) => progress.get(tag)?.read));
      let next;
      if (candidates.some((tag) => !read.has(tag))) {
        ranking ??= openRanking(terms, model, storage, loadQuestionTags);
        const personal = await ranking.personal();
        next = chooseTerm(candidates, read, personal, ranking.global());
      } else {
        next = chooseTerm(candidates, read, [], []);
      }
      return candidateForTag(next);
    },
    mount(article) {
      const node = article.element.querySelector("[data-term-page-state]");
      if (node) {
        if (!controls.size) window.dispatchEvent(new CustomEvent("atlas:scope", {detail: ["read", "favorite", "learning"]}));
        node.dataset.termPageState = article.key;
        controls.add(node);
        render(node);
      }
      if (article.namespace) mountArticleTools(article);
    },
    unmount(article) {
      controls.delete(article.element.querySelector("[data-term-page-state]"));
    },
    dispose() {
      pageActive = false;
      flush();
      ranking?.close();
      clearInterval(timer);
      events.abort();
    },
  };
}
