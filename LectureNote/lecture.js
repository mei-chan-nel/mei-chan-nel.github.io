import "../assets/term-state.js?v=2026120203";
import { startAtlasReading } from "../assets/atlas-reader.js?v=2026121001";

const content = document.querySelector("#lecture-content");
const sidebar = document.querySelector(".section-sidebar");
const fields = Object.fromEntries(Array.from(sidebar.querySelectorAll("[data-lecture-field]"), (group) => [
  group.dataset.lectureField,
  {
    label: group.querySelector(".course-field-link").textContent.trim(),
    sections: Array.from(group.querySelectorAll("[data-section-id]"), (link) => ({
      id: link.dataset.sectionId, title: link.lastChild.textContent.trim(),
    })),
  },
]));
const heroTitle = document.querySelector("#hero-title");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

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
startAtlasReading({
  type: "lecture", element, fields, sidebar,
  onActive(article) {
    heroTitle.textContent = article.fieldLabel ?? article.label;
    document.body.dataset.field = article.field ?? "";
  },
  onScroll() {
    backToTop.classList.toggle("is-visible", window.scrollY > 720);
  },
}).catch((error) => console.warn("講義ノートの連続表示を開始できませんでした。", error));
