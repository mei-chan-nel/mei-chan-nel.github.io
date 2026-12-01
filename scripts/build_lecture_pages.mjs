import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, "..");
const lectureDir = path.join(root, "LectureNote");
const fields = {
  society: "情報社会",
  digital: "デジタル",
  network: "ネットワーク",
  statistics: "統計",
  programming: "プログラミング"
};
const checkOnly = process.argv.includes("--check");
const termTags = new Set(JSON.parse(fs.readFileSync(path.join(root, "data", "term-tag-list.json"), "utf8")));
const contentStartMarker = "<!-- lecture-content:generated:start -->";
const contentEndMarker = "<!-- lecture-content:generated:end -->";
const adsenseLoader = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-6257644709224446";
const manualAdsLoader = "../assets/manual-ads.js?v=2026080901";
const manualAdPattern = /^[ \t]*<div class="manual-ad-slot manual-ad-slot--article" data-manual-ad="article" data-ad-after-section="\d+" hidden><\/div>\r?\n?/gm;

const decodeHtml = (value) => value
  .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
  .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))
  .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (match, name) => ({
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    "#39": "'",
    nbsp: "\u00a0"
  }[name] ?? match));
const plainText = (value) => decodeHtml(value.replace(/<[^>]+>/g, "")).trim();

const occurrences = (text, needle) => text.split(needle).length - 1;

const normalizeManualAds = (field, html) => {
  const startMarkerIndex = html.indexOf(contentStartMarker);
  const endMarkerIndex = html.indexOf(contentEndMarker);
  if (startMarkerIndex < 0 || endMarkerIndex < 0 || endMarkerIndex <= startMarkerIndex) {
    throw new Error(`${field}: static lecture boundary markers are missing or out of order`);
  }

  const regionStart = startMarkerIndex + contentStartMarker.length;
  let region = html.slice(regionStart, endMarkerIndex).replace(manualAdPattern, "");
  const sectionStarts = [...region.matchAll(/^[ \t]*<section class="lecture-section"/gm)];
  const positions = [];
  for (let afterSection = 3; afterSection < sectionStarts.length; afterSection += 3) {
    positions.push(afterSection);
  }

  for (const afterSection of [...positions].reverse()) {
    const insertAt = sectionStarts[afterSection].index;
    const slot = `        <div class="manual-ad-slot manual-ad-slot--article" data-manual-ad="article" data-ad-after-section="${afterSection}" hidden></div>\n`;
    region = `${region.slice(0, insertAt)}${slot}${region.slice(insertAt)}`;
  }

  return `${html.slice(0, regionStart)}${region}${html.slice(endMarkerIndex)}`;
};

const validateManualAds = (field, html, sectionCount) => {
  if (occurrences(html, adsenseLoader) !== 1) {
    throw new Error(`${field}: AdSense common loader must appear exactly once`);
  }
  if (occurrences(html, manualAdsLoader) !== 1) {
    throw new Error(`${field}: manual ad initializer must appear exactly once`);
  }
  if (html.includes('<ins class="adsbygoogle"')) {
    throw new Error(`${field}: generated HTML must leave ad-unit creation to manual-ads.js`);
  }

  const startMarkerIndex = html.indexOf(contentStartMarker) + contentStartMarker.length;
  const endMarkerIndex = html.indexOf(contentEndMarker);
  const region = html.slice(startMarkerIndex, endMarkerIndex);
  const actualPositions = [...region.matchAll(/data-ad-after-section="(\d+)"/g)].map((match) => Number(match[1]));
  const expectedPositions = [];
  for (let afterSection = 3; afterSection < sectionCount; afterSection += 3) {
    expectedPositions.push(afterSection);
  }
  if (JSON.stringify(actualPositions) !== JSON.stringify(expectedPositions)) {
    throw new Error(`${field}: expected lecture ad positions ${expectedPositions.join(", ")}, found ${actualPositions.join(", ")}`);
  }
};

const validatePage = (field, label, html) => {
  if (!html.includes(`<h1 id="hero-title">${label}</h1>`)) {
    throw new Error(`${field}: the page heading must be the field name`);
  }
  const sections = [...html.matchAll(
    /<section class="lecture-section" id="([^"]+)"[^>]*>\s*<header class="section-heading">\s*<span class="section-number">(\d+)<\/span>\s*<h2 id="[^"]+">([\s\S]*?)<\/h2>\s*<\/header>/g
  )].map((match) => ({ id: match[1], number: match[2], title: plainText(match[3]) }));
  const navMatch = html.match(/<div class="section-nav" id="section-nav">([\s\S]*?)<\/div>/);
  const navItems = navMatch
    ? [...navMatch[1].matchAll(/<a href="#([^"]+)"><span>(\d+)<\/span>\s*([\s\S]*?)<\/a>/g)]
      .map((match) => ({ id: match[1], number: match[2], title: plainText(match[3]) }))
    : [];
  if (
    !sections.length
    || sections.length !== occurrences(html, '<section class="lecture-section"')
    || JSON.stringify(navItems) !== JSON.stringify(sections)
  ) {
    throw new Error(`${field}: section headings and table of contents must match`);
  }
  const registryIndex = html.indexOf('<script src="../assets/term-guides.js"></script>');
  const scriptIndex = html.indexOf('<script src="./lecture.js');
  if (registryIndex < 0 || scriptIndex < registryIndex) {
    throw new Error(`${field}: the term registry must load before the lecture script`);
  }
  for (const [, value] of html.matchAll(/\bdata-term-tags="([^"]*)"/g)) {
    const tags = decodeHtml(value).split("|");
    for (const tag of tags) {
      if (!termTags.has(tag)) throw new Error(`${field}: unknown term tag ${JSON.stringify(tag)}`);
    }
  }
  if (/\{\{[^{}]+\}\}/.test(html)) throw new Error(`${field}: unresolved cloze marker remains`);
  // Video dimensions alone do not reserve a ratio before lazy metadata loads.
  for (const [tag] of html.matchAll(/<video\b[^>]*>/g)) {
    const width = Number(tag.match(/\bwidth="(\d+)"/)?.[1]);
    const height = Number(tag.match(/\bheight="(\d+)"/)?.[1]);
    const ratio = tag.match(/--media-aspect:\s*(\d+)\s*\/\s*(\d+)/);
    if (!width || !height || !ratio || Number(ratio[1]) * height !== Number(ratio[2]) * width) {
      throw new Error(`${field}: video must reserve --media-aspect matching its width and height`);
    }
  }
  const ids = [...html.matchAll(/<[a-z][^>]*\sid="([^"]+)"[^>]*>/gi)].map((match) => match[1]);
  const duplicateIds = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
  if (duplicateIds.length) throw new Error(`${field}: duplicate IDs: ${duplicateIds.join(", ")}`);
  return sections.length;
};

for (const [field, label] of Object.entries(fields)) {
  const htmlPath = path.join(lectureDir, `${field}.html`);
  const currentHtml = fs.readFileSync(htmlPath, "utf8");
  const html = normalizeManualAds(field, currentHtml);
  if (checkOnly && html !== currentHtml) {
    throw new Error(`${field}: manual ad positions are stale; run node scripts/build_lecture_pages.mjs`);
  }
  if (!checkOnly && html !== currentHtml) {
    fs.writeFileSync(htmlPath, html, "utf8");
  }
  const sectionCount = validatePage(field, label, html);
  validateManualAds(field, html, sectionCount);
}

console.log(`${checkOnly ? "Verified" : "Normalized and verified"} ${Object.keys(fields).length} lecture pages against their tables of contents, term registry, and manual ad rules.`);
