import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MOCK_ROOT,
  QUICK_TRY_EXAMS_DIR,
  computeScoringSliceHash,
  computeUnitHtmlHash,
  loadCatalogEntries,
  sha256,
} from "./quick_try_lib.mjs";

export function checkQuickTryUpdates({ examId = null } = {}) {
  const catalogEntries = loadCatalogEntries(MOCK_ROOT);
  const byExamId = new Map(catalogEntries.map((x) => [x.exam.id, x]));
  const reports = [];

  if (!fs.existsSync(QUICK_TRY_EXAMS_DIR)) return reports;

  const files = fs
    .readdirSync(QUICK_TRY_EXAMS_DIR)
    .filter((f) => f.endsWith(".json"))
    .filter((f) => !examId || f === `${examId}.json`)
    .sort();

  for (const fileName of files) {
    const data = JSON.parse(
      fs.readFileSync(path.join(QUICK_TRY_EXAMS_DIR, fileName), "utf8"),
    );
    const cat = byExamId.get(data.examId);
    if (!cat) {
      reports.push({
        examId: data.examId,
        itemId: null,
        flags: ["MISSING_IN_CATALOG"],
      });
      continue;
    }
    const { exam, examDir } = cat;
    const htmlCache = new Map();
    const readCached = (rel) => {
      if (!htmlCache.has(rel)) {
        const text = fs.readFileSync(path.join(examDir, rel), "utf8");
        htmlCache.set(rel, { text, sha: sha256(text) });
      }
      return htmlCache.get(rel);
    };

    for (const item of data.items || []) {
      const src = item.source || {};
      const sec = exam.sections.find((s) => s.id === item.sectionId);
      const flags = [];
      if (src.examVersion !== exam.version || data.examVersion !== exam.version) {
        flags.push("NEW_EXAM_VERSION");
      }
      const curScoreSha = computeScoringSliceHash(exam, item.scoringIds, item.fieldIds);
      if (src.examScoringSha256 !== curScoreSha) {
        flags.push("NEEDS_REVIEW_SCORING");
      }
      if (sec) {
        const pInfo = readCached(sec.screenProblem || sec.problem);
        const sInfo = readCached(sec.screenSolution || sec.solution);
        const unitPSha = computeUnitHtmlHash(pInfo.text, item.scoringIds);
        const unitSSha = computeUnitHtmlHash(sInfo.text, item.scoringIds);
        if (src.unitProblemSha256 !== unitPSha) {
          flags.push("NEEDS_REVIEW_PROBLEM");
        } else if (src.problemSha256 !== pInfo.sha) {
          flags.push("CHECK_SECTION_CONTEXT");
        }
        if (src.unitSolutionSha256 !== unitSSha) {
          flags.push("NEEDS_REVIEW_EXPLANATION");
        } else if (src.solutionSha256 !== sInfo.sha) {
          flags.push("CHECK_SOLUTION_CONTEXT");
        }
      } else {
        flags.push("MISSING_SECTION");
      }

      if (flags.length) {
        reports.push({
          examId: exam.id,
          examVersion: exam.version,
          itemId: item.id,
          scoringIds: item.scoringIds,
          flags,
        });
      }
    }
  }
  return reports;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  const examId = args.includes("--exam")
    ? args[args.indexOf("--exam") + 1]
    : null;
  const reports = checkQuickTryUpdates({ examId });
  if (!reports.length) {
    console.log("PASS: All Quick Try items match current source exams; no review needed.");
  } else {
    console.log(`Found ${reports.length} Quick Try item(s) affected by source changes:`);
    for (const r of reports) {
      console.log(
        `  - ${r.itemId || r.examId} (${(r.scoringIds || []).join(",")}): ${r.flags.join(", ")}`,
      );
    }
    if (args.includes("--strict")) process.exit(1);
  }
}
