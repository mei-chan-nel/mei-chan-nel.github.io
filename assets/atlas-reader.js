import { readerData } from "./study-data.mjs";
import "./video-embeds.js?v=2026121102";
import "./term-guides.js";
import { addTermLinks, createLectureTools } from "../LectureNote/lecture-tools.js?v=2026121005";
import { extractArticle, preserveDocumentLinks, prewarmReadingDocument, startContentReader } from "./content-reader.js?v=2026122602";
import { createReadingSelection } from "./reading-selection.js?v=2026122601";
import { createReaderCourse } from "./reader-course.js?v=2026121002";
import { mountReaderFrame, warmReaderFrame } from "./reader-lab.js?v=2026121311";
import { createTermTools } from "./term-reading.js?v=2026122402";

const TERM_STYLE = "./term-page.css?v=2026122402";
const LECTURE_STYLE = "../LectureNote/lecture-note.css?v=47";
const READER_STYLE = "./atlas-reader.css?v=2026122601";
const TERM_STATE_SCRIPT = "./term-state.js";
const TERM = "[data-term-article]";
const LECTURE = "[data-lecture-unit]";
const VIDEO = "[data-video-article]";
const INDEX = {
  term: { path: "/terms/", label: "用語一覧" },
  video: { path: "/archive/", label: "解説動画" },
  lecture: { path: "/LectureNote/", label: "講義ノート" },
  app: { path: "/info1-quiz-app/app/", label: "学習アプリ" },
  lab: { path: "/lab/", label: "ラボ" },
};
const styleLoads = new Map();
const scriptLoads = new Map();

function ensureScript(path) {
  const url = new URL(path, import.meta.url);
  if (scriptLoads.has(url.href)) return scriptLoads.get(url.href);
  const existing = [...document.scripts].find((script) => {
    try { return new URL(script.src, location.href).pathname === url.pathname; } catch { return false; }
  });
  if (existing) {
    const ready = Promise.resolve(true);
    scriptLoads.set(url.href, ready);
    return ready;
  }
  const ready = new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = url.href;
    script.addEventListener("load", () => resolve(true), { once: true });
    script.addEventListener("error", () => resolve(false), { once: true });
    document.head.append(script);
  });
  scriptLoads.set(url.href, ready);
  return ready;
}

function buildSummaryMirror(element) {
  const clone = element.cloneNode(true);
  clone.hidden = false;
  clone.removeAttribute("id");
  clone.setAttribute("aria-hidden", "true");
  clone.classList.add("atlas-reader-return-mirror");
  clone.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
  clone.querySelectorAll("[data-check-question], [data-summary-chatgpt], [data-summary-similar], .scope-report-button").forEach((node) => {
    node.setAttribute("tabindex", "-1");
    node.setAttribute("disabled", "");
  });
  const recSection = clone.querySelector(".summary-recommendation");
  if (recSection) recSection.hidden = true;
  const middleActions = clone.querySelector(".summary-middle-actions");
  if (middleActions) middleActions.classList.remove("has-recommendation");
  const list = clone.querySelector(".summary-list");
  if (list) {
    while (list.children.length > 3) list.lastElementChild.remove();
  }
  return clone;
}

function loadStyle(path, before, preload = false) {
  const url = new URL(path, import.meta.url);
  if (!preload && styleLoads.has(url.pathname)) return styleLoads.get(url.pathname);
  const links = document.head.querySelectorAll('link[rel="stylesheet"], link[rel="preload"][as="style"]');
  let link;
  for (const existing of links) {
    if (new URL(existing.sheet?.href ?? existing.href).pathname !== url.pathname) continue;
    if (existing.rel === "stylesheet") {
      const ready = existing.sheet ? Promise.resolve(true) : new Promise((resolve) => {
        existing.addEventListener("load", () => resolve(true), { once: true });
        existing.addEventListener("error", () => resolve(false), { once: true });
      });
      styleLoads.set(url.pathname, ready);
      return ready;
    }
    if (preload) return Promise.resolve();
    link = existing;
  }
  link ??= document.createElement("link");
  let ready = Promise.resolve();
  if (preload) {
    link.as = "style";
    link.rel = "preload";
  } else {
    ready = new Promise((resolve) => {
      link.addEventListener("load", () => resolve(true), { once: true });
      link.addEventListener("error", () => resolve(false), { once: true });
    });
    styleLoads.set(url.pathname, ready);
    link.rel = "stylesheet";
  }
  link.href = url.href;
  if (before) before.before(link);
  else if (!link.isConnected) document.head.append(link);
  if (!preload && link.sheet) {
    ready = Promise.resolve(true);
    styleLoads.set(url.pathname, ready);
  }
  return ready;
}

