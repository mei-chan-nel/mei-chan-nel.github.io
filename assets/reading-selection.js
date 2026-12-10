import { contents as labs } from "../lab/catalog.mjs";
import { lectureLabs, statisticsLabTitles, termLabs, termLectures } from "./reading-links.js";

export function createReadingSelection({ registry, fields, nextTerm, linkTerms, selectLectureTerm }) {
  const terms = new Map(Object.entries(registry).map(([key, { url }]) =>
    [key, { kind: "term", key, label: key, url: new URL(url, location.origin).href }]));
  const pathKey = (url) => url.pathname.replace(/\/index\.html$/, "/");
  const termLinks = new Map([...terms.values()].map((term) => [pathKey(new URL(term.url)), term]));
  const curriculum = Object.entries(fields).flatMap(([field, { label, sections }]) =>
    sections.map(({ id, title }) => ({
      kind: "lecture", key: id, field, fieldLabel: label, label: title,
      url: new URL(`/LectureNote/${id}.html`, location.origin).href,
    })));
  const lectures = new Map(curriculum.map((section, index) => [section.key, { ...section, index }]));
  const labDetails = new Map([
    ...Object.entries(statisticsLabTitles).map(([key, label]) => [key, { label }]),
    ...labs.map(({ id, name, description }) => [id, { label: name, description }]),
  ]);

  function lab(key) {
    const detail = labDetails.get(key);
    return detail ? { kind: "lab", key, ...detail, url: new URL(`/lab/${key}/`, location.origin).href } : null;
  }

  function neighbor({ kind, key }, offset) {
    const index = kind === "lecture" ? lectures.get(key)?.index : undefined;
    if (index === undefined) return null;
    return curriculum[(index + offset + curriculum.length) % curriculum.length];
  }

  return {
    terms,
    lectures,
    previous: (candidate) => neighbor(candidate, -1),
    defaultNext(point, current) {
      return point.candidate.kind === "term" ? nextTerm(point, (tag) => terms.get(tag),
        current.kind === "term" ? current.key : null)
        : neighbor(point.candidate, 1);
    },
    related({ candidate, article }) {
      if (candidate.kind === "term") {
        const slug = new URL(candidate.url).pathname.split("/")[2];
        const relatedLab = lab(termLabs[slug]);
        return { lab: relatedLab, alternatives: [lectures.get(termLectures[slug]), relatedLab] };
      }
      if (candidate.kind !== "lecture") return { lab: null, alternatives: [] };
      linkTerms(article.element, registry);
      const links = new Set();
      for (const anchor of article.element.querySelectorAll(".section-body a[href]")) {
        const url = new URL(anchor.getAttribute("href"), candidate.url);
        const term = url.origin === location.origin && termLinks.get(pathKey(url));
        if (term) links.add(term);
      }
      const guides = [...links];
      const guide = selectLectureTerm ? selectLectureTerm(guides) : guides[Math.floor(Math.random() * guides.length)];
      const relatedLab = lab(lectureLabs[candidate.key]);
      return { lab: relatedLab, alternatives: [guide, relatedLab] };
    },
  };
}
