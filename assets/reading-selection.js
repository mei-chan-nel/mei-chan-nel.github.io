import { contents as labs } from "../lab/catalog.mjs";
import { lectureLabs, statisticsLabTitles, termLabs, termLectures, videoLectures, videoTerms } from "./reading-links.js?v=2026121101";

export function createReadingSelection({ registry, fields, videoCurriculum, nextTerm, linkTerms, selectLectureTerm }) {
  const terms = new Map(Object.entries(registry).map(([key, { url }]) =>
    [key, { kind: "term", key, label: key, url: new URL(url, location.origin).href }]));
  const pathKey = (url) => url.pathname.replace(/\/index\.html$/, "/");
  const termLinks = new Map([...terms.values()].map((term) => [pathKey(new URL(term.url)), term]));
  const termsBySlug = new Map([...terms.values()].map((term) => [new URL(term.url).pathname.split("/")[2], term]));
  const curriculum = Object.entries(fields).flatMap(([field, { label, sections }]) =>
    sections.map(({ id, title }) => ({
      kind: "lecture", key: id, field, fieldLabel: label, label: title,
      url: new URL(`/LectureNote/${id}.html`, location.origin).href,
    })));
  const lectures = new Map(curriculum.map((section, index) => [section.key, { ...section, index }]));
  const videoOrder = (videoCurriculum?.fields ?? []).flatMap(({ id: field, label: fieldLabel, genres }) =>
    (genres ?? []).map(({ id, label, description, numbers }) => ({
      kind: "video",
      key: id,
      field,
      fieldLabel,
      label,
      description,
      count: numbers?.length ?? 0,
      url: new URL(`/archive/${id}.html`, location.origin).href,
    })));
  const videos = new Map(videoOrder.map((genre, index) => [genre.key, { ...genre, index }]));
  for (const course of videoCurriculum?.courses ?? []) {
    videos.set(course.id, {
      kind: "video",
      key: course.id,
      field: "programming",
      fieldLabel: "プログラミング",
      label: course.label,
      description: course.description,
      count: course.numbers?.length ?? 0,
      url: new URL(`/archive/${course.id}.html`, location.origin).href,
      isCourse: true,
    });
  }
  const labDetails = new Map([
    ...Object.entries(statisticsLabTitles).map(([key, label]) => [key, { label }]),
    ...labs.map(({ id, name, description }) => [id, { label: name, description }]),
  ]);

  function lab(key) {
    const detail = labDetails.get(key);
    return detail ? { kind: "lab", key, ...detail, url: new URL(`/lab/${key}/`, location.origin).href } : null;
  }

  function neighbor({ kind, key }, offset) {
    if (kind === "video") {
      const entry = videos.get(key);
      if (entry?.index !== undefined) {
        return videoOrder[(entry.index + offset + videoOrder.length) % videoOrder.length];
      }
      if (entry?.isCourse) {
        return offset > 0 ? (videos.get("programming-variables-arrays") ?? videoOrder[0] ?? null) : null;
      }
      return null;
    }
    const index = kind === "lecture" ? lectures.get(key)?.index : undefined;
    if (index === undefined) return null;
    return curriculum[(index + offset + curriculum.length) % curriculum.length];
  }

  return {
    terms,
    lectures,
    videos,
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
      if (candidate.kind === "video") {
        const relatedLecture = lectures.get(videoLectures[candidate.key]) ?? null;
        const guides = (videoTerms[candidate.key] ?? []).map((slug) => termsBySlug.get(slug)).filter(Boolean);
        const guide = selectLectureTerm ? selectLectureTerm(guides) : guides[Math.floor(Math.random() * guides.length)];
        return { lab: null, alternatives: [relatedLecture, guide] };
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
