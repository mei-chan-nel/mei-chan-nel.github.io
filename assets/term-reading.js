import "./term-guides.js";
import { extractArticle, startContentReader } from "./content-reader.js";
import { availableTerms, chooseTerm } from "./term-order.js";
import { createTermReadingProgress } from "./term-reading-progress.js";

const ARTICLE_SELECTOR = "[data-term-article]";
const BODY_SELECTOR = ".term-copy";

function openRanking(terms, model, storage) {
  let worker;
  let history;
  let requestId = 0;
  let personal = Promise.resolve([]);
  let resolvePersonal = () => {};
  let resolveGlobal;
  const global = new Promise((resolve) => { resolveGlobal = resolve; });

  function close() {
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
    if (value === "{}") {
      personal = Promise.resolve([]);
    } else {
      personal = new Promise((resolve) => { resolvePersonal = resolve; });
      worker.postMessage({ type: "history", value, requestId: ++requestId });
    }
    return true;
  }

  try {
    worker = new Worker(new URL("./term-ranking-worker.js", import.meta.url), { type: "module" });
    worker.addEventListener("error", close);
    worker.addEventListener("messageerror", close);
    worker.addEventListener("message", ({ data }) => {
      if (data.type === "global") resolveGlobal(data.order);
      if (data.type === "personal" && data.requestId === requestId) resolvePersonal(data.order);
    });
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
    import("./term-quiz.js?v=2026120201")
      .then(({ mountTermQuiz }) => mountTermQuiz(quiz, key, namespace))
      .catch((error) => console.warn("確認テストを開始できませんでした。", error));
  }
  const mixer = element.querySelector("[data-rgb-mixer]");
  if (mixer) {
    import("../terms/rgb/rgb-mixer.js?v=2026120102")
      .then(() => window.StudyAtlasRgbMixer(mixer))
      .catch((error) => console.warn("RGBミキサーを開始できませんでした。", error));
  }
}

function createStatus(end) {
  const status = document.createElement("div");
  status.className = "term-reading-status";
  const message = document.createElement("p");
  message.setAttribute("role", "status");
  const actions = document.createElement("div");
  actions.hidden = true;
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "button button-ghost";
  retry.textContent = "再試行";
  const index = document.createElement("a");
  index.href = "/terms/";
  index.textContent = "用語一覧に戻る";
  actions.append(retry, index);
  status.append(message, actions);
  end.after(status);

  const labels = {
    loading: "次の用語解説を読み込んでいます…",
    error: "次の用語解説を読み込めませんでした。",
    end: "追加できる用語解説はありません。",
  };
  let current;
  return {
    retry,
    update(state) {
      if (current === state) return;
      current = state;
      message.textContent = labels[state] ?? "";
      actions.hidden = state !== "error" && state !== "end";
      retry.hidden = state !== "error";
    },
  };
}

