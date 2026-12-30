import { contents as labs } from "../lab/catalog.mjs";
import { lectureLabs, statisticsLabTitles, termLabs, termLectures, videoLectures, videoTerms, videoLabs, lectureVideos, termVideos } from "./reading-links.js?v=2026121102";

// Draw across subtopics before repeating one. Each term has a single pool.
export function sampleReaderQuestions(groups, random = Math.random) {
  const pools = groups.map((group) => [...group]);
  const ids = [];
  while (ids.length < 5) {
    const round = pools.filter((pool) => pool.length);
    if (!round.length) break;
    while (round.length && ids.length < 5) {
      const [pool] = round.splice(Math.floor(random() * round.length), 1);
      const [id] = pool.splice(Math.floor(random() * pool.length), 1);
      ids.push(id);
    }
  }
  return ids;
}

// Keep the source topic and exhaust alternatives before reusing the last set.
export function sampleReaderRetry(groups, previous, available, random = Math.random) {
  const last = new Set(previous);
  const eligible = groups.map(group => group.filter(id => available.has(id)));
  const fresh = sampleReaderQuestions(eligible.map(group => group.filter(id => !last.has(id))), random);
  if (fresh.length === 5) return fresh;
  const review = sampleReaderQuestions(eligible.map(group => group.filter(id => last.has(id))), random);
  if (!fresh.length && review.length > 1 && review[0] === previous[0]) review.push(review.shift());
  return [...fresh, ...review].slice(0, 5);
}

export function createReadingSelection({ registry, fields, videoCurriculum, readerQuestions, nextTerm, linkTerms, selectLectureTerm }) {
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
      numbers,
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
      numbers: course.numbers,
      count: course.numbers?.length ?? 0,
      url: new URL(`/archive/${course.id}.html`, location.origin).href,
      isCourse: true,
    });
  }
  // Only the regular curriculum owns question numbers. The short course reuses 27.
  const byQuestion = new Map();
  for (const genre of videoOrder) {
    for (const number of genre.numbers) byQuestion.set(number, genre);
  }
  function videoFor(target) {
    if (typeof target === "string") return videos.get(target);
    const genre = byQuestion.get(target);
    if (!genre) return null;
    return { ...genre, question: target, url: genre.url + "#q-" + target };
  }

  const guidesByQuestion = new Map();
  for (const [slug, number] of Object.entries(termVideos)) {
    const term = termsBySlug.get(slug);
    if (!term) continue;
    if (!guidesByQuestion.has(number)) guidesByQuestion.set(number, []);
    guidesByQuestion.get(number).push(term);
  }

  function videoGuide(key, opened = []) {
    const termsFor = (number) => guidesByQuestion.get(number) ?? [];
    const page = new Set([
      ...(videos.get(key)?.numbers ?? []).flatMap(termsFor),
      ...(videoTerms[key] ?? []).map((slug) => termsBySlug.get(slug)).filter(Boolean),
    ]);
    const recent = termsFor(opened.at(-1));
    const seen = [...new Set(opened.flatMap(termsFor))];
    if (selectLectureTerm) return selectLectureTerm([...page], [recent, seen]);
    const pool = [recent, seen, [...page]].find((group) => group.length);
    return pool?.[Math.floor(Math.random() * pool.length)];
  }

  const labDetails = new Map([
    ...Object.entries(statisticsLabTitles).map(([key, label]) => [key, { label }]),
    ...labs.map(({ id, name, description }) => [id, { label: name, description }]),
  ]);

  function lab(key) {
    const detail = labDetails.get(key);
    return detail ? { kind: "lab", key, ...detail, url: new URL(`/lab/${key}/`, location.origin).href } : null;
  }

  function sectionMock(sectionId, sectionLabel, theme) {
    const url = new URL("/mock-exams/", location.origin);
    url.searchParams.set("mode", "quick");
    url.searchParams.set("type", "original");
    url.searchParams.set("section", sectionId);
    url.searchParams.set("order", "section-random");
    url.searchParams.set("autostart", "1");
    return {
      kind: "mock",
      key: `original-${sectionId}`,
      label: `オリジナル模試 ${sectionLabel}（${theme}）`,
      excerpt: `オリジナル模試の${sectionLabel}を1回分、小問ごとに順番に解きます`,
      url: url.href,
      quickTry: {
        examType: "original",
        sectionIds: [sectionId],
        order: "section-random",
        answerStatus: "all",
      },
    };
  }

  const programmingMock = () => sectionMock("q3", "第3問", "プログラミング");
  const statisticsMock = () => sectionMock("q4", "第4問", "データの分析");

  function isProgrammingContent(candidate) {
    return (candidate?.kind === "lecture" || candidate?.kind === "video")
      && candidate?.field === "programming";
  }

  function isStatisticsLecture(candidate) {
    return candidate?.kind === "lecture" && candidate?.field === "statistics";
  }

  function neighbor({ kind, key }, offset) {
    if (kind === "video") {
      const entry = videos.get(key);
      if (entry?.index !== undefined) {
        return videoOrder[(entry.index + offset + videoOrder.length) % videoOrder.length];
      }
      if (entry?.isCourse) {
        return offset > 0 ? programmingMock() : null;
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
    lab,
    previous: (candidate) => neighbor(candidate, -1),
    defaultNext(point, current) {
      return point.candidate.kind === "term" ? nextTerm(point, (tag) => terms.get(tag),
        current.kind === "term" ? current.key : null)
        : neighbor(point.candidate, 1);
    },
    mock({ candidate }) {
      if (isProgrammingContent(candidate)) return programmingMock();
      if (isStatisticsLecture(candidate)) return statisticsMock();
      return null;
    },
    practice({ candidate }) {
      const { kind, key } = candidate;
      const category = kind === "term" ? "term" : "topics";
      const groups = readerQuestions?.[category]?.[key];
      if (!Array.isArray(groups)) return null;
      const ids = sampleReaderQuestions(groups);
      if (!ids.length) return null;
      const url = new URL("/info1-quiz-app/app/", location.origin);
      url.searchParams.set("challenge", ids.join(","));
      return {
        kind: "app", key: ids.join(","), label: candidate.label, count: ids.length, url: url.href,
        poolFile: readerQuestions.files?.[category]?.[key],
        poolSize: groups.reduce((total, group) => total + group.length, 0),
        sampleRetry: (previous, available) => sampleReaderRetry(groups, previous, available),
      };
    },
    related({ candidate, article }) {
      if (candidate.kind === "term") {
        const slug = new URL(candidate.url).pathname.split("/")[2];
        const relatedLab = lab(termLabs[slug]);
        return { alternatives: [lectures.get(termLectures[slug]), videoFor(termVideos[slug]), relatedLab] };
      }
      if (candidate.kind === "video") {
        const relatedLecture = lectures.get(videoLectures[candidate.key]) ?? null;
        const nextCourseVideo = videos.get(candidate.key)?.isCourse
          ? (videos.get("programming-variables-arrays") ?? videoOrder[0] ?? null)
          : null;
        return { alternatives: [nextCourseVideo, relatedLecture, videoGuide(candidate.key, article?.openedQuestions), lab(videoLabs[candidate.key])] };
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
      return { alternatives: [guide, videoFor(lectureVideos[candidate.key]), relatedLab] };
    },
  };
}
