// Generate first-paint HTML and its catalog from the same runtime renderer.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { catalogMarkup } from "../mock-exams/ui/catalog-page.mjs";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../mock-exams",
);
export function buildEntry() {
  const file = path.join(root, "index.html"),
    entries = JSON.parse(fs.readFileSync(path.join(root, "catalog.json")));
  const qtIndexPath = path.join(root, "quick-try/index.json");
  const qtIndex = fs.existsSync(qtIndexPath)
    ? JSON.parse(fs.readFileSync(qtIndexPath, "utf8"))
    : { schemaVersion: 1, summary: { total: 0, byExamType: { all: 0, original: 0, past: 0 }, byKey: {} } };
  const qtSummary = qtIndex.summary || qtIndex;
  const data = JSON.stringify(entries).replace(/</g, "\\u003c");
  const qtData = JSON.stringify(qtSummary).replace(/</g, "\\u003c");
  let content = fs.readFileSync(file, "utf8");
  content = content.replace(
    /<main id="app">[\s\S]*?<\/main>/,
    `<main id="app">${catalogMarkup(entries, [], undefined, null, { summary: qtSummary })}</main>`,
  );
  if (/<script id="quick-try-summary" type="application\/json">/.test(content)) {
    content = content.replace(
      /(<script id="quick-try-summary" type="application\/json">)[\s\S]*?(<\/script>)/,
      (_, a, b) => a + qtData + b,
    );
  } else {
    content = content.replace(
      /(<script id="exam-catalog" type="application\/json">[\s\S]*?<\/script>)/,
      `$1\n    <script id="quick-try-summary" type="application/json">${qtData}</script>`,
    );
  }
  const embedded = `<script id="exam-catalog" type="application/json">${data}</script>`;
  if (content.includes('id="exam-catalog"'))
    content = content.replace(
      /<script id="exam-catalog" type="application\/json">[\s\S]*?<\/script>/,
      embedded,
    );
  else content = content.replace("</head>", embedded + "\n</head>");
  content = content.replace(
    /src="(?:app|entry)\.mjs[^\"]*"/,
    'src="entry.mjs?v=2026122002"',
  );
  content = content.replace(
    /<body(?: data-view="catalog")?>/,
    '<body data-view="catalog">',
  );
  fs.writeFileSync(file, content);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) buildEntry();