function prepare(source, candidate, namespace, summaryElement = null) {
  if (candidate.isAppSummary) {
    const element = summaryElement ? buildSummaryMirror(summaryElement) : document.createElement("section");
    return { ...candidate, title: candidate.title || document.title, element };
  }
  const url = new URL(candidate.url);
  if (candidate.kind === "lab" || candidate.kind === "app") {
    const title = candidate.kind === "app" ? candidate.label + "｜学習アプリ" : source.querySelector("title")?.textContent.trim();
    if (!title || (candidate.kind === "lab" && !source.querySelector("main"))) throw new Error("Lab markup is incomplete");
    const element = document.createElement("section");
    element.className = "atlas-reader-frame atlas-reader-" + candidate.kind;
    const heading = document.createElement("h2");
    heading.className = "atlas-reader-sr-only";
    heading.textContent = INDEX[candidate.kind].label + "・" + candidate.label;
    element.append(heading);
    return { ...candidate, title, element };
  }

  if (candidate.kind === "video") {
    const { element, title } = extractArticle(source, { selector: VIDEO, url, namespace });
    if (element.dataset.videoArticle !== candidate.key) throw new Error("Video markup does not match");
    if (candidate.question) {
      // A branch begins at the requested card even on a slow manual scroll.
      // Keep earlier questions accessible without reordering or duplicating them.
      const target = element.querySelector("#" + namespace + "q-" + candidate.question);
      if (!target) throw new Error("Video question does not match");
      const list = target.parentElement;
      const children = [...list.children];
      const previous = children.slice(0, children.indexOf(target));
      const count = previous.filter((item) => item.matches(".video-question-card")).length;
      if (count) {
        if (previous.at(-1).matches(".video-topic-heading")) previous.pop();
        const earlier = document.createElement("details");
        earlier.className = "video-earlier";
        const summary = document.createElement("summary");
        summary.textContent = "前の" + count + "問を表示";
        earlier.append(summary, ...previous);
        list.prepend(earlier);
      }
    }
    return { ...candidate, title, element, namespace };
  }

  const term = candidate.kind === "term";
  const { element, title } = extractArticle(source, { selector: term ? TERM : LECTURE, url, namespace });
  if (!term) {
    if (element.dataset.lectureUnit !== candidate.key) throw new Error("Section markup does not match");
    return { ...candidate, title, element, namespace };
  }

  const body = element.querySelector(".term-copy");
  if (!body || source.querySelector('meta[name="study-atlas-term-tag"]')?.content !== candidate.key) {
    throw new Error("Term markup does not match");
  }
  const styles = [...source.querySelectorAll('link[rel="stylesheet"][href]')]
    .map((link) => new URL(link.getAttribute("href"), url))
    .filter((style) => style.origin === url.origin && style.pathname.startsWith(url.pathname));
  element.classList.add("term-following-article", "term-page");
  return { ...candidate, title, element, body, namespace, styles };
}

function breadcrumbSeparator() {
  const separator = document.createElement("span");
  separator.setAttribute("aria-hidden", "true");
  separator.textContent = "/";
  return separator;
}

