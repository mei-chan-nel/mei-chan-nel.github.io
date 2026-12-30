import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { branchMarkers } from "../program-trace/studio/builder-model.js";
import { splitComment } from "../program-trace/studio/lexer.js";
import { parseProgram } from "../program-trace/studio/parser.js";
import { encodeShare } from "../program-trace/studio/sharing.js";
import { LECTURE_PROGRAMS, LECTURE_PROGRAMS_BY_ID } from "./lecture_programs.mjs";

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const LECTURE_DIR = path.join(REPO_ROOT, "LectureNote");
const SHARE_BASE = "https://mei-chan-nel.com/program-trace/studio/";

const TOKEN_PATTERN = new RegExp(
  [
    /"[^"]*"/,
    /\d+(?:\.\d+)?/,
    /そうでなくもし|そうでなければ|の間繰り返す|ずつ増やしながら|ずつ減らしながら|外部からの入力|定義する|表示する|繰り返す|要素数|ならば|もし|返す|乱数|整数/,
    /\b(?:and|or|not)\b/,
    /真|偽/,
    /[A-Za-z_][A-Za-z0-9_]*/,
  ].map((re) => re.source).join("|"),
  "gu",
);

const KEYWORDS = new Set([
  "そうでなくもし",
  "そうでなければ",
  "の間繰り返す",
  "ずつ増やしながら",
  "ずつ減らしながら",
  "外部からの入力",
  "定義する",
  "表示する",
  "繰り返す",
  "要素数",
  "ならば",
  "もし",
  "返す",
  "乱数",
  "整数",
  "and",
  "or",
  "not",
  "真",
  "偽",
]);

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function highlightExpression(text) {
  let out = "";
  let cursor = 0;
  for (const match of text.matchAll(TOKEN_PATTERN)) {
    const start = match.index;
    const token = match[0];
    if (start > cursor) out += escapeHtml(text.slice(cursor, start));
    let cls = "";
    if (token.startsWith('"')) cls = "token-string";
    else if (/^\d/.test(token)) cls = "token-number";
    else if (KEYWORDS.has(token)) cls = "token-keyword";
    else if (/^[A-Za-z_]/.test(token)) cls = "token-variable";
    out += cls ? `<span class="${cls}">${escapeHtml(token)}</span>` : escapeHtml(token);
    cursor = start + token.length;
  }
  if (cursor < text.length) out += escapeHtml(text.slice(cursor));
  return out;
}

export async function renderLectureProgram(entry) {
  const draft = {
    version: 1,
    title: entry.title,
    source: entry.source,
    settings: entry.settings,
  };
  const parsed = parseProgram(entry.source);
  const shareUrl = await encodeShare(draft, SHARE_BASE);
  const shareHash = new URL(shareUrl).hash;

  const listItems = [];
  for (let i = 0; i < parsed.lines.length; i += 1) {
    const line = parsed.lines[i];
    const next = parsed.lines[i + 1];
    if (/^定義する\s/u.test(line.code)) {
      const sig = line.code.replace(/^定義する\s+/u, "").replace(/[:：]$/u, "");
      listItems.push(`<li class="lecture-program__section">関数：${escapeHtml(sig)}</li>`);
    }
    const rawTrimmed = line.original.trim().replace(/^([｜⎿]\s*)+/u, "");
    const { code: displayCode, comment } = splitComment(rawTrimmed);
    const markers = branchMarkers(
      line.depth,
      next?.depth ?? -1,
      Boolean(next && /^(?:そうでなくもし|そうでなければ)/u.test(next.code)),
    );
    const codeHtml =
      (markers ? `<span class="token-branch">${escapeHtml(markers)} </span>` : "") +
      highlightExpression(displayCode.trim()) +
      (comment ? `<span class="token-comment"> ${escapeHtml(comment)}</span>` : "");

    listItems.push(
      `<li class="lecture-program__line">` +
        `<span class="lecture-program__number">（${line.line}）</span>` +
        `<code class="lecture-program__code">${codeHtml}</code>` +
      `</li>`,
    );
  }

  const escapedTitle = escapeHtml(entry.title);
  return (
    `<figure class="lecture-program" data-lecture-program="${escapeHtml(entry.id)}">` +
      `<div class="lecture-program__bar">` +
        `<figcaption class="lecture-program__title">${escapedTitle}</figcaption>` +
        `<a class="lecture-program__run" href="../program-trace/studio/share.html${escapeHtml(shareHash)}" data-program-run data-program-title="${escapedTitle}">` +
          `<span aria-hidden="true">▶</span> プログラムを実行する` +
        `</a>` +
      `</div>` +
      `<ol class="lecture-program__lines" aria-label="${escapedTitle}のプログラム">${listItems.join("")}</ol>` +
    `</figure>`
  );
}

export async function runBuild({ checkOnly = false } = {}) {
  const renderedById = new Map();
  for (const entry of LECTURE_PROGRAMS) {
    renderedById.set(entry.id, await renderLectureProgram(entry));
  }

  const files = fs
    .readdirSync(LECTURE_DIR)
    .filter((name) => /^programming-[a-z0-9-]+\.html$/u.test(name))
    .sort();

  const seenIds = new Set();
  const changedFiles = [];

  for (const name of files) {
    const sectionId = name.replace(/\.html$/u, "");
    const filePath = path.join(LECTURE_DIR, name);
    const original = fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");

    if (original.includes('class="code-block common-test-code"')) {
      throw new Error(`${name}: leftover <pre class="code-block common-test-code"> found`);
    }

    const updated = original.replace(
      /<figure class="lecture-program" data-lecture-program="([^"]+)">[\s\S]*?<\/figure>/gu,
      (_match, id) => {
        const entry = LECTURE_PROGRAMS_BY_ID.get(id);
        if (!entry) throw new Error(`${name}: unknown lecture program id "${id}"`);
        if (entry.sectionId !== sectionId) {
          throw new Error(`${name}: program "${id}" belongs to ${entry.sectionId}, not ${sectionId}`);
        }
        if (seenIds.has(id)) {
          throw new Error(`${name}: duplicate program id "${id}"`);
        }
        seenIds.add(id);
        return renderedById.get(id);
      },
    );

    if (updated !== original) {
      changedFiles.push(name);
      if (!checkOnly) {
        fs.writeFileSync(filePath, updated, "utf8");
      }
    }
  }

  for (const entry of LECTURE_PROGRAMS) {
    if (!seenIds.has(entry.id)) {
      throw new Error(`Missing lecture program "${entry.id}" in LectureNote/${entry.sectionId}.html`);
    }
  }

  if (checkOnly && changedFiles.length > 0) {
    throw new Error(`Out-of-date lecture program cards in: ${changedFiles.join(", ")}`);
  }

  return { checkedCount: seenIds.size, changedFiles };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const checkOnly = process.argv.includes("--check");
  runBuild({ checkOnly })
    .then(({ checkedCount, changedFiles }) => {
      const label = checkOnly ? "Verified" : "Updated";
      console.log(`${label} ${checkedCount} lecture programs across programming sections (${changedFiles.length} file(s) ${checkOnly ? "out of date" : "changed"}).`);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
