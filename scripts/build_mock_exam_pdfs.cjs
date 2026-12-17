/* Usage: PLAYWRIGHT_MODULE=/path/to/playwright node scripts/build_mock_exam_pdfs.cjs [solution|problem] [--manifest exams/002/1/exam.json]
   Requires Chromium, Python with PyMuPDF. No network access or secrets. */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const fs = require("node:fs"),
  path = require("node:path"),
  { spawnSync } = require("node:child_process");
const http = require("node:http");
const printCSS = fs.readFileSync(path.join(__dirname, "mock_exam_pdf.css"), "utf8");
const root = path.resolve(__dirname, "../mock-exams");
let selectedManifest, selectedKind;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--manifest") selectedManifest = args[++i];
  else if (!selectedKind) selectedKind = args[i];
  else
    throw Error("Usage: [solution|problem] [--manifest exams/002/1/exam.json]");
}
if (
  args.includes("--manifest") &&
  !/^exams\/(?:[0-9]{3}|20[0-9]{2}(?:Honshi|Tuishi))\/[1-9][0-9]*\/exam\.json$/.test(selectedManifest || "")
)
  throw Error("Invalid manifest path");
const kinds = selectedKind ? [selectedKind] : ["problem", "solution"];
if (kinds.some((k) => !["problem", "solution"].includes(k)))
  throw Error("Invalid PDF kind");

// Older sheets draw circles around plain digits. Some newer ones still
// draw the same border around an already circled glyph. Only edit print DOM.
async function normalizeChoiceNumbers(page) {
  await page.evaluate(() => {
    const digits = "⓪①②③④⑤⑥⑦⑧⑨";
    for (const label of document.querySelectorAll(
      "span.opt-index, span.option-index, span.choice-ref",
    )) {
      const value = label.textContent.trim();
      if (/^[0-9]$/.test(value)) label.textContent = digits[Number(value)];
    }
    // Include references in prose and answer keys. Keep table borders,
    // diagram annotations and ordinary numeric answers intact.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (/[⓪①-⑨]/.test(node.data) && !node.parentElement.closest("svg,style,script"))
        nodes.push(node);
    }
    for (const node of nodes) {
      const parent = node.parentElement;
      if (parent.matches("span") && /^[⓪①-⑨]$/.test(parent.textContent.trim())) {
        parent.classList.add("pdf-choice-number");
        continue;
      }
      const parts = node.data.split(/([⓪①-⑨])/);
      for (let i = 1; i < parts.length; i += 2) {
        const mark = document.createElement("span");
        mark.className = "pdf-choice-number";
        mark.textContent = parts[i];
        mark.style.lineHeight = "1";
        parts[i] = mark;
      }
      node.replaceWith(...parts);
    }
  });
}

// Verify computed print styles after fitting, including sheets without data-section.
async function checkPrintTypography(page) {
  await page.evaluate(() => {
    for (const [selector, points] of [
      [".pdf-choice-number, .exam-section-heading, .exam-part-heading", 10.5],
      [".exam-section-number, .solution-section-heading", 14],
      [".solution-unit-heading", 12],
      ["[data-question-number], p.exam-question, p.analysis-prose, .qprompt", 11],
    ]) {
      for (const element of document.querySelectorAll(selector)) {
        if (!element.getClientRects().length) continue;
        const style = getComputedStyle(element);
        const size = parseFloat(style.fontSize) * 0.75;
        if (!style.fontFamily.startsWith('"Noto Serif CJK JP"') ||
            Math.abs(size - points) > 0.01)
          throw Error(`Unexpected PDF font for ${selector}: ${style.fontFamily} ${size}pt`);
        if (element.matches(".pdf-choice-number") &&
            (style.fontWeight !== "400" || style.borderTopWidth !== "0px"))
          throw Error("Circled choices must be regular weight without an extra border");
      }
    }
  });
}

