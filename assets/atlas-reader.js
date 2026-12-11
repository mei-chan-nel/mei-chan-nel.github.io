import "./video-embeds.js?v=2026121102";
import "./term-guides.js";
import { addTermLinks, createLectureTools } from "../LectureNote/lecture-tools.js?v=2026121005";
import { extractArticle, fetchReadingResource, preserveDocumentLinks, startContentReader } from "./content-reader.js?v=2026121102";
import { createReadingSelection } from "./reading-selection.js?v=2026121102";
import { createReaderCourse } from "./reader-course.js?v=2026121002";
import { mountReaderLab } from "./reader-lab.js?v=2026120211";
import { createTermTools } from "./term-reading.js?v=2026120210";

const TERM_STYLE = "./term-page.css?v=2026120212";
const LECTURE_STYLE = "../LectureNote/lecture-note.css?v=46";
const TERM = "[data-term-article]";
const LECTURE = "[data-lecture-unit]";
const VIDEO = "[data-video-article]";
const INDEX = {
  term: { path: "/terms/", label: "用語一覧" },
  video: { path: "/archive/", label: "解説動画" },
  lecture: { path: "/LectureNote/", label: "講義ノート" },
  lab: { path: "/lab/", label: "ラボ" },
};
const styleLoads = new Map();

function loadStyle(path, before, preload = false) {
  const url = new URL(path, import.meta.url);
  if (!preload && styleLoads.has(url.pathname)) return styleLoads.get(url.pathname);
  const links = document.head.querySelectorAll('link[rel="stylesheet"], link[rel="preload"][as="style"]');
  let link;
  for (const existing of links) {
    if (new URL(existing.href).pathname !== url.pathname) continue;
    if (existing.rel === "stylesheet") {
      const ready = existing.sheet ? Promise.resolve() : new Promise((resolve) => {
        existing.addEventListener("load", () => resolve(), { once: true });
        existing.addEventListener("error", () => resolve(), { once: true });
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
      link.addEventListener("load", () => resolve(), { once: true });
      link.addEventListener("error", () => resolve(), { once: true });
    });
    styleLoads.set(url.pathname, ready);
    link.rel = "stylesheet";
  }
  link.href = url.href;
  if (before) before.before(link);
  else if (!link.isConnected) document.head.append(link);
  if (!preload && link.sheet) {
    ready = Promise.resolve();
    styleLoads.set(url.pathname, ready);
  }
  return ready;
}

function prepare(source, candidate, namespace) {
  const url = new URL(candidate.url);
  if (candidate.kind === "lab") {
    const title = source.querySelector("title")?.textContent.trim();
    if (!title || !source.querySelector("main")) throw new Error("Lab markup is incomplete");
    const element = document.createElement("section");
    element.className = "atlas-reader-lab";
    const heading = document.createElement("h2");
    heading.className = "atlas-reader-sr-only";
    heading.textContent = candidate.label;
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
      const nav = element.querySelector(".video-genre-navigation");
      for (const group of nav.querySelectorAll("details")) group.open = false;
      const themes = document.createElement("details");
      themes.className = "video-earlier";
      const summary = document.createElement("summary");
      summary.textContent = candidate.label + "のテーマ一覧";
      nav.replaceWith(themes);
      themes.append(summary, nav);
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

  loadStyle("./atlas-reader.css?v=2026121102");
  const entryUrl = new URL(location.href);
  const [loadedFields, loadedVideoCurriculum] = await Promise.all([
    fields ?? fetchReadingResource(new URL("../LectureNote/sections.json", import.meta.url), {
      format: "json", timeout: 2500,
    }).catch(() => ({})),
    videoCurriculum ?? fetchReadingResource(new URL("../data/video-curriculum.json?v=2026121102", import.meta.url), {
      format: "json", timeout: 2500,
    }).catch(() => null),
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

  let termScores = null;
  if (model && storage && model.hasWrongHistory?.(model.loadLearning?.(storage))) {
    void fetchReadingResource(new URL("../data/term-question-tags.json", import.meta.url), {
      format: "json", timeout: 2500,
    }).then((questionTags) => {
      if (questionTags && typeof questionTags === "object") {
        termScores = model.recommendationScores(model.loadLearning(storage), questionTags);
      }
    }).catch(() => {});
  }

  let termTools;
  let lectureTools;
  let reader;
  const mountedLabs = new Map();
  const selection = createReadingSelection({
    registry, fields: fields ?? {}, videoCurriculum,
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

  preserveDocumentLinks(entryUrl);
  const firstArticle = { ...first, canonicalUrl: first.url, url: entryUrl.href, title: document.title, element };
  if (type === "term") firstArticle.body = element.querySelector(".term-copy");
  const breadcrumb = type === "lecture" ? null : stream.querySelector(".breadcrumb");
  stream.classList.add("atlas-reader-stream");
  stream.querySelectorAll("[data-lecture-edge], [data-video-static-only]").forEach((edge) => edge.remove());

  if (type === "lecture") {
    // Site styles supply the shared term presentation. Keep the lecture rules later in the cascade.
    const lectureStyle = [...document.head.querySelectorAll('link[rel="stylesheet"]')]
      .find((link) => new URL(link.href).pathname === "/LectureNote/lecture-note.css");
    loadStyle("./site.css?v=2026121102", lectureStyle);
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
      if (article.element.querySelector("[data-term-quiz]")) {
        styleTasks.push(loadStyle("../info1-quiz-app/app/question-view.css?v=2026113002"));
      }
      for (const style of article.styles ?? []) styleTasks.push(loadStyle(style));
      article.stylesReady = Promise.all(styleTasks);
      termTools ??= createTermTools({
        stream, registry, model, store, storage,
        initialElement: type === "term" ? element : null,
        visibleArticles: () => reader?.visibleArticles() ?? [],
      });
      termTools.mount(article);
    } else if (article.kind === "lecture") {
      article.stylesReady = loadStyle(LECTURE_STYLE);
      lectureTools ??= createLectureTools();
      lectureTools.mount(article.element);
      for (const slot of article.element.querySelectorAll("[data-manual-ad]")) {
        window.StudyAtlasInitializeAdSlot?.(slot);
      }
    } else if (article.kind === "video") {
      for (const slot of article.element.querySelectorAll("[data-manual-ad]")) {
        window.StudyAtlasInitializeAdSlot?.(slot);
      }
      window.StudyAtlasSyncAnswerVideos?.(article.element);
    } else {
      mountedLabs.set(article, mountReaderLab(article, stream));
    }
  }

  reader = startContentReader({
    first: firstArticle, stream, ...selection,
    prepare,
    preloadStyles({ kind }) {
      if (kind === "lecture") loadStyle(LECTURE_STYLE, null, true);
      if (kind === "term") loadStyle(TERM_STYLE, null, true);
    },
    onMount: mount,
    onUnmount(article) {
      mountedLabs.get(article)?.();
      mountedLabs.delete(article);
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
      for (const dispose of mountedLabs.values()) dispose();
      mountedLabs.clear();
      termTools?.dispose();
      lectureTools?.dispose();
    },
  });
  return reader;
}