function updateNavigation(article, breadcrumb) {
  const index = INDEX[article.kind];
  for (const link of document.querySelectorAll(".global-nav > a, .site-footer nav > a, .app-mini-nav__menu > a")) {
    if (new URL(link.href).pathname === index.path) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (breadcrumb) {
    const homeHref = breadcrumb.querySelector("a")?.getAttribute("href") || "/";
    const homeLink = document.createElement("a");
    homeLink.href = homeHref;
    homeLink.textContent = "学習トップ";
    const indexLink = document.createElement("a");
    indexLink.href = index.path;
    indexLink.textContent = index.label;
    const parts = [homeLink, breadcrumbSeparator(), indexLink, breadcrumbSeparator()];
    if (article.kind === "video" && article.field && article.fieldLabel) {
      const fieldLink = document.createElement("a");
      fieldLink.href = `/archive/#${article.field}`;
      fieldLink.textContent = article.fieldLabel;
      const current = document.createElement("span");
      current.setAttribute("aria-current", "page");
      current.textContent = article.label;
      parts.push(fieldLink, breadcrumbSeparator(), current);
    } else {
      const current = document.createElement("span");
      current.setAttribute("aria-current", "page");
      current.textContent = article.fieldLabel ? `${article.fieldLabel}／${article.label}` : article.label;
      parts.push(current);
    }
    breadcrumb.replaceChildren(...parts);
  }
}

export async function startAtlasReading({
  type, element, tag, fields, videoCurriculum, sidebar, onActive, onScroll, model, store, storage,
}) {
  const stream = type === "lecture" ? element.closest("#lecture-content") : element.closest("main");
  const registry = window.StudyAtlasTermGuides;
  if (!stream || !registry) return false;

  // Start CSS and data together. A warm data cache can win this race, in
  // which case moving the sidebar first puts the lesson in the 270px column.
  const readerStyle = loadStyle(READER_STYLE);
  const entryUrl = new URL(location.href);
  const [loadedFields, loadedVideoCurriculum, readerQuestions] = await Promise.all([
    fields ?? readerData("sections", {timeout: 2500}).catch(() => ({})),
    videoCurriculum ?? readerData("videos", {timeout: 2500}).catch(() => null),
    readerData("questions", {timeout: 2500}).catch(() => null),
  ]);
  fields = loadedFields;
  videoCurriculum = loadedVideoCurriculum;
  // Bookmarks from before the split retain their original question anchor.
  const oldQuestion = type === "video" && /^#q-(\d+)$/.exec(entryUrl.hash);
  if (oldQuestion && !element.querySelector(entryUrl.hash)) {
    const owner = videoCurriculum?.fields.flatMap((field) => field.genres)
      .find((genre) => genre.numbers.includes(Number(oldQuestion[1])));
    if (owner && owner.id !== element.dataset.videoArticle) {
      location.replace(new URL(owner.id + ".html" + entryUrl.search + entryUrl.hash, entryUrl));
      return false;
    }
  }
  if (!model) {
    model = window.StudyAtlasTerms;
    storage = {
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
    };
    store = model?.createStore?.(storage);
  }

  // The lecture suggestions and ranking worker use exactly the same tag index.
  let tagRequest;
  const loadQuestionTags = () => tagRequest ??= readerData("tags").catch(() => {
    tagRequest = null;
    return null;
  });
  let termScores = null;
  if (model && storage && model.hasWrongHistory?.(model.loadLearning?.(storage))) {
    void loadQuestionTags().then((questionTags) => {
      if (questionTags && typeof questionTags === "object") {
        termScores = model.recommendationScores(model.loadLearning(storage), questionTags);
      }
    }).catch(() => {});
  }

  let termTools;
  let lectureTools;
  let reader;
  const mountedFrames = new Map();
  const selection = createReadingSelection({
    registry, fields: fields ?? {}, videoCurriculum, readerQuestions,
    nextTerm: (point, byTag, activeTag) => termTools.next(point, byTag, activeTag),
    linkTerms: addTermLinks,
    selectLectureTerm(guides, priority = []) {
      if (!guides.length) return undefined;
      const states = store?.read?.() ?? {};
      let pool = guides;
      for (const group of [...priority, guides]) {
        const unread = group.filter((item) => !states[item.key]?.read);
        if (unread.length) {
          pool = unread;
          break;
        }
      }
      if (termScores) {
        let best = 0;
        for (const item of pool) best = Math.max(best, termScores.get(item.key) || 0);
        if (best > 0) pool = pool.filter((item) => (termScores.get(item.key) || 0) >= best - 1e-9);
      }
      return pool[Math.floor(Math.random() * pool.length)];
    },
  });
  const first = type === "term"
    ? selection.terms.get(tag)
    : type === "video"
      ? selection.videos.get(element.dataset.videoArticle)
      : selection.lectures.get(element.dataset.lectureUnit);
  if (!first) return false;

  // Keep the static article and navigation intact if the reader CSS fails.
  if (matchMedia("(min-width: 768px)").matches && !(await readerStyle)) return false;
  preserveDocumentLinks(entryUrl);
  const firstArticle = { ...first, canonicalUrl: first.url, url: entryUrl.href, title: document.title, element };
  if (type === "term") firstArticle.body = element.querySelector(".term-copy");
  const breadcrumb = type === "lecture" ? null : stream.querySelector(".breadcrumb");
  stream.classList.add("atlas-reader-stream");
  stream.querySelectorAll("[data-lecture-edge]").forEach((edge) => edge.remove());

  if (type === "lecture") {
    // Site styles supply the shared term presentation. Keep the lecture rules later in the cascade.
    const lectureStyle = [...document.head.querySelectorAll('link[rel="stylesheet"]')]
      .find((link) => new URL(link.sheet?.href ?? link.href).pathname === "/LectureNote/lecture-note.css");
    loadStyle("./site.css?v=2026121601", lectureStyle);
  }

  const course = selection.lectures.size ? createReaderCourse({
    stream, fields, sidebar,
    follow: (key) => reader?.followMounted("lecture", key),
  }) : null;

  const streamEvents = new AbortController();
  stream.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const videoNav = event.target.closest("a[data-video-nav]");
    if (videoNav && reader?.followMounted("video", videoNav.dataset.videoNav)) {
      event.preventDefault();
      return;
    }
    const link = event.target.closest("a.lecture-term-link[data-lecture-term-tag]");
    const unit = link?.closest(LECTURE);
    if (!link || !unit) return;
    const candidate = selection.terms.get(link.dataset.lectureTermTag);
    if (!candidate) return;
    event.preventDefault();
    void reader?.openInlineTerm(unit, candidate, link);
  }, { signal: streamEvents.signal });

  function mount(article) {
    if (article.kind === "term") {
      const styleTasks = [loadStyle(TERM_STYLE)];
      for (const style of article.styles ?? []) styleTasks.push(loadStyle(style));
      article.stylesReady = Promise.all(styleTasks);
      termTools ??= createTermTools({
        stream, registry, model, store, storage, loadQuestionTags,
        initialElement: type === "term" ? element : null,
        visibleArticles: () => reader?.visibleArticles() ?? [],
      });
      termTools.mount(article);
    } else if (article.kind === "lecture") {
      article.stylesReady = loadStyle(LECTURE_STYLE);
      lectureTools ??= createLectureTools();
      lectureTools.mount(article.element);
    } else if (article.kind === "video") {
      window.StudyAtlasSyncAnswerVideos?.(article.element);
    } else {
      mountedFrames.set(article, mountReaderFrame(article, stream));
      return;
    }
    for (const slot of article.element.querySelectorAll("[data-manual-ad]")) {
      window.StudyAtlasInitializeAdSlot?.(slot);
    }
  }

  reader = startContentReader({
    first: firstArticle, stream, ...selection,
    prepare, warmReaderFrame,
    preloadStyles({ kind }) {
      if (kind === "lecture") loadStyle(LECTURE_STYLE, null, true);
      if (kind === "term") loadStyle(TERM_STYLE, null, true);
    },
    onMount: mount,
    onUnmount(article) {
      mountedFrames.get(article)?.();
      mountedFrames.delete(article);
      if (article.kind === "term") termTools?.unmount(article);
      if (article.kind === "lecture") lectureTools?.unmount(article.element);
    },
    onActive(article) {
      updateNavigation(article, breadcrumb);
      course?.update(article);
      onActive?.(article);
    },
    onViewportChange() {
      termTools?.sample();
      onScroll?.();
    },
    onDispose() {
      streamEvents.abort();
      course?.dispose();
      for (const dispose of mountedFrames.values()) dispose();
      mountedFrames.clear();
      termTools?.dispose();
      lectureTools?.dispose();
    },
  });
  return reader;
}

