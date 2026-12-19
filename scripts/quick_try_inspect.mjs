import fs from "node:fs";
import path from "node:path";
import {
  MOCK_ROOT,
  loadCatalogEntries,
  extractMatchingReadingElements,
} from "./quick_try_lib.mjs";

const args = process.argv.slice(2);
const targetExamId = args.find((a) => !a.startsWith("--"));
const targetSection = args.includes("--section")
  ? args[args.indexOf("--section") + 1]
  : null;
const showRawHtml = args.includes("--html");

const entries = loadCatalogEntries(MOCK_ROOT);
const selected = targetExamId
  ? entries.filter((e) => e.exam.id === targetExamId)
  : entries;

if (!selected.length) {
  console.error(`Exam not found: ${targetExamId}`);
  process.exit(1);
}

const stripHtml = (s) =>
  s
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " [SVG] ")
    .replace(/<img[^>]*alt=["']([^"']*)["'][^>]*>/gi, " [IMG:$1] ")
    .replace(/<img[^>]*src=["']([^"']*)["'][^>]*>/gi, " [IMG:$1] ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h\d|figcaption|caption|fieldset|section)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();

for (const { exam, examDir } of selected) {
  console.log(`=== ${exam.id} v${exam.version}: ${exam.title} ===`);
  for (const section of exam.sections) {
    if (targetSection && section.id !== targetSection) continue;
    const pHtml = fs.readFileSync(
      path.join(examDir, section.screenProblem || section.problem),
      "utf8",
    );
    const sHtml = fs.readFileSync(
      path.join(examDir, section.screenSolution || section.solution),
      "utf8",
    );
    console.log(`\n--- Section ${section.id} (${section.title}, ${section.maxPoints}pt) ---`);
    const units = exam.scoring.filter((u) => u.sectionId === section.id);
    for (const u of units) {
      const fields = u.fields.map((fid) =>
        exam.fields.find((f) => f.id === fid),
      );
      const labels = fields.map((f) => f.label).join("・");
      console.log(
        `\n  [${u.id}] Q${u.question} ${labels} (${u.maxPoints}pt, ${u.rule.kind})`,
      );
      for (const f of fields) {
        if (f.type === "choice") {
          console.log(
            `    Field ${f.id} (${f.label}): ${f.choices.map((c) => `${c.value}:${c.text}`).join(" | ")}`,
          );
        } else {
          console.log(
            `    Field ${f.id} (${f.label}): text allowed=${f.allowed}`,
          );
        }
      }
      console.log(`    Rule: ${JSON.stringify(u.rule)}`);
      const pBlocks = extractMatchingReadingElements(pHtml, [u.id]);
      const sBlocks = extractMatchingReadingElements(sHtml, [u.id]);
      if (showRawHtml) {
        console.log("    Problem HTML blocks:\n" + pBlocks.join("\n---\n"));
        console.log("    Solution HTML blocks:\n" + sBlocks.join("\n---\n"));
      } else {
        console.log(
          "    Problem text:\n      " +
            stripHtml(pBlocks.join("\n")).replace(/\n/g, "\n      "),
        );
        console.log(
          "    Solution text:\n      " +
            stripHtml(sBlocks.join("\n")).replace(/\n/g, "\n      "),
        );
      }
    }
  }
}
