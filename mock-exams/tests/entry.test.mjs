import assert from "node:assert/strict";
import fs from "node:fs";
import { catalogMarkup } from "../ui/catalog-page.mjs";
const root = new URL("../", import.meta.url),
  catalog = JSON.parse(fs.readFileSync(new URL("catalog.json", root)));
const index = fs.readFileSync(new URL("index.html", root), "utf8");
const embedded = JSON.parse(
  index.match(
    /<script id="exam-catalog" type="application\/json">([\s\S]*?)<\/script>/,
  )[1],
);
assert.deepEqual(
  embedded,
  catalog,
  "First-paint data must match the registered catalog",
);
const summaryMatch = index.match(
  /<script id="quick-try-summary" type="application\/json">([\s\S]*?)<\/script>/,
);
assert.ok(summaryMatch, "First-paint HTML must embed quick-try-summary JSON");
const embeddedSummary = JSON.parse(summaryMatch[1]);
assert.equal(
  index.match(/<main id="app">([\s\S]*?)<\/main>/)[1],
  catalogMarkup(catalog, [], undefined, null, { summary: embeddedSummary }),
);
assert.ok(!index.includes("模試を読み込んでいます"));

assert.ok(!index.includes('id="catalog-context"'));
const quickHtml = catalogMarkup(catalog, [], undefined, null, {
  summary: embeddedSummary,
});
assert.ok(quickHtml.includes('data-mode="quick" aria-pressed="true"'));
assert.ok(quickHtml.includes('id="start-quick-try"'));
for (const forbidden of [
  "3〜5分で1問ずつ",
  "1回分を通して",
  "大問を選んで",
  "独立した1問",
  'id="quick-select-all"',
  'id="quick-clear-all"',
  'id="quick-pool-count"',
]) {
  assert.ok(!quickHtml.includes(forbidden), `Must not include ${forbidden}`);
}
assert.ok(quickHtml.includes('data-quick-status="wrong" aria-pressed="false" disabled>誤答復習（0）</button>'));
assert.ok(quickHtml.includes('data-quick-status="unanswered" aria-pressed="false">未回答のみ（306）</button>'));

for (const view of [
  { mode: "full", timeMode: "untimed", sectionId: "q1" },
  { mode: "full", timeMode: "timed", sectionId: "q1" },
  ...["q1", "q2a", "q2b", "q3", "q4"].map((sectionId) => ({
    mode: "section", timeMode: "untimed", sectionId,
  })),
]) {
  const html = catalogMarkup(catalog, [], { ...view, order: "recommended", examType: "all" });
  assert.ok(!html.includes('id="catalog-context"'));
  assert.ok(html.includes('id="exam-picker-title">試験を選ぶ</h2>'));
  assert.ok(html.includes(`data-mode="${view.mode}" aria-pressed="true"`));
  assert.ok(html.includes(`data-time="${view.timeMode}" aria-pressed="true"`));
  assert.ok(html.includes(`data-section="${view.sectionId}" aria-pressed="true"`));
}