const server = http.createServer((req, res) => {
  const file = path.resolve(
    root,
    "." + decodeURIComponent(req.url.split("?")[0]),
  );
  if (!file.startsWith(root + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    res.setHeader(
      "Content-Type",
      ({
        ".css": "text/css",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
      })[path.extname(file)] || "text/html; charset=utf-8",
    );
    res.end(fs.readFileSync(file));
  } catch {
    res.writeHead(404).end();
  }
});
(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox"],
  });
  try {
    const entries = selectedManifest
      ? [{ manifest: selectedManifest }]
      : JSON.parse(fs.readFileSync(path.join(root, "catalog.json")));
    for (const entry of entries) {
      const dir = path.dirname(path.join(root, entry.manifest)),
        exam = JSON.parse(fs.readFileSync(path.join(root, entry.manifest)));
      const temp = fs.mkdtempSync("/tmp/atlas-mock-pdf-");
      for (const kind of kinds) {
        if (exam.kind === "past" && kind === "problem") {
          fs.copyFileSync(path.join(dir,exam.sections[0].sourceProblem),path.join(dir,"problem.pdf"));
          console.log(`Original official problem PDF retained: ${exam.id}`);
          continue;
        }
        const files = [];
        for (const s of exam.sections) {
          const page = await browser.newPage({
            viewport: { width: 794, height: 1123 },
          });
          await page.goto(
            origin + "/" + path.relative(root, path.join(dir, s[kind])),
          );
          await page.emulateMedia({ media: "print" });
          await page.evaluate(() => document.fonts.ready);
          if (kind === "problem" && exam.id === "003" && s.id === "q4") {
            // Verify the actual PDF rendering environment, not just source CSS.
            const choiceBorders = await page.evaluate(() =>
              [...document.querySelectorAll(".completion > ol.choices")].map(
                (element) => {
                  const style = getComputedStyle(element);
                  return [style.borderTopWidth, style.borderTopStyle];
                },
              ),
            );
            if (
              choiceBorders.length !== 6 ||
              choiceBorders.some(([width, style]) => width !== "0px" || style !== "none")
            )
              throw Error("No.003 Q4 choice groups must not have enclosing borders: " + JSON.stringify(choiceBorders));
            console.log("No.003 Q4 choices: 6 unboxed completion groups in print CSS");
          }
          // Running source/version labels are editorial metadata, not booklet content.
          await page.addStyleTag({
            content:
              ".pagehead,.page-head,.running-head,.running-header,.sheet-header,.pagenum,.page-number,.page-foot,.page-footer,.footer{display:none!important}",
          });
          await page.evaluate((kind) => { document.body.dataset.booklet = kind; }, kind);
          await page.addStyleTag({ content: printCSS });
          if (kind === "problem" && s.id === "q1") {
            // PDF-only subject heading, following the common-test booklet.
            // Keep the answering/reading HTML and the exam content unchanged.
            await page.evaluate(() => {
              const sheet = document.querySelector(".sheet,.page");
              if (!sheet) throw Error("Missing first problem page");
              const heading = document.createElement("div");
              heading.style.cssText =
                'text-align:center;padding-top:4mm;margin:0 0 12mm;font-family:"Noto Serif CJK JP",serif;color:#000';
              const title = document.createElement("div");
              title.style.cssText =
                "display:flex;justify-content:center;gap:16mm;font-size:25pt;font-weight:700;line-height:1.4";
              for (const char of "情報Ⅰ") {
                const span = document.createElement("span");
                span.textContent = char;
                title.append(span);
              }
              const note = document.createElement("div");
              note.textContent = "（全問必答）";
              note.style.cssText =
                "margin-top:3mm;font-size:12pt;font-weight:700;line-height:1.6;letter-spacing:.55em;text-indent:.55em";
              heading.append(title, note);
              const question = sheet.querySelector("h1,h2");
              const match = question?.textContent.match(/^(第1問)[\s　]+(.+)$/);
              if (match) {
                const number = document.createElement("span");
                number.textContent = match[1];
                number.className = "exam-section-number";
                question.classList.add("exam-section-heading");
                question.replaceChildren(
                  number,
                  document.createTextNode("　" + match[2]),
                );
              }
              sheet.prepend(heading);
            });
          }
          if (kind === "problem" && s.id === "q2a") {
            await page.evaluate(
              ({ questions, points, partPoints, legacyIntro }) => {
                const part = document.querySelector("h1");
                const heading = document.createElement("h2");
                heading.className = "exam-section-heading";
                heading.innerHTML = `<span class="exam-section-number">第2問</span>　次の問い（A・B）に答えよ。（配点${points}）`;
                part.before(heading);
                part.textContent = legacyIntro
                  ? `A　次の問い（問1～${questions}）に答えよ。（配点${partPoints}）`
                  : `A　次の文章を読み，後の問い（問1～問${questions}）に答えよ。（配点${partPoints}）`;
                part.className = "exam-part-heading";
              },
              {
                questions: Math.max(
                  ...exam.scoring
                    .filter((u) => u.sectionId === "q2a")
                    .map((u) => u.question),
                ),
                points: exam.sections
                  .filter((s) => ["q2a", "q2b"].includes(s.id))
                  .reduce((n, s) => n + s.maxPoints, 0),
                partPoints: s.maxPoints,
                legacyIntro: ["001", "002"].includes(exam.id),
              },
            );
          }
          if (kind === "problem" && s.id === "q2b") {
            await page.evaluate(({ questions, points, legacyIntro }) => {
              const part = [...document.querySelectorAll("h1,p")].find((node) =>
                /^(?:第2問B|B)[\s　]/.test(node.textContent.trim()),
              );
              if (!part) throw Error("Missing B heading");
              if (!legacyIntro)
                part.textContent = `B　次の文章を読み，後の問い（問1～問${questions}）に答えよ。（配点${points}）`;
              part.classList.add("exam-part-heading");
            }, {
              questions: Math.max(...exam.scoring.filter((u) => u.sectionId === "q2b").map((u) => u.question)),
              points: s.maxPoints,
              legacyIntro: ["001", "002"].includes(exam.id),
            });
          }
          // PDF only: emphasize just the "問n" label, not the question text.
          if (kind === "problem") {
            const boldLabels = await page.evaluate(() => {
              const selector = document.querySelector("[data-question-number]")
                ? "[data-question-number]"
                : {
                    q1: ".sheet p",
                    q2a: ".question-number",
                    q2b: "p.question > b:first-child",
                    q3: ".qtitle > b:first-child",
                    q4: "p.exam-question",
                  }[document.body.dataset.section];
              if (!selector) return 0;
              let changed = 0;
              for (const element of document.querySelectorAll(selector)) {
                const first = element.firstChild;
                if (!first || first.nodeType !== Node.TEXT_NODE) continue;
                const match = first.textContent.match(
                  /^(問[0-9]+)(?=[\s　]|$)/,
                );
                if (!match) continue;
                const bold = document.createElement("strong");
                bold.textContent = match[1];
                bold.style.setProperty("font-weight", "700", "important");
                element.insertBefore(bold, first);
                first.textContent = first.textContent.slice(match[1].length);
                changed++;
              }
              return changed;
            });
            const expectedCount =
              exam.id === "001" && exam.version === 2 && s.id === "q2a"
                ? 6 // Revised Q2A has separate a/b prompts within 問3・問4.
                : Math.max(
                    ...exam.scoring
                      .filter((u) => u.sectionId === s.id)
                      .map((u) => u.question),
                  );
            if (boldLabels !== expectedCount)
              throw Error(
                "Question-number bolding failed: " +
                  s.id +
                  " (" +
                  boldLabels +
                  ")",
              );
          }
          if (kind === "solution")
            await page.addStyleTag({
              content: `
                @page { size: A4; margin: 16mm 18mm 18mm; }
                .sheet,.page,body[data-section] .sheet,body[data-section] .page {
                  width: 174mm !important;
                  height: auto !important;
                  min-height: 0 !important;
                  padding: 0 !important;
                  margin: 0 !important;
                  break-after: page;
                }
                .sheet:last-child,.page:last-child { break-after: auto; }
                .solution { padding: 0 !important; width: auto !important; max-width: none !important; }
                .card { box-shadow: none !important; }
                figure { break-inside: avoid; }
                p { widows: 2; orphans: 2; }
                body[data-section] .solution-unit-heading { margin-block: 18px 6px !important; }
                body[data-section] .solution-unit-answer { margin-bottom: 10px !important; }
              `,
            });
          await normalizeChoiceNumbers(page);
          await page.evaluate(async () => {
            await Promise.all([...document.images].map((image) => {
              image.loading = "eager";
              return image.decode();
            }));
            await document.fonts.ready;
          });
          if (kind === "problem") {
            const fits = await page.evaluate(() =>
              Array.from(document.querySelectorAll(".sheet,.page")).map(
                (sheet) => {
                  const wrap = document.createElement("div");
                  wrap.className = "print-content";
                  while (sheet.firstChild) wrap.append(sheet.firstChild);
                  sheet.append(wrap);
                  const css = getComputedStyle(sheet),
                    available =
                      sheet.clientHeight -
                      parseFloat(css.paddingTop) -
                      parseFloat(css.paddingBottom);
                  // Preserve type sizes on dense pages. Reduce whitespace first.
                  if (wrap.getBoundingClientRect().height > available + 1)
                    wrap.classList.add("print-compact");
                  for (const leading of [1.6, 1.5, 1.4]) {
                    if (wrap.getBoundingClientRect().height <= available + 1) break;
                    wrap.style.setProperty("--prose-leading", leading);
                  }
                  return {
                    leading: wrap.style.getPropertyValue("--prose-leading") || "1.7",
                    height: wrap.getBoundingClientRect().height,
                    available,
                  };
                },
              ),
            );
            console.log(s.id, JSON.stringify(fits));
            if (fits.some((x) => x.height > x.available + 2))
              throw Error("Print overflow: " + s.id);
          }
          await checkPrintTypography(page);
          const file = path.join(temp, kind + "-" + s.id + ".pdf");
          await page.pdf({
            path: file,
            format: "A4",
            preferCSSPageSize: true,
            printBackground: true,
          });
          files.push(file);
          await page.close();
        }
        const args = [
          path.join(__dirname, "merge_mock_exam_pdfs.py"),
          path.join(dir, kind + ".pdf"),
          exam.id,
          ...files,
        ];
        const result = spawnSync("python", args, { encoding: "utf8" });
        if (result.status !== 0) throw Error(result.stderr);
        console.log(result.stdout.trim());
      }
      fs.rmSync(temp, { recursive: true });
    }
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => {
  console.error(e);
  server.close();
  process.exitCode = 1;
});
