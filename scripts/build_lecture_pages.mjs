import fs from "node:fs";
import { fileURLToPath } from "node:url";

const lecture = new URL("../LectureNote/", import.meta.url);
const read = (url) => fs.readFileSync(url, "utf8").replace(/\r\n/g, "\n");
const fields = JSON.parse(read(new URL("sections.json", lecture)));
const orderedSections = Object.entries(fields).flatMap(([fieldId, field]) =>
  field.sections.map(section => ({ ...section, fieldId })));
const sectionOrder = new Map(orderedSections.map((section, index) => [section.id, index]));
const termTags = new Set(JSON.parse(read(new URL("../data/term-tag-list.json", import.meta.url))));
const template = read(new URL("./templates/lecture-page.html.in", import.meta.url));
const site = "https://mei-chan-nel.com";
const base = site + "/LectureNote/";
const checkOnly = process.argv.includes("--check");
const analytics = '<script src="../assets/site-analytics.js?v=2026101201" defer></script>';
const ads = '<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-6257644709224446" crossorigin="anonymous"></script>\n  <script src="../assets/manual-ads.js?v=2026120101" defer></script>';
const escape = (text) => text.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char]));
const href = (id) => `./${id}.html`;
const number = (index) => String(index + 1).padStart(2, "0");
const inlineJson = (value) => JSON.stringify(value).replaceAll("<", "\\u003c");
const idPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const expectedPages = new Set();
const bodyAnchors = new Set();

function region(source, name, required = true) {
  const start = `<!-- lecture-${name}:start -->\n`;
  const end = `<!-- lecture-${name}:end -->`;
  const left = source.indexOf(start);
  const right = source.indexOf(end, left + start.length);
  if (left < 0 && !required && right < 0) return "";
  if (left < 0 || right < 0 || source.indexOf(start, left + 1) >= 0 || source.indexOf(end) !== right) {
    throw new Error(`Invalid lecture ${name} markers`);
  }
  return source.slice(left, right + end.length);
}

function idList(html) {
  return Array.from(html.matchAll(/<[a-z][^<>]*\sid="([^"]+)"[^<>]*>/gi), ([, id]) => id);
}

function validateBody(id, html) {
  for (const [, value] of html.matchAll(/\bdata-term-tags="([^"]*)"/g)) {
    for (const tag of value.replaceAll("&amp;", "&").split("|")) {
      if (!termTags.has(tag)) throw new Error(`${id}: unknown term tag ${tag}`);
    }
  }
  if (/\{\{[^{}]+\}\}|data-manual-ad=/.test(html)) throw new Error(`${id}: legacy markup in the section body`);
  for (const [tag] of html.matchAll(/<video\b[^>]*>/g)) {
    const width = Number(tag.match(/\bwidth="(\d+)"/)?.[1]);
    const height = Number(tag.match(/\bheight="(\d+)"/)?.[1]);
    const ratio = tag.match(/--media-aspect:\s*(\d+)\s*\/\s*(\d+)/);
    if (!width || !height || !ratio || Number(ratio[1]) * height !== Number(ratio[2]) * width) {
      throw new Error(`${id}: video must reserve --media-aspect matching its width and height`);
    }
  }
}

function render(fieldId, field, pageId, options) {
  const canonical = base + pageId + ".html";
  const { section, content, scripts } = options;
  const title = (section ? `${section.title}：` : "") + `${field.label}｜講義ノート｜情報Ⅰ Study Atlas`;
  const crumbs = [["トップページ", site + "/"], ["講義ノート", base], [field.label, base + fieldId + ".html"]];
  if (section) crumbs.push([section.title, canonical]);
  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })),
  };
  const nav = Object.entries(fields).map(([id, item]) => {
    const current = id === fieldId;
    const link = `<a class="course-field-link" href="${href(id)}"${current ? ` aria-current="${section ? "true" : "page"}"` : ""}>${escape(item.label)}</a>`;
    if (!section) return link;
    const toggle = `<button class="course-field-toggle" type="button" aria-expanded="${current}" aria-label="${escape(item.label)}の節一覧を${current ? "閉じる" : "開く"}"><span aria-hidden="true">${current ? "−" : "+"}</span></button>`;
    const toc = `<div class="section-nav"${current ? ' id="section-nav"' : ""}>${item.sections.map((entry, index) =>
      `<a href="${href(entry.id)}" data-section-id="${entry.id}"${entry === section ? ' class="is-active" aria-current="page"' : ""}><span>${number(index)}</span> ${escape(entry.title)}</a>`).join("")}</div>`;
    return `<div class="course-field-group${current ? " is-current" : ""}" data-lecture-field="${id}"><div class="course-field-row">${link}${toggle}</div><div class="lecture-field-toc"${current ? "" : " hidden"}>${toc}</div></div>`;
  }).join("");
  const tokens = {
    field: fieldId, label: escape(field.label), canonical, title: escape(title),
    description: escape(section ? `「${section.title}」を学ぶ高校情報Ⅰの講義ノート。${field.description}` : field.description),
    type: section ? "article" : "website",
    head: section ? `  ${analytics}\n  ${ads}` : "",
    nav, content, scripts, breadcrumb: inlineJson(breadcrumb),
  };
  const rendered = template.replace(/\{\{(\w+)\}\}/g, (_, token) => tokens[token]);
  const ids = idList(rendered);
  if (new Set(ids).size !== ids.length) throw new Error(`${pageId}: duplicate document IDs`);
  return rendered;
}

