import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  buildQuickTryItemsFromSummary,
  quickTryChunkPaths,
  resolveEffectiveQuickTrySettings,
  quickTryHistorySignature,
} from "../engine/quick-try.mjs";
import {
  shouldAutoPrefetch,
  fetchJsonCached,
  fetchTextCached,
  extractSubresourceUrls,
  prefetchExamSection,
  documentCache,
  warmedSubresources,
} from "../engine/prefetch.mjs";

const indexData = JSON.parse(
  fs.readFileSync(new URL("../quick-try/index.json", import.meta.url), "utf8"),
);
const catalog = JSON.parse(
  fs.readFileSync(new URL("../catalog.json", import.meta.url), "utf8"),
);

test("buildQuickTryItemsFromSummary matches index.json items and includes runtime chunk paths", () => {
  const rebuilt = buildQuickTryItemsFromSummary(indexData.summary, catalog);
  assert.equal(rebuilt.length, indexData.items.length);
  assert.deepEqual(
    rebuilt.map((x) => [x.id, x.examId, x.sectionId, x.order, x.examKind]),
    indexData.items.map((x) => [x.id, x.examId, x.sectionId, x.order, x.examKind]),
  );
  for (const item of rebuilt) {
    const paths = quickTryChunkPaths(item);
    assert.equal(
      paths.problemFile,
      `quick-try/runtime/${item.examId}/${item.sectionId}.problem.json`,
    );
    assert.equal(
      paths.explanationFile,
      `quick-try/runtime/${item.examId}/${item.sectionId}.explanation.json`,
    );
    assert.ok(
      fs.existsSync(new URL(`../${paths.problemFile}`, import.meta.url)),
      `Missing ${paths.problemFile}`,
    );
    assert.ok(
      fs.existsSync(new URL(`../${paths.explanationFile}`, import.meta.url)),
      `Missing ${paths.explanationFile}`,
    );
  }
});

test("resolveEffectiveQuickTrySettings resets empty wrong/unanswered filters and history signature changes", () => {
  const empty = resolveEffectiveQuickTrySettings(
    indexData.summary,
    { answerStatus: "wrong", examType: "all", sectionIds: ["q1"], order: "unit-random" },
    {},
  );
  assert.equal(empty.settings.answerStatus, "all");
  assert.equal(empty.pool.wrongCount, 0);
  const sig0 = quickTryHistorySignature({});
  const sig1 = quickTryHistorySignature({
    "001-q1-01": { attempts: 1, lastCorrect: false, lastAnsweredAt: 12345 },
  });
  assert.notEqual(sig0, sig1);
});

test("shouldAutoPrefetch respects saveData and slow connection types", () => {
  assert.equal(shouldAutoPrefetch({}), true);
  assert.equal(shouldAutoPrefetch({ connection: { saveData: false, effectiveType: "4g" } }), true);
  assert.equal(shouldAutoPrefetch({ connection: { saveData: true, effectiveType: "4g" } }), false);
  assert.equal(shouldAutoPrefetch({ connection: { saveData: false, effectiveType: "2g" } }), false);
  assert.equal(shouldAutoPrefetch({ connection: { saveData: false, effectiveType: "slow-2g" } }), false);
});

test("extractSubresourceUrls resolves stylesheets and external images while ignoring data URIs", () => {
  const html = `
    <link rel="stylesheet" href="../../../../booklet.css">
    <link href="../past-exam.css" rel="stylesheet">
    <link rel="icon" href="/favicon.svg">
    <img src="../assets/diagram.png" alt="ok">
    <img src="data:image/png;base64,AAAA" alt="skip">
    <img src="../assets/diagram.png" alt="dup">
  `;
  const res = extractSubresourceUrls(
    html,
    "https://mei-chan-nel.com/mock-exams/exams/2026Tuishi/1/screen/q1.html",
  );
  assert.deepEqual(res.styles, [
    "https://mei-chan-nel.com/mock-exams/booklet.css",
    "https://mei-chan-nel.com/mock-exams/exams/2026Tuishi/1/past-exam.css",
  ]);
  assert.deepEqual(res.images, [
    "https://mei-chan-nel.com/mock-exams/exams/2026Tuishi/1/assets/diagram.png",
  ]);
});

test("fetchJsonCached and fetchTextCached deduplicate successes and evict failures for retry", async () => {
  const jsonCache = new Map();
  let jsonCalls = 0;
  const jsonFetch = async () => {
    jsonCalls++;
    if (jsonCalls === 1) return { ok: false, status: 503 };
    return { ok: true, json: async () => ({ ok: true, n: jsonCalls }) };
  };
  await assert.rejects(() => fetchJsonCached(jsonCache, "https://x/a.json", "err", jsonFetch));
  assert.equal(jsonCache.size, 0);
  const first = await fetchJsonCached(jsonCache, "https://x/a.json", "err", jsonFetch);
  const second = await fetchJsonCached(jsonCache, "https://x/a.json", "err", jsonFetch);
  assert.deepEqual(first, { ok: true, n: 2 });
  assert.deepEqual(second, first);
  assert.equal(jsonCalls, 2);

  const textCache = new Map();
  let textCalls = 0;
  const textFetch = async () => {
    textCalls++;
    if (textCalls === 1) throw Error("network");
    return { ok: true, text: async () => "<p>ok</p>" };
  };
  await assert.rejects(() => fetchTextCached(textCache, "https://x/b.html", "err", textFetch));
  assert.equal(textCache.size, 0);
  assert.equal(await fetchTextCached(textCache, "https://x/b.html", "err", textFetch), "<p>ok</p>");
  assert.equal(await fetchTextCached(textCache, "https://x/b.html", "err", textFetch), "<p>ok</p>");
  assert.equal(textCalls, 2);
});

test("prefetchExamSection in problem mode never fetches solution HTML", async () => {
  const requested = [];
  const fakeFetch = async (url) => {
    requested.push(String(url));
    return {
      ok: true,
      text: async () =>
        '<link rel="stylesheet" href="../../../../booklet.css"><img src="../assets/fig.png">',
    };
  };
  const section = {
    id: "q2a",
    problem: "q2a.html",
    screenProblem: "screen/q2a.html",
    solution: "q2a-solution.html",
    screenSolution: "screen/q2a-solution.html",
  };
  documentCache.clear();
  warmedSubresources.clear();
  await prefetchExamSection({
    section,
    examBaseUrl: "https://example.test/mock-exams/exams/999/1/",
    mode: "problem",
    fetchImpl: fakeFetch,
    ImageCtor: undefined,
  });
  assert.ok(
    requested.some((u) => u.endsWith("/screen/q2a.html")),
    "Should fetch problem HTML",
  );
  assert.ok(
    requested.every((u) => !u.includes("solution")),
    `Problem prefetch must not fetch solutions: ${JSON.stringify(requested)}`,
  );
  documentCache.clear();
  warmedSubresources.clear();
});