export function startTermReading({ element, tag, model, store, render, storage }) {
  const main = element?.closest("main");
  const body = element?.querySelector(BODY_SELECTOR);
  const registry = window.StudyAtlasTermGuides;
  if (!main || !body || !Object.hasOwn(registry, tag)) return false;

  const stylesheet = document.createElement("link");
  stylesheet.rel = "stylesheet";
  stylesheet.href = new URL("./term-reading.css", import.meta.url);
  document.head.append(stylesheet);

  const terms = Object.keys(registry);
  const shown = new Set();
  const ranking = openRanking(terms, model, storage);
  const breadcrumb = main.querySelector('.breadcrumb [aria-current="page"]');
  const end = document.createElement("div");
  end.setAttribute("aria-hidden", "true");
  main.append(end);
  const status = createStatus(end);
  let pageActive = true;
  const controlsByTerm = new Map();
  const progress = createTermReadingProgress({
    model,
    store,
    startTime: performance.now(),
    onChange(term, state, previous) {
      updateControls(term);
      if (state.read !== Boolean(previous?.read) && !shown.has(term)) reader.reconsider();
    },
  });

  progress.markVisited(element);
  const reader = startContentReader({
    first: { element, body, key: tag, url: location.href, title: document.title },
    end,
    async selectNext({ current, last }) {
      const candidates = availableTerms(terms, shown, current.key, last.key);
      if (!candidates.length) return null;
      const read = new Set(candidates.filter((candidate) => progress.get(candidate)?.read));
      let next;
      if (candidates.some((candidate) => !read.has(candidate))) {
        const personal = await ranking.personal();
        next = personal.find((candidate) => candidates.includes(candidate) && !read.has(candidate));
        if (!next) next = chooseTerm(candidates, read, [], await ranking.global);
      } else {
        next = chooseTerm(candidates, read, [], []);
      }
      return { key: next, url: registry[next].url };
    },
    prepare(html, candidate, url, namespace) {
      const { element: article, title, source } = extractArticle(html, {
        selector: ARTICLE_SELECTOR, url, namespace,
      });
      const sourceTag = source.querySelector('meta[name="study-atlas-term-tag"]')?.content;
      const articleBody = article.querySelector(BODY_SELECTOR);
      if (sourceTag !== candidate.key || !articleBody) throw new Error("Article markup does not match");
      article.classList.add("term-following-article");
      return { element: article, body: articleBody, title, key: candidate.key, url: url.href, namespace };
    },
    onMount(article) {
      if (shown.has(article.key)) shown.clear();
      shown.add(article.key);
      const controls = article.element.querySelector("[data-term-page-state]");
      if (controls) {
        controls.dataset.termPageState = article.key;
        if (!controlsByTerm.has(article.key)) controlsByTerm.set(article.key, []);
        controlsByTerm.get(article.key).push(controls);
        render(controls, article.key, progress.get(article.key));
      }
      if (article.namespace) mountArticleTools(article);
    },
    onActive(article) {
      if (breadcrumb) breadcrumb.textContent = article.key;
    },
    onViewportChange: sampleProgress,
    onStatus: status.update,
    onDispose() {
      onPageHide();
      ranking.close();
      clearInterval(progressTimer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("focus", sampleOnFocus);
      window.removeEventListener("blur", flushProgress);
      document.removeEventListener("visibilitychange", flushProgress);
      main.removeEventListener("click", onPreference);
    },
  });

  function updateControls(term) {
    for (const [key, controls] of controlsByTerm) {
      if (term && key !== term) continue;
      for (const node of controls) render(node, key, progress.get(key));
    }
  }

  function onPreference(event) {
    const controls = event.target.closest("[data-term-page-state]");
    if (!controls) return;
    const term = controls.dataset.termPageState;
    if (event.target.closest("[data-term-read-status]")) {
      progress.toggleRead(term, controls.closest(ARTICLE_SELECTOR));
    } else if (event.target.closest("[data-term-favorite]")) {
      progress.toggleFavorite(term);
    }
  }

  function sampleProgress(flush = false) {
    const foreground = pageActive && document.visibilityState === "visible" && document.hasFocus();
    const visible = foreground ? reader.visibleArticles() : [];
    progress.sample(visible, performance.now(), window.innerHeight, flush);
  }

  function sampleOnFocus() {
    sampleProgress();
  }

  function flushProgress() {
    sampleProgress(true);
  }

  function reloadProgress() {
    const readChanged = progress.reload();
    updateControls();
    if (readChanged) reader.reconsider();
  }

  function onStorage(event) {
    if (event.storageArea !== localStorage) return;
    const { key } = event;
    if (key === null) {
      reloadProgress();
      ranking.refresh();
      reader.reconsider();
    } else if (key === model.CONFIG.learningKey || key === model.CONFIG.legacyLearningKey) {
      if (ranking.refresh()) reader.reconsider();
    } else if (key === model.CONFIG.storageKey) {
      reloadProgress();
    }
  }

  function onPageHide() {
    pageActive = false;
    flushProgress();
  }

  function onPageShow(event) {
    if (!event.persisted) return;
    pageActive = true;
    reloadProgress();
    ranking.refresh();
    reader.reconsider();
    sampleProgress();
  }

  const progressTimer = setInterval(flushProgress, 1000);
  main.addEventListener("click", onPreference);
  status.retry.addEventListener("click", reader.reconsider);
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("focus", sampleOnFocus);
  window.addEventListener("blur", flushProgress);
  document.addEventListener("visibilitychange", flushProgress);
  return true;
}
