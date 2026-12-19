import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PORTAL_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
export const MOCK_ROOT = path.join(PORTAL_ROOT, "mock-exams");
export const QUICK_TRY_ROOT = path.join(MOCK_ROOT, "quick-try");
export const QUICK_TRY_EXAMS_DIR = path.join(QUICK_TRY_ROOT, "exams");

export const SECTION_ORDER = ["q1", "q2a", "q2b", "q3", "q4"];
export const SECTION_TITLES = {
  q1: "第1問",
  q2a: "第2問A",
  q2b: "第2問B",
  q3: "第3問",
  q4: "第4問",
};

export function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function canonicalJson(value) {
  return JSON.stringify(value, (_, v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, v[k]]),
      );
    }
    return v;
  });
}

export function isPastExamEntry(entry) {
  return (
    entry.kind === "past" || /^\d{4}(?:Honshi|Tuishi)$/.test(String(entry.id))
  );
}

export function examLabelFor(entry) {
  if (entry.shortTitle) return entry.shortTitle;
  const past = /^(\d{4})(Honshi|Tuishi)$/.exec(entry.id);
  if (past) {
    return `${past[1]}年度 ${past[2] === "Honshi" ? "本試験" : "追・再試験"}`;
  }
  return `No.${entry.id}`;
}

export function compareExamsSequential(a, b) {
  const pastA = isPastExamEntry(a) ? 1 : 0;
  const pastB = isPastExamEntry(b) ? 1 : 0;
  if (pastA !== pastB) return pastA - pastB;
  return String(a.id).localeCompare(String(b.id), "en", { numeric: true });
}

export function loadCatalogEntries(mockRoot = MOCK_ROOT) {
  const catalog = JSON.parse(
    fs.readFileSync(path.join(mockRoot, "catalog.json"), "utf8"),
  );
  return catalog.map((entry) => {
    const manifestPath = path.join(mockRoot, entry.manifest);
    const exam = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    return {
      entry,
      exam,
      manifestPath,
      examDir: path.dirname(manifestPath),
    };
  });
}

export function extractHeadAndBody(html) {
  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html);
  const rawHead = headMatch ? headMatch[1] : "";
  const cleanedHead = rawHead
    .replace(/<meta\b[^>]*>/gi, "")
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, "")
    .replace(/<link\b[^>]*\brel=["']?icon["']?[^>]*>/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const bodyMatch = /<body([^>]*)>/i.exec(html);
  const bodyAttrs = bodyMatch ? bodyMatch[1].trim() : "";
  return { head: cleanedHead, bodyAttrs };
}

export function detectSectionWrappers(problemHtml, solutionHtml, sectionId) {
  const pBody = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(problemHtml)?.[1]?.trim() || "";
  const sBody = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(solutionHtml)?.[1]?.trim() || "";

  let problemWrap = ['<section class="sheet">', "</section>"];
  if (pBody.startsWith('<main class="book">')) {
    problemWrap = [
      '<main class="book"><section class="page"><div class="page-body">',
      "</div></section></main>",
    ];
  } else if (pBody.startsWith("<main><section class=\"page\"")) {
    problemWrap = [
      '<main><section class="page"><div class="page-body">',
      "</div></section></main>",
    ];
  } else if (/^<article\b[^>]*class="[^"]*\bpage\b/i.test(pBody)) {
    problemWrap = ['<article class="page">', "</article>"];
  } else if (/^<section\b[^>]*class="[^"]*\bpage\b/i.test(pBody)) {
    if (pBody.includes('<div class="page-body"')) {
      problemWrap = [
        '<section class="page"><div class="page-body">',
        "</div></section>",
      ];
    } else {
      problemWrap = ['<section class="page">', "</section>"];
    }
  } else if (pBody.includes('<div class="content">')) {
    problemWrap = [
      '<section class="sheet"><div class="content">',
      "</div></section>",
    ];
  }

  let solutionWrap = ['<main class="solution">', "</main>"];
  if (sBody.startsWith('<main class="solution">')) {
    solutionWrap = ['<main class="solution">', "</main>"];
  } else if (sBody.startsWith("<main>")) {
    solutionWrap = ["<main>", "</main>"];
  } else if (/^<section\b[^>]*class="[^"]*\bsheet\b/i.test(sBody)) {
    solutionWrap = ['<section class="sheet">', "</section>"];
  }

  if (sectionId === "q2b" && sBody.startsWith("<main>") && !sBody.includes("solution-unit-heading")) {
    solutionWrap = ["<main>", "</main>"];
  }
  return { problemWrap, solutionWrap };
}

