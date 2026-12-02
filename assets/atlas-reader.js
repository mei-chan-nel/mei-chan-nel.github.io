import "./term-guides.js";
import { addTermLinks, createLectureTools } from "../LectureNote/lecture-tools.js";
import { extractArticle, preserveDocumentLinks, startContentReader } from "./content-reader.js";
import { createReadingSelection } from "./reading-selection.js";
import { createTermTools } from "./term-reading.js";

const TERM = "[data-term-article]";
const LECTURE = "[data-lecture-unit]";
const INDEX = {
  term: { path: "/terms/", label: "用語一覧" },
  lecture: { path: "/LectureNote/", label: "講義ノート" },
  lab: { path: "/lab/", label: "ラボ" },
};

function loadStyle(path, before) {
  const url = new URL(path, import.meta.url);
  const links = [...document.head.querySelectorAll('link[rel="stylesheet"]')];
  if (links.some((link) => new URL(link.href).pathname === url.pathname)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = url.href;
  if (before) before.before(link);
  else document.head.append(link);
}

function mountLab({ element, label, url }) {
  const frame = document.createElement("iframe");
  frame.title = label;
  frame.src = url;
  frame.allowFullscreen = true;
  frame.dataset.readerLabFrame = "";
  frame.addEventListener("load", () => {
    const labDocument = frame.contentDocument;
    if (labDocument?.head) {
      const style = labDocument.createElement("style");
      style.textContent = `
        body > :is(.site-header, .site-footer, .skip-link) { display: none !important; }
        html { scroll-padding-top: 0 !important; --site-header-height: 0px !important; }
      `;
      labDocument.head.append(style);
    }
    frame.dataset.ready = "";
    element.removeAttribute("aria-busy");
  });
  element.setAttribute("aria-busy", "true");
  element.append(frame);
}

function prepare(html, candidate, namespace) {
  const url = new URL(candidate.url);
  if (candidate.kind === "lab") {
    const parsed = document.createElement("template");
    parsed.innerHTML = html;
    const title = parsed.content.querySelector("title")?.textContent.trim();
    if (!title || !parsed.content.querySelector("main")) throw new Error("Lab markup is incomplete");
    const element = document.createElement("section");
    element.className = "atlas-reader-lab";
    const heading = document.createElement("h2");
    heading.className = "atlas-reader-sr-only";
    heading.textContent = candidate.label;
    element.append(heading);
    return { ...candidate, title, element };
  }

  const term = candidate.kind === "term";
  const { element, title, source } = extractArticle(html, { selector: term ? TERM : LECTURE, url, namespace });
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

function updateNavigation(article, breadcrumb, courseNavigation) {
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
  courseNavigation?.update(article);
}

export async function startAtlasReading({
  type, element, tag, courseNavigation, fields, model, store, storage,
}) {
  const stream = type === "lecture" ? element.closest("#lecture-content") : element.closest("main");
  const registry = window.StudyAtlasTermGuides;
  if (!stream || !registry) return false;

  if (!fields) {
    try {
      const response = await fetch(new URL("../LectureNote/sections.json", import.meta.url), { signal: AbortSignal.timeout(5000) });
      if (response.ok) fields = await response.json();
    } catch { /* Keep the term reader available if the curriculum is temporarily unavailable. */ }
  }

  const entryUrl = new URL(location.href);
  let termTools;
  let lectureTools;
  let reader;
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

  loadStyle("./atlas-reader.css");
  if (type === "lecture") {
    // Site styles supply the shared term presentation. Keep the lecture rules later in the cascade.
    const lectureStyle = [...document.head.querySelectorAll('link[rel="stylesheet"]')]
      .find((link) => new URL(link.href).pathname === "/LectureNote/lecture-note.css");
    loadStyle("./site.css?v=2026110906", lectureStyle);
  }

  function mount(article) {
    if (article.kind === "term") {
      loadStyle("./term-page.css?v=2026120202");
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
      loadStyle("../LectureNote/lecture-note.css?v=42");
      lectureTools ??= createLectureTools();
      lectureTools.mount(article.element);
      for (const slot of article.element.querySelectorAll("[data-manual-ad]")) {
        window.StudyAtlasInitializeAdSlot?.(slot);
      }
    } else {
      mountLab(article);
    }
  }

  reader = startContentReader({
    first: firstArticle, stream, ...selection,
    prepare,
    onMount: mount,
    onUnmount(article) {
      if (article.kind === "term") termTools?.unmount(article);
      if (article.kind === "lecture") lectureTools?.unmount(article.element);
    },
    onActive(article) {
      updateNavigation(article, breadcrumb, courseNavigation);
    },
    onViewportChange() {
      termTools?.sample();
      courseNavigation?.onScroll();
    },
    onDispose() {
      termTools?.dispose();
      lectureTools?.dispose();
    },
  });
  return reader;
}
