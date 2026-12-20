import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PORTAL_ROOT,
  MOCK_ROOT,
  QUICK_TRY_ROOT,
  QUICK_TRY_EXAMS_DIR,
  SECTION_ORDER,
  SECTION_TITLES,
  compareExamsSequential,
  examLabelFor,
  isPastExamEntry,
  loadCatalogEntries,
} from "./quick_try_lib.mjs";
import { buildEntry } from "./build_mock_exam_entry.mjs";

export function buildQuickTryIndex({ updateEntryHtml = true } = {}) {
  const catalogEntries = loadCatalogEntries(MOCK_ROOT);
  const byExamId = new Map(catalogEntries.map((x) => [x.exam.id, x]));

  if (!fs.existsSync(QUICK_TRY_EXAMS_DIR)) {
    fs.mkdirSync(QUICK_TRY_EXAMS_DIR, { recursive: true });
  }

  const examFiles = fs
    .readdirSync(QUICK_TRY_EXAMS_DIR)
    .filter((name) => name.endsWith(".json"));

  const loaded = examFiles.map((fileName) => {
    const filePath = path.join(QUICK_TRY_EXAMS_DIR, fileName);
    const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const catalogMeta = byExamId.get(data.examId);
    if (!catalogMeta) {
      throw Error(`Quick Try exam ${data.examId} is missing from catalog.json`);
    }
    return { fileName, data, catalogMeta };
  });

  loaded.sort((a, b) =>
    compareExamsSequential(a.catalogMeta.entry, b.catalogMeta.entry),
  );

  const exams = [];
  const items = [];
  const byKey = {};
  for (const type of ["all", "original", "past"]) {
    for (const sid of SECTION_ORDER) {
      byKey[`${type}:${sid}`] = 0;
    }
  }
  const byExamType = { all: 0, original: 0, past: 0 };

  const poolReportLines = [
    "# クイックトライ 問題プール一覧（自動生成）",
    "",
    "`scripts/build_quick_try_index.mjs` により `mock-exams/quick-try/exams/*.json` から生成されます。",
    "",
    "## 試験別・大問別問題数サマリ",
    "",
    "| 試験 | 種別 | 元の採点単位数 | 採用単位数 | 除外単位数 | 構成問題数 | 第1問 | 第2問A | 第2問B | 第3問 | 第4問 |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];

  let grandTotalUnits = 0;
  let grandAdoptedUnits = 0;
  let grandExcludedUnits = 0;
  let grandItems = 0;
  const grandSections = Object.fromEntries(SECTION_ORDER.map((s) => [s, 0]));

  for (const { fileName, data, catalogMeta } of loaded) {
    const { entry, exam } = catalogMeta;
    const examKind = isPastExamEntry(entry) ? "past" : "original";
    const examLabel = examLabelFor(entry);
    const dataFile = `quick-try/exams/${fileName}`;
    const sectionCounts = Object.fromEntries(SECTION_ORDER.map((s) => [s, 0]));

    const sortedItems = [...data.items].sort(
      (a, b) =>
        SECTION_ORDER.indexOf(a.sectionId) - SECTION_ORDER.indexOf(b.sectionId) ||
        a.order - b.order,
    );

    for (const item of sortedItems) {
      const units = item.scoringIds.map((sid) =>
        exam.scoring.find((u) => u.id === sid),
      );
      const maxPoints = units.reduce((sum, u) => sum + (u?.maxPoints || 0), 0);
      items.push({
        id: item.id,
        examId: exam.id,
        examVersion: exam.version,
        examKind,
        examLabel,
        examTitle: exam.title,
        sectionId: item.sectionId,
        sectionTitle: SECTION_TITLES[item.sectionId] || item.sectionTitle,
        order: item.order,
        questions: item.questions,
        scoringIds: item.scoringIds,
        fieldIds: item.fieldIds,
        fieldLabels: item.fieldLabels,
        title: item.title,
        maxPoints,
        dataFile,
      });
      sectionCounts[item.sectionId] = (sectionCounts[item.sectionId] || 0) + 1;
      byKey[`all:${item.sectionId}`]++;
      byKey[`${examKind}:${item.sectionId}`]++;
      byExamType.all++;
      byExamType[examKind]++;
    }

    exams.push({
      examId: exam.id,
      examVersion: exam.version,
      examKind,
      examLabel,
      examTitle: exam.title,
      examManifest: entry.manifest,
      dataFile,
      itemCount: sortedItems.length,
      sectionCounts,
    });

    const adoptedUnits = data.curationLog.filter(
      (c) => c.status === "adopted",
    ).length;
    const excludedUnits = data.curationLog.filter(
      (c) => c.status === "excluded",
    ).length;
    grandTotalUnits += exam.scoring.length;
    grandAdoptedUnits += adoptedUnits;
    grandExcludedUnits += excludedUnits;
    grandItems += sortedItems.length;
    for (const sid of SECTION_ORDER) grandSections[sid] += sectionCounts[sid];

    poolReportLines.push(
      `| ${examLabel} | ${examKind === "past" ? "過去問" : "オリジナル"} | ${exam.scoring.length} | ${adoptedUnits} | ${excludedUnits} | ${sortedItems.length} | ${sectionCounts.q1} | ${sectionCounts.q2a} | ${sectionCounts.q2b} | ${sectionCounts.q3} | ${sectionCounts.q4} |`,
    );
  }

  poolReportLines.push(
    `| **合計** | — | **${grandTotalUnits}** | **${grandAdoptedUnits}** | **${grandExcludedUnits}** | **${grandItems}** | **${grandSections.q1}** | **${grandSections.q2a}** | **${grandSections.q2b}** | **${grandSections.q3}** | **${grandSections.q4}** |`,
    "",
  );

  for (const { data, catalogMeta } of loaded) {
    const label = examLabelFor(catalogMeta.entry);
    const itemsById = new Map(data.items.map((it) => [it.id, it]));
    poolReportLines.push(
      `## ${label}（${catalogMeta.exam.title}）`,
      "",
      "| 大問 | 元の問 | 採点単位ID | 解答欄 | 判定 | クイックトライID | 採用・除外・統合の理由 |",
      "| --- | --- | --- | --- | --- | --- | --- |",
    );
    for (const log of data.curationLog) {
      const item = log.itemId ? itemsById.get(log.itemId) : null;
      const statusLabel =
        log.status === "excluded"
          ? "除外"
          : item && item.scoringIds.length > 1
            ? "統合採用"
            : "採用";
      const reasonParts = [log.reason];
      if (item?.mergeReason) reasonParts.push(`（統合理由：${item.mergeReason}）`);
      poolReportLines.push(
        `| ${SECTION_TITLES[log.sectionId] || log.sectionId} | 問${log.question} | \`${log.scoringId}\` | ${(log.fieldLabels || []).join("・")} | ${statusLabel} | ${log.itemId ? `\`${log.itemId}\`` : "—"} | ${reasonParts.join("")} |`,
      );
    }
    poolReportLines.push("");
  }

  const itemIdsByKey = {};
  for (const type of ["original", "past"]) {
    for (const sid of SECTION_ORDER) {
      itemIdsByKey[`${type}:${sid}`] = items
        .filter((it) => it.examKind === type && it.sectionId === sid)
        .map((it) => it.id);
    }
  }

  const indexData = {
    schemaVersion: 1,
    summary: {
      total: items.length,
      byExamType,
      byKey,
      itemIdsByKey,
    },
    exams,
    items,
  };

  const runtimeRoot = path.join(QUICK_TRY_ROOT, "runtime");
  fs.rmSync(runtimeRoot, { recursive: true, force: true });
  fs.mkdirSync(runtimeRoot, { recursive: true });

  const pickFragments = (htmlList, allFragments = {}) => {
    const out = {};
    for (const html of htmlList) {
      const text = String(html || "");
      for (const m of text.matchAll(/<!--\s*@fragment:([A-Za-z0-9_-]+)\s*-->/g)) {
        const key = m[1];
        if (Object.hasOwn(allFragments, key) && !Object.hasOwn(out, key)) {
          out[key] = allFragments[key];
        }
      }
    }
    return out;
  };

  let runtimeChunkCount = 0;
  for (const { data, catalogMeta } of loaded) {
    const { entry, exam } = catalogMeta;
    const examKind = isPastExamEntry(entry) ? "past" : "original";
    const examLabel = examLabelFor(entry);
    const examRuntimeDir = path.join(runtimeRoot, exam.id);
    const allFragments = data.sharedFragments || {};
    const sectionAssets = data.sectionAssets || {};

    for (const sid of SECTION_ORDER) {
      const secItems = (data.items || [])
        .filter((it) => it.sectionId === sid)
        .sort((a, b) => Number(a.order) - Number(b.order));
      if (!secItems.length) continue;
      const sa = sectionAssets[sid];
      if (!sa) {
        throw Error(`Missing sectionAssets[${sid}] for exam ${exam.id}`);
      }
      fs.mkdirSync(examRuntimeDir, { recursive: true });

      const problemFragments = pickFragments(
        secItems.map((it) => it.problemHtml),
        allFragments,
      );
      const explanationFragments = pickFragments(
        secItems.map((it) => it.explanationHtml),
        allFragments,
      );

      const problemChunk = {
        schemaVersion: 1,
        examId: exam.id,
        examVersion: exam.version,
        examKind,
        examLabel,
        examTitle: exam.title,
        sectionId: sid,
        sectionAsset: {
          baseHref: sa.baseHref,
          problemHead: sa.problemHead,
          problemBodyAttrs: sa.problemBodyAttrs,
          problemWrap: sa.problemWrap,
        },
        sharedFragments: problemFragments,
        items: secItems.map(({ source, explanationHtml, ...rest }) => rest),
      };

      const explanationChunk = {
        schemaVersion: 1,
        examId: exam.id,
        examVersion: exam.version,
        sectionId: sid,
        sectionAsset: {
          baseHref: sa.baseHref,
          solutionHead: sa.solutionHead,
          solutionBodyAttrs: sa.solutionBodyAttrs,
          solutionWrap: sa.solutionWrap,
        },
        sharedFragments: explanationFragments,
        explanations: Object.fromEntries(
          secItems.map((it) => [it.id, it.explanationHtml]),
        ),
      };

      fs.writeFileSync(
        path.join(examRuntimeDir, `${sid}.problem.json`),
        JSON.stringify(problemChunk),
      );
      fs.writeFileSync(
        path.join(examRuntimeDir, `${sid}.explanation.json`),
        JSON.stringify(explanationChunk),
      );
      runtimeChunkCount += 2;
    }
  }

  fs.writeFileSync(
    path.join(QUICK_TRY_ROOT, "index.json"),
    JSON.stringify(indexData, null, 2) + "\n",
  );

  const reportDir = path.join(PORTAL_ROOT, "docs", "mock-exams");
  fs.mkdirSync(reportDir, { recursive: true });
  fs.writeFileSync(
    path.join(reportDir, "QUICK-TRY-POOL.md"),
    poolReportLines.join("\n"),
  );

  if (updateEntryHtml) {
    buildEntry();
  }

  return { ...indexData, runtimeChunkCount };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const indexData = buildQuickTryIndex({
    updateEntryHtml: !process.argv.includes("--no-entry"),
  });
  console.log(
    `Built quick-try index: ${indexData.items.length} items across ${indexData.exams.length} exams`,
  );
}
