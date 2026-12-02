import "../assets/term-state.js?v=2026120203";
import { startAtlasReading } from "../assets/atlas-reader.js?v=2026120209";

const content = document.querySelector("#lecture-content");
const courseNav = document.querySelector(".lecture-course-nav");
const fieldGroups = new Map(Array.from(courseNav.querySelectorAll("[data-lecture-field]"), (group) => {
  const link = group.querySelector(".course-field-link");
  return [group.dataset.lectureField, {
    group, link, label: link.textContent.trim(),
    pane: group.querySelector(".lecture-field-toc"),
    nav: group.querySelector(".section-nav"),
  }];
}));
const toc = Array.from(courseNav.querySelectorAll("a[data-section-id]"), (link) => ({
  key: link.dataset.sectionId, link,
  field: link.closest("[data-lecture-field]").dataset.lectureField,
  title: link.lastChild.textContent.trim(),
}));
const tocById = new Map(toc.map((item) => [item.key, item]));
const heroTitle = document.querySelector("#hero-title");
let activeField;

function showField(field) {
  if (activeField === field) return;
  const previous = fieldGroups.get(activeField);
  if (previous) previous.nav.removeAttribute("id");
  activeField = field;
  for (const [id, { group, link, pane }] of fieldGroups) {
    const current = id === field;
    group.classList.toggle("is-current", current);
    pane.hidden = !current;
    if (current) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
  const current = fieldGroups.get(field);
  current.nav.id = "section-nav";
  document.body.dataset.field = field;
  current.scrollCue ??= window.StudyAtlasScrollHints?.init(current.nav, { variant: "section", currentSelector: ".is-active" });
}

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const sidebar = courseNav.closest(".section-sidebar");
const sidebarTitle = sidebar.querySelector(":scope > p");
const position = document.createElement("div");
position.className = "atlas-reader-position";
position.hidden = true;
sidebar.append(position);
const fields = Object.fromEntries([...fieldGroups].map(([field, { label }]) => [field, { label, sections: [] }]));
for (const { field, key, title } of toc) fields[field].sections.push({ id: key, title });

const backToTop = document.createElement("button");
backToTop.type = "button";
backToTop.className = "lecture-back-to-top";
backToTop.setAttribute("aria-label", "ページの先頭へ戻る");
backToTop.textContent = "↑";
backToTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: reduceMotion.matches ? "auto" : "smooth" }));
document.body.append(backToTop);

function revealHash() {
  let id;
  try {
    id = decodeURIComponent(location.hash.slice(1));
  } catch {
    return;
  }
  const target = document.getElementById(id);
  if (!target?.closest("[data-lecture-unit]")) return;
  for (let parent = target.parentElement; parent && parent !== content; parent = parent.parentElement) {
    if (parent.matches("details")) parent.open = true;
  }
  target.scrollIntoView({ block: "start", behavior: "instant" });
}

// Resolve old deep links before starting the reader's active-position tracking.
revealHash();
window.addEventListener("hashchange", revealHash);
const element = content.querySelector("[data-lecture-unit]");
const courseNavigation = {
  update(article) {
    const isLecture = article.kind === "lecture";
    courseNav.hidden = !isLecture;
    position.hidden = isLecture;
    sidebarTitle.textContent = isLecture ? "講義ノート" : article.kind === "lab" ? "ラボ" : "用語解説";
    heroTitle.textContent = article.fieldLabel ?? article.label;
    if (!isLecture) {
      position.textContent = article.label;
      return;
    }
    for (const item of toc) {
      const current = item.key === article.key;
      item.link.classList.toggle("is-active", current);
      if (current) item.link.setAttribute("aria-current", "page");
      else item.link.removeAttribute("aria-current");
    }
    showField(article.field);
    fieldGroups.get(article.field).scrollCue?.reveal(tocById.get(article.key).link);
  },
  onScroll() {
    backToTop.classList.toggle("is-visible", window.scrollY > 720);
  },
};

startAtlasReading({ type: "lecture", element, fields, courseNavigation }).then((reader) => {
  if (!reader) return;
  courseNav.addEventListener("click", (event) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest("a[data-section-id]");
    if (link && reader.followMounted("lecture", link.dataset.sectionId)) event.preventDefault();
  });
}).catch((error) => console.warn("講義ノートの連続表示を開始できませんでした。", error));
