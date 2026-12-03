import "./term-guides.js";
import { addTermLinks, createLectureTools } from "../LectureNote/lecture-tools.js";
import { extractArticle, fetchReadingResource, preserveDocumentLinks, startContentReader } from "./content-reader.js?v=2026120212";
import { createReadingSelection } from "./reading-selection.js?v=2026120204";
import { createReaderCourse } from "./reader-course.js?v=2026120212";
import { mountReaderLab } from "./reader-lab.js?v=2026120211";
import { createTermTools } from "./term-reading.js?v=2026120210";

const TERM_STYLE = "./term-page.css?v=2026120212";
const LECTURE_STYLE = "../LectureNote/lecture-note.css?v=43";
const TERM = "[data-term-article]";
const LECTURE = "[data-lecture-unit]";
const INDEX = {
  term: { path: "/terms/", label: "用語一覧" },
  lecture: { path: "/LectureNote/", label: "講義ノート" },
  lab: { path: "/lab/", label: "ラボ" },
};

function loadStyle(path, before, preload = false) {
  const url = new URL(path, import.meta.url);
  const links = document.head.querySelectorAll('link[rel="stylesheet"], link[rel="preload"][as="style"]');
  let link;
  for (const existing of links) {
    if (new URL(existing.href).pathname !== url.pathname) continue;
    if (existing.rel === "stylesheet" || preload) return;
    link = existing;
  }
  link ??= document.createElement("link");
  if (preload) link.as = "style";
  link.rel = preload ? "preload" : "stylesheet";
  link.href = url.href;
  if (before) before.before(link);
  else document.head.append(link);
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

function updateNavigation(article, breadcrumb) {
  const index = INDEX[article.kind];
  for (const link of document.querySelectorAll(".global-nav > a, .site-footer nav > a")) {
    if (new URL(link.href).pathname === index.path) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (breadcrumb) {
    const links = breadcrumb.querySelectorAll("a");
    const category = links[1];
    if (category) {
      category.href = index.path;
      category.textContent = index.label;
    }
    const current = breadcrumb.querySelector('[aria-current="page"]');
    if (current) current.textContent = article.fieldLabel ? `${article.fieldLabel}／${article.label}` : article.label;
  }
}

export async function startAtlasReading({
  type, element, tag, fields, sidebar, onActive, onScroll, model, store, storage,
}) {
  const stream = type === "lecture" ? element.closest("#lecture-content") : element.closest("main");
  const registry = window.StudyAtlasTermGuides;
  if (!stream || !registry) return false;

  loadStyle("./atlas-reader.css?v=2026120212");
  const entryUrl = new URL(location.href);
  if (!fields) {
    fields = await fetchReadingResource(new URL("../LectureNote/sections.json", import.meta.url), {
      format: "json", timeout: 2500,
    }).catch(() => ({}));
  }
  let termTools;
  let lectureTools;
  let reader;
  const mountedLabs = new Map();
  const selection = createReadingSelection({
    registry, fields: fields ?? {},
    nextTerm: (point, byTag, activeTag) => termTools.next(point, byTag, activeTag),
    linkTerms: addTermLinks,
  });
  const first = type === "term" ? selection.terms.get(tag) : selection.lectures.get(element.dataset.lectureUnit);
  if (!first) return false;

  if (!model) {
    model = window.StudyAtlasTerms;
    storage = {
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
    };
    store = model.createStore(storage);
  }

  preserveDocumentLinks(entryUrl);
  const firstArticle = { ...first, canonicalUrl: first.url, url: entryUrl.href, title: document.title, element };
  if (type === "term") firstArticle.body = element.querySelector(".term-copy");
  const breadcrumb = type === "term" ? stream.querySelector(".breadcrumb") : null;
  stream.classList.add("atlas-reader-stream");
  stream.querySelectorAll("[data-lecture-edge]").forEach((edge) => edge.remove());

  if (type === "lecture") {
    // Site styles supply the shared term presentation. Keep the lecture rules later in the cascade.
    const lectureStyle = [...document.head.querySelectorAll('link[rel="stylesheet"]')]
      .find((link) => new URL(link.href).pathname === "/LectureNote/lecture-note.css");
    loadStyle("./site.css?v=2026110906", lectureStyle);
  }

  const course = selection.lectures.size ? createReaderCourse({
    stream, fields, sidebar,
    follow: (key) => reader?.followMounted("lecture", key),
  }) : null;

  function mount(article) {
    if (article.kind === "term") {
      loadStyle(TERM_STYLE);
      if (article.element.querySelector("[data-term-quiz]")) {
        loadStyle("../info1-quiz-app/app/question-view.css?v=2026113002");
      }
      for (const style of article.styles ?? []) loadStyle(style);
      termTools ??= createTermTools({
        stream, registry, model, store, storage,
        initialElement: type === "term" ? element : null,
        visibleArticles: () => reader?.visibleArticles() ?? [],
      });
      termTools.mount(article);
    } else if (article.kind === "lecture") {
      loadStyle(LECTURE_STYLE);
      lectureTools ??= createLectureTools();
      lectureTools.mount(article.element);
      for (const slot of article.element.querySelectorAll("[data-manual-ad]")) {
        window.StudyAtlasInitializeAdSlot?.(slot);
      }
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
      course?.dispose();
      for (const dispose of mountedLabs.values()) dispose();
      mountedLabs.clear();
      termTools?.dispose();
      lectureTools?.dispose();
    },
  });
  return reader;
}
