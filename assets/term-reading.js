import { availableTerms, chooseTerm } from "./term-order.js";
import { createTermReadingProgress } from "./term-reading-progress.js";

const ARTICLE_SELECTOR = "[data-term-article]";

function openRanking(terms, model, storage) {
  let worker;
  let globalDeadline;
  let personalDeadline;
  let history;
  let requestId = 0;
  let personal = Promise.resolve([]);
  let resolvePersonal = () => {};
  let resolveGlobal;
  const global = new Promise((resolve) => { resolveGlobal = resolve; });

  function close() {
    clearTimeout(globalDeadline);
    clearTimeout(personalDeadline);
    worker?.terminate();
    worker = null;
    resolvePersonal([]);
    resolveGlobal([]);
  }

  function refresh() {
    const value = JSON.stringify(model.loadLearning(storage));
    if (!worker || history === value) return false;
    history = value;
    resolvePersonal([]);
    clearTimeout(personalDeadline);
    if (value === "{}") {
      personal = Promise.resolve([]);
    } else {
      personal = new Promise((resolve) => { resolvePersonal = resolve; });
      personalDeadline = setTimeout(resolvePersonal, 3500, []);
      worker.postMessage({ type: "history", value, requestId: ++requestId });
    }
    return true;
  }

  try {
    worker = new Worker(new URL("./term-ranking-worker.js?v=2026120210", import.meta.url), { type: "module" });
    worker.addEventListener("error", close);
    worker.addEventListener("messageerror", close);
    worker.addEventListener("message", ({ data }) => {
      if (data.type === "global") {
        clearTimeout(globalDeadline);
        resolveGlobal(data.order);
      }
      if (data.type === "personal" && data.requestId === requestId) {
        clearTimeout(personalDeadline);
        resolvePersonal(data.order);
      }
    });
    // Keep reading available when the statistics service or worker stalls.
    globalDeadline = setTimeout(resolveGlobal, 3500, []);
    worker.postMessage({ type: "init", terms });
    refresh();
  } catch {
    close();
  }
  return { personal: () => personal, global, refresh, close };
}

function mountArticleTools({ element, key, namespace }) {
  const quiz = element.querySelector("[data-term-quiz]");
  if (quiz) {
    import("./term-quiz.js?v=2026120202")
      .then(({ mountTermQuiz }) => {
        if (quiz.isConnected) mountTermQuiz(quiz, key, namespace);
      })
      .catch((error) => console.warn("確認テストを開始できませんでした。", error));
  }
  const mixer = element.querySelector("[data-rgb-mixer]");
  if (mixer) {
    import("../terms/rgb/rgb-mixer.js?v=2026120102")
      .then(() => {
        if (mixer.isConnected) window.StudyAtlasRgbMixer(mixer);
      })
      .catch((error) => console.warn("RGBミキサーを開始できませんでした。", error));
  }
}

export function createTermTools({ stream, registry, model, store, storage, initialElement, visibleArticles }) {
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
        ranking ??= openRanking(terms, model, storage);
        const personal = await ranking.personal();
        next = personal.find((tag) => candidates.includes(tag) && !read.has(tag));
        if (!next) next = chooseTerm(candidates, read, [], await ranking.global);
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