function save(id, content) {
  if (!idPattern.test(id) || expectedPages.has(id)) throw new Error(`Invalid or repeated lecture ID: ${id}`);
  expectedPages.add(id);
  const file = new URL(id + ".html", lecture);
  if (!checkOnly) fs.writeFileSync(file, content);
  else if (read(file) !== content) throw new Error(`${id}: lecture page is stale. Run node scripts/build_lecture_pages.mjs`);
}

function edge(direction, neighbor, fieldId) {
  const label = direction === "previous" ? "前の節" : "次の節";
  const fieldLabel = neighbor && neighbor.fieldId !== fieldId ? `${escape(fields[neighbor.fieldId].label)}／` : "";
  return `          <div class="lecture-reader-edge" data-lecture-edge="${direction}"${neighbor ? "" : " hidden"}>
            <a${neighbor ? ` href="${href(neighbor.id)}"` : ""}>${label}${neighbor ? `　${fieldLabel}${escape(neighbor.title)}` : ""}</a>
            <span role="status"></span><button type="button" hidden>再試行</button>
          </div>`;
}

for (const [fieldId, field] of Object.entries(fields)) {
  if (!idPattern.test(fieldId) || !field.sections.length) throw new Error(`Invalid field: ${fieldId}`);
  const anchors = new Map();
  for (const [index, section] of field.sections.entries()) {
    const { id, title } = section;
    if (!idPattern.test(id) || !id.startsWith(fieldId + "-") || !title.trim()) throw new Error(`Invalid section: ${id}`);
    const source = read(new URL(id + ".html", lecture));
    const body = region(source, "body");
    const supplement = region(source, "supplement", false);
    validateBody(id, body + supplement);
    for (const anchor of [id, id + "-title", ...idList(body + supplement)]) {
      if (bodyAnchors.has(anchor)) throw new Error(`${fieldId}: duplicate lecture anchor ${anchor}`);
      bodyAnchors.add(anchor);
      anchors.set(anchor, id);
    }
    const position = sectionOrder.get(id);
    const content = `<article class="lecture-content" id="lecture-content">
${edge("previous", orderedSections[(position - 1 + orderedSections.length) % orderedSections.length], fieldId)}
          <div data-lecture-unit="${id}">
            <section class="lecture-section" id="${id}" aria-labelledby="${id}-title">
              <header class="section-heading">
                <span class="section-number">${number(index)}</span>
                <div>
                  <div class="lecture-heading-links"><a class="lecture-heading-link" href="./">講義ノート</a><span aria-hidden="true">/</span><a class="lecture-heading-field" href="${href(fieldId)}">${escape(field.label)}</a></div>
                  <h2 id="${id}-title">${escape(title)}</h2>
                </div>
              </header>
${body}
              <div class="manual-ad-slot manual-ad-slot--article" data-manual-ad="article" data-ad-placement="lecture-section-end" hidden></div>
            </section>
${supplement ? supplement + "\n" : ""}          </div>
${edge("next", orderedSections[(position + 1) % orderedSections.length], fieldId)}
        </article>`;
    save(id, render(fieldId, field, id, { section, content,
      scripts: '  <script src="../assets/term-guides.js"></script>\n  <script type="module" src="./lecture.js?v=54"></script>',
    }));
  }
  const toc = field.sections.map(({ id, title }, index) =>
    `            <li id="${id}"><a href="${href(id)}"><span>${number(index)}</span> ${escape(title)}</a></li>`).join("\n");
  const content = `<article class="lecture-content lecture-contents" id="lecture-content">
          <section class="lecture-section" aria-labelledby="lecture-contents-title">
            <div class="lecture-contents-header">
              <a class="lecture-heading-link" href="./">講義ノートトップ</a>
              <h2 id="lecture-contents-title">${escape(field.label)}の目次</h2>
            </div>
            <ol class="lecture-toc">
${toc}
            </ol>
          </section>
        </article>`;
  save(fieldId, render(fieldId, field, fieldId, { content,
    scripts: `  <script type="application/json" id="lecture-legacy-anchors">${inlineJson(Object.fromEntries(anchors))}</script>\n  <script type="module" src="./lecture-index.js"></script>`,
  }));
}

for (const name of fs.readdirSync(lecture)) {
  if (name.endsWith(".html") && name !== "index.html" && !expectedPages.has(name.slice(0, -5))) {
    throw new Error(`Unlisted lecture page: ${fileURLToPath(new URL(name, lecture))}`);
  }
}
console.log(`${checkOnly ? "Verified" : "Built"} ${expectedPages.size} lecture section and contents pages.`);