export async function startAppSummaryReader({
  element, title, subtitle = "", excerpt = "今回の結果と解説へ戻ります", termGuides = null, onReturnToOrigin, onActive, onDispose,
}) {
  const stream = element?.closest("main");
  if (!stream) return null;

  const registry = termGuides ?? window.StudyAtlasTermGuides;
  if (!registry) return null;
  if (!window.StudyAtlasTermGuides) window.StudyAtlasTermGuides = registry;

  const readerStyle = loadStyle(READER_STYLE);
  const termStateReady = window.StudyAtlasTerms ? Promise.resolve(true) : ensureScript(TERM_STATE_SCRIPT);
  const entryUrl = new URL(location.href);
  const [fields, videoCurriculum, readerQuestions, styleOk] = await Promise.all([
    readerData("sections", { timeout: 2500 }).catch(() => ({})),
    readerData("videos", { timeout: 2500 }).catch(() => null),
    readerData("questions", { timeout: 2500 }).catch(() => null),
    readerStyle,
    termStateReady,
  ]);
  if (matchMedia("(min-width: 768px)").matches && !styleOk) return null;

  const model = window.StudyAtlasTerms;
  const storage = {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
  };
  const store = model?.createStore?.(storage);

  let tagRequest;
  const loadQuestionTags = () => tagRequest ??= readerData("tags").catch(() => {
    tagRequest = null;
    return null;
  });

  let termScores = null;
  if (model && model.hasWrongHistory?.(model.loadLearning?.(storage))) {
    void loadQuestionTags().then((questionTags) => {
      if (questionTags && typeof questionTags === "object") {
        termScores = model.recommendationScores(model.loadLearning(storage), questionTags);
      }
    }).catch(() => {});
  }

  let termTools;
  let lectureTools;
  let reader;
  const mountedFrames = new Map();
  const selection = createReadingSelection({
    registry, fields: fields ?? {}, videoCurriculum, readerQuestions,
    nextTerm: (point, byTag, activeTag) => termTools?.next(point, byTag, activeTag) ?? null,
    linkTerms: addTermLinks,
    selectLectureTerm(guides, priority = []) {
      if (!guides.length) return undefined;
      const states = store?.read?.() ?? {};
      let pool = guides;
      for (const group of [...priority, guides]) {
        const unread = group.filter((item) => !states[item.key]?.read);
        if (unread.length) {
          pool = unread;
          break;
        }
      }
      if (termScores) {
        let best = 0;
        for (const item of pool) best = Math.max(best, termScores.get(item.key) || 0);
        if (best > 0) pool = pool.filter((item) => (termScores.get(item.key) || 0) >= best - 1e-9);
      }
      return pool[Math.floor(Math.random() * pool.length)];
    },
  });

  preserveDocumentLinks(entryUrl);
  const firstArticle = {
    kind: "app",
    isAppSummary: true,
    key: "app-summary",
    label: "今回の結果・解説に戻る",
    subtitle,
    excerpt,
    canonicalUrl: entryUrl.href,
    url: entryUrl.href,
    title: title || document.title,
    element,
  };
  stream.classList.add("atlas-reader-stream");

  const course = selection.lectures.size ? createReaderCourse({
    stream, fields, sidebar: null,
    follow: (key) => reader?.followMounted("lecture", key),
  }) : null;

  const streamEvents = new AbortController();
  stream.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const videoNav = event.target.closest("a[data-video-nav]");
    if (videoNav && reader?.followMounted("video", videoNav.dataset.videoNav)) {
      event.preventDefault();
      return;
    }
    const link = event.target.closest("a.lecture-term-link[data-lecture-term-tag]");
    const unit = link?.closest(LECTURE);
    if (!link || !unit) return;
    const candidate = selection.terms.get(link.dataset.lectureTermTag);
    if (!candidate) return;
    event.preventDefault();
    void reader?.openInlineTerm(unit, candidate, link);
  }, { signal: streamEvents.signal });

  function ensureTermTools() {
    termTools ??= createTermTools({
      stream, registry, model, store, storage, loadQuestionTags,
      initialElement: null,
      visibleArticles: () => reader?.visibleArticles() ?? [],
    });
    return termTools;
  }

  function mount(article) {
    if (article.isAppSummary) return;
    if (article.kind === "term") {
      const styleTasks = [loadStyle(TERM_STYLE)];
      for (const style of article.styles ?? []) styleTasks.push(loadStyle(style));
      article.stylesReady = Promise.all(styleTasks);
      ensureTermTools().mount(article);
    } else if (article.kind === "lecture") {
      article.stylesReady = loadStyle(LECTURE_STYLE);
      lectureTools ??= createLectureTools();
      lectureTools.mount(article.element);
    } else if (article.kind === "video") {
      window.StudyAtlasSyncAnswerVideos?.(article.element);
    } else {
      mountedFrames.set(article, mountReaderFrame(article, stream));
      return;
    }
    for (const slot of article.element.querySelectorAll("[data-manual-ad]")) {
      window.StudyAtlasInitializeAdSlot?.(slot);
    }
  }

  reader = startContentReader({
    first: firstArticle, stream, ...selection,
    prepare: (source, candidate, namespace) => prepare(source, candidate, namespace, element),
    warmReaderFrame,
    preloadStyles({ kind }) {
      if (kind === "lecture") loadStyle(LECTURE_STYLE, null, true);
      if (kind === "term") loadStyle(TERM_STYLE, null, true);
    },
    onMount: mount,
    onUnmount(article) {
      if (article.isAppSummary) return;
      mountedFrames.get(article)?.();
      mountedFrames.delete(article);
      if (article.kind === "term") termTools?.unmount(article);
      if (article.kind === "lecture") lectureTools?.unmount(article.element);
    },
    onActive(article) {
      updateNavigation(article, null);
      course?.update(article);
      onActive?.(article);
    },
    onViewportChange() {
      termTools?.sample();
    },
    onReturnToOrigin,
    onDispose() {
      streamEvents.abort();
      course?.dispose();
      for (const dispose of mountedFrames.values()) dispose();
      mountedFrames.clear();
      termTools?.dispose();
      lectureTools?.dispose();
      stream.classList.remove("atlas-reader-stream");
      for (const link of document.querySelectorAll(".global-nav > a, .site-footer nav > a, .app-mini-nav__menu > a")) {
        if (new URL(link.href).pathname === INDEX.app.path) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
      }
      onDispose?.();
    },
  });

  return {
    openTarget: (candidate) => reader.openTarget(candidate),
    dispose: () => reader.dispose(),
    resolveTermCandidate: (tag) => {
      const candidate = selection.terms.get(tag);
      if (candidate) ensureTermTools();
      return candidate ?? null;
    },
    resolveLabCandidate: (labId) => {
      const candidate = selection.lab(labId);
      if (candidate) return candidate;
      if (!labId) return null;
      return { kind: "lab", key: labId, label: labId, url: new URL(`/lab/${labId}/`, location.origin).href };
    },
  };
}

export function prewarmAppSummaryReader({ kind, url } = {}) {
  loadStyle(READER_STYLE, null, true);
  if (kind === "term") loadStyle(TERM_STYLE, null, true);
  if (!window.StudyAtlasTerms) void ensureScript(TERM_STATE_SCRIPT);
  void readerData("sections", { timeout: 2500 }).catch(() => {});
  void readerData("videos", { timeout: 2500 }).catch(() => {});
  void readerData("questions", { timeout: 2500 }).catch(() => {});
  if (url) {
    const source = prewarmReadingDocument(url);
    if (kind === "lab" && source) {
      warmReaderFrame({ kind: "lab", url }, source);
    }
  }
}
