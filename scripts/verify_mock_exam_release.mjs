// Checks the deployed static files. --rpc-write explicitly enables the existing
// connection-check scenario, which writes only a fresh qa_mock_<UUID> exam ID.
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { fetchStats } from "../mock-exams/engine/stats.mjs";
import { runRpcVerification } from "../mock-exams/tests/rpc-scenario.mjs";

const root = new URL("../", import.meta.url);
const origin = "https://mei-chan-nel.com/";
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index < 0 ? fallback : args[index + 1];
};
const waitSeconds = Number(option("--wait-seconds", "0"));
if (!Number.isFinite(waitSeconds) || waitSeconds < 0 || waitSeconds > 900)
  throw Error("--wait-seconds must be between 0 and 900");
const reportPath = option("--report", null);
const report = {
  at: new Date().toISOString(),
  origin,
  revision: process.env.GITHUB_SHA || null,
  passed: false,
  files: [],
};
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const readJSON = async (path) =>
  JSON.parse(await readFile(new URL(path, root)));

try {
  const catalog = await readJSON("mock-exams/catalog.json");
  const paths = new Set([
    "index.html",
    "about.html",
    "study-guide.html",
    "privacy.html",
    "sitemap.html",
    "sitemap.xml",
    ...(await readJSON("docs/video-library-build.json")).learning_pages,
    "data/video-curriculum.json",
    "assets/reading-links.js",
    "assets/reading-selection.js",
    "assets/reading-route.js",
    "assets/reader-sheets.js",
    "assets/reader-lab.js",
    "assets/question-stats.mjs",
    "assets/study-data.mjs",
    "assets/site-header.js",
    "assets/term-index.js",
    "assets/term-ranking-worker.js",
    "assets/term-reading.js",
    "lab/navigation.mjs",
    "lab/help/launcher.mjs",
    "data/reader-questions.json",
    "data/reader-pools/term-binary.json",
    "assets/atlas-reader.js",
    "assets/content-reader.js",
    "assets/atlas-reader.css",
    "assets/site.css",
    "assets/home.css",
    "assets/home-icons.webp",
    "assets/video-reader.js",
    "assets/term-reader.js",
    "assets/term-page.css",
    "terms/dns/index.html",
    "LectureNote/network-dns.html",
    "LectureNote/lecture.js",
    "LectureNote/lecture-note.css",
    "terms/index.html",
    "program-trace/video-program-data.js",
    "mock-exams/index.html",
    "mock-exams/app.mjs",
    "mock-exams/entry.mjs",
    "mock-exams/ui/catalog-page.mjs",
    "mock-exams/ui/book-document.mjs",
    "mock-exams/ui/book-frame.mjs",
    "mock-exams/ui/media-viewer.mjs",
    "mock-exams/ui/interleaved-reading.mjs",
    "mock-exams/app.css",
    "mock-exams/analytics.mjs",
    "assets/site-analytics.js",
    "mock-exams/booklet.css",
    "mock-exams/catalog.json",
    "mock-exams/engine/stats.mjs",
    "mock-exams/engine/submission.mjs",
    "mock-exams/engine/prefetch.mjs",
    "mock-exams/engine/quick-try.mjs",
    "mock-exams/engine/quick-try-launch.mjs",
    "mock-exams/ui/quick-try-view.mjs",
    "mock-exams/ui/quick-try-history.mjs",
    "mock-exams/quick-try/index.json",
  ]);
  for (const entry of catalog) {
    const manifest = "mock-exams/" + entry.manifest;
    paths.add(manifest);
    const directory = manifest.slice(0, manifest.lastIndexOf("/") + 1);
    const exam = await readJSON(manifest);
    for (const section of exam.sections) {
      paths.add(directory + (section.screenProblem || section.problem));
      paths.add(directory + (section.screenSolution || section.solution));
    }
    if (exam.id === "002") paths.add(directory + "no002.css");
    paths.add(directory + "problem.pdf");
    paths.add(directory + "solution.pdf");
  }
  const quickTryIndex = await readJSON("mock-exams/quick-try/index.json");
  for (const qtExam of quickTryIndex.exams || []) {
    if (qtExam.dataFile) paths.add("mock-exams/" + qtExam.dataFile);
    for (const [sid, count] of Object.entries(qtExam.sectionCounts || {})) {
      if (Number(count) > 0) {
        paths.add(`mock-exams/quick-try/runtime/${qtExam.examId}/${sid}.problem.json`);
        paths.add(`mock-exams/quick-try/runtime/${qtExam.examId}/${sid}.explanation.json`);
      }
    }
  }
  const expected = await Promise.all(
    [...paths].map(async (path) => ({
      path,
      sha256: digest(await readFile(new URL(path, root))),
    })),
  );
  const deadline = Date.now() + waitSeconds * 1000;
  for (;;) {
    try {
      const verified = [];
      for (const file of expected) {
        const url = new URL(file.path, origin);
        url.searchParams.set("release", report.revision || report.at);
        const response = await fetch(url, {
          cache: "no-store",
          signal: AbortSignal.timeout(20000),
        });
        if (!response.ok) throw Error(`${file.path}: HTTP ${response.status}`);
        if (digest(Buffer.from(await response.arrayBuffer())) !== file.sha256)
          throw Error(`${file.path}: deployed content has not caught up`);
        verified.push(file);
      }
      report.files = verified;
      console.log(
        `PASS production: ${verified.length} published files match this release, including PDFs`,
      );
      break;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      console.log(`Waiting for GitHub Pages: ${error.message}`);
      await delay(Math.min(15000, deadline - Date.now()));
    }
  }
  // Verify CI-generated static question statistics without pinning a git SHA-256.
  const statsResponse = await fetch(
    new URL("data/question-stats.json?release=" + encodeURIComponent(report.revision || report.at), origin),
    { cache: "no-store", signal: AbortSignal.timeout(20000) },
  );
  if (!statsResponse.ok) throw Error(`data/question-stats.json: HTTP ${statsResponse.status}`);
  const statsJson = await statsResponse.json();
  if (
    typeof statsJson?.generatedAt !== "string" ||
    !statsJson.questions ||
    typeof statsJson.questions !== "object" ||
    Array.isArray(statsJson.questions) ||
    !Object.keys(statsJson.questions).length
  ) {
    throw Error("data/question-stats.json: invalid payload");
  }
  report.questionStats = {
    generatedAt: statsJson.generatedAt,
    count: Object.keys(statsJson.questions).length,
  };
  console.log(`PASS production static question stats (${report.questionStats.count} questions, generatedAt=${report.questionStats.generatedAt})`);
  // Verify CI-generated static mock-exam statistics without pinning a git SHA-256.
  const mockStatsResponse = await fetch(
    new URL("data/mock-exam-stats.json?release=" + encodeURIComponent(report.revision || report.at), origin),
    { cache: "no-store", signal: AbortSignal.timeout(20000) },
  );
  if (!mockStatsResponse.ok) throw Error(`data/mock-exam-stats.json: HTTP ${mockStatsResponse.status}`);
  const mockStatsJson = await mockStatsResponse.json();
  if (
    typeof mockStatsJson?.generatedAt !== "string" ||
    !mockStatsJson.exams ||
    typeof mockStatsJson.exams !== "object" ||
    Array.isArray(mockStatsJson.exams)
  ) {
    throw Error("data/mock-exam-stats.json: invalid payload");
  }
  for (const entry of catalog) {
    const key = `${entry.id}:${entry.version}`;
    if (!Array.isArray(mockStatsJson.exams[key])) {
      throw Error(`data/mock-exam-stats.json: missing edition ${key}`);
    }
  }
  report.mockExamStats = {
    generatedAt: mockStatsJson.generatedAt,
    editions: Object.keys(mockStatsJson.exams).length,
  };
  console.log(`PASS production static mock-exam stats (${report.mockExamStats.editions} editions, generatedAt=${report.mockExamStats.generatedAt})`);
  // Read current real statistics without changing them.
  report.statistics = [];
  for (const entry of catalog) {
    const exam = await readJSON("mock-exams/" + entry.manifest);
    const rows = await fetchStats(exam);
    report.statistics.push({
      examId: exam.id,
      version: exam.version,
      rows: rows.length,
    });
  }
  console.log("PASS production RPC reads using the existing publishable key");
  if (args.includes("--rpc-write")) {
    report.rpc = await runRpcVerification({ log: console.log });
    if (!report.rpc.passed)
      throw Error(report.rpc.error || "RPC scenario failed");
  }
  report.passed = true;
} catch (error) {
  report.error = error.message;
  console.error("FAIL release verification: " + error.message);
  process.exitCode = 1;
} finally {
  if (reportPath)
    await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
}