export function extractSectionAssets(examDir, section, examId, examVersion) {
  const pRel = section.screenProblem || section.problem;
  const sRel = section.screenSolution || section.solution;
  const pHtml = fs.readFileSync(path.join(examDir, pRel), "utf8");
  const sHtml = fs.readFileSync(path.join(examDir, sRel), "utf8");
  const pMeta = extractHeadAndBody(pHtml);
  const sMeta = extractHeadAndBody(sHtml);
  const wrappers = detectSectionWrappers(pHtml, sHtml, section.id);
  return {
    baseHref: `exams/${examId}/${examVersion}/${path.posix.dirname(pRel)}/`,
    problemHead: pMeta.head,
    problemBodyAttrs: pMeta.bodyAttrs || `data-section="${section.id}"`,
    problemWrap: wrappers.problemWrap,
    solutionHead: sMeta.head,
    solutionBodyAttrs: sMeta.bodyAttrs || `data-section="${section.id}"`,
    solutionWrap: wrappers.solutionWrap,
    problemFile: pRel,
    solutionFile: sRel,
    problemSha256: sha256(pHtml),
    solutionSha256: sha256(sHtml),
    problemHtml: pHtml,
    solutionHtml: sHtml,
  };
}

export function computeScoringSliceHash(exam, scoringIds, fieldIds) {
  const scoringSet = new Set(scoringIds);
  const fieldSet = new Set(fieldIds);
  const sectionIds = new Set(
    exam.scoring.filter((u) => scoringSet.has(u.id)).map((u) => u.sectionId),
  );
  const slice = {
    sections: exam.sections
      .filter((s) => sectionIds.has(s.id))
      .map((s) => ({ id: s.id, title: s.title, maxPoints: s.maxPoints })),
    fields: exam.fields
      .filter((f) => fieldSet.has(f.id))
      .sort((a, b) => a.id.localeCompare(b.id)),
    scoring: exam.scoring
      .filter((u) => scoringSet.has(u.id))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
  return sha256(canonicalJson(slice));
}

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

/**
 * Extracts outer HTML of top-level matching elements carrying data-reading-units or data-reading-for
 * that intersect any id in scoringIds.
 */
export function extractMatchingReadingElements(html, scoringIds) {
  const idSet = new Set(scoringIds);
  const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  const content = bodyMatch ? bodyMatch[1] : html;
  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)(\s+(?:[^"'<>]|"[^"]*"|'[^']*')*)?\s*\/?>/g;
  const stack = [];
  const matches = [];
  let match;
  while ((match = tagRegex.exec(content)) !== null) {
    const raw = match[0];
    const tag = match[1].toLowerCase();
    const isClose = raw.startsWith("</");
    const isSelfClosing = raw.endsWith("/>") || VOID_TAGS.has(tag);

    if (isClose) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          const popped = stack.splice(i)[0];
          if (popped.matched) {
            matches.push(content.slice(popped.start, match.index + raw.length));
          }
          break;
        }
      }
      continue;
    }

    const attrs = match[2] || "";
    const ru = /\bdata-reading-units=["']([^"']*)["']/i.exec(attrs)?.[1] || "";
    const rf = /\bdata-reading-for=["']([^"']*)["']/i.exec(attrs)?.[1] || "";
    const cls = /\bclass=["']([^"']*)["']/i.exec(attrs)?.[1] || "";
    const isPageWrapper =
      tag === "main" ||
      tag === "article" ||
      (tag === "section" && /\b(?:sheet|page)\b/.test(cls) && !/\bexplanation-unit\b/.test(cls)) ||
      (tag === "div" && /\b(?:page-body|content)\b/.test(cls));
    const tokens = [...ru.split(/\s+/), ...rf.split(/\s+/)].filter(Boolean);
    const matched = !isPageWrapper && tokens.some((t) => idSet.has(t));

    if (isSelfClosing) {
      if (matched) matches.push(raw);
    } else {
      stack.push({ tag, start: match.index, matched });
    }
  }
  return matches;
}

export function computeUnitHtmlHash(html, scoringIds) {
  const blocks = extractMatchingReadingElements(html, scoringIds)
    .map((s) => s.replace(/\s+/g, " ").trim());
  return sha256(canonicalJson(blocks));
}

export function expandQuickTryHtml(html, sharedFragments = {}) {
  return String(html || "").replace(
    /<!--\s*@fragment:([A-Za-z0-9_-]+)\s*-->/g,
    (_, key) => {
      if (!Object.hasOwn(sharedFragments, key)) {
        throw Error(`Missing shared fragment: ${key}`);
      }
      return sharedFragments[key];
    },
  );
}

export function buildSourceProvenance(exam, sectionAssets, scoringIds, fieldIds) {
  const firstUnit = exam.scoring.find((u) => scoringIds.includes(u.id));
  const sec = sectionAssets[firstUnit.sectionId];
  return {
    examManifest: `exams/${exam.id}/${exam.version}/exam.json`,
    examVersion: exam.version,
    problemFile: sec.problemFile,
    solutionFile: sec.solutionFile,
    problemSha256: sec.problemSha256,
    solutionSha256: sec.solutionSha256,
    examScoringSha256: computeScoringSliceHash(exam, scoringIds, fieldIds),
    unitProblemSha256: computeUnitHtmlHash(sec.problemHtml, scoringIds),
    unitSolutionSha256: computeUnitHtmlHash(sec.solutionHtml, scoringIds),
  };
}
