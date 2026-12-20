import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MOCK_ROOT,
  QUICK_TRY_EXAMS_DIR,
  QUICK_TRY_ROOT,
  SECTION_ORDER,
  SECTION_TITLES,
  computeScoringSliceHash,
  expandQuickTryHtml,
  isPastExamEntry,
  loadCatalogEntries,
  sha256,
} from "./quick_try_lib.mjs";

const args = process.argv.slice(2);
const targetExam = args.includes("--exam")
  ? args[args.indexOf("--exam") + 1]
  : null;
const skipSourceSync = args.includes("--skip-source-sync");

function stripTags(html) {
  return String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function parseAttributes(rawAttrs) {
  const attrs = {};
  const re = /([A-Za-z_:][A-Za-z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(rawAttrs || "")) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return attrs;
}

function scanElements(html) {
  const tags = [];
  const re = /<([a-zA-Z][a-zA-Z0-9:-]*)(\s+(?:[^"'<>]|"[^"]*"|'[^']*')*)?\s*\/?>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    tags.push({
      tag: m[1].toLowerCase(),
      attrs: parseAttributes(m[2]),
      raw: m[0],
    });
  }
  return tags;
}

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

function checkTagBalance(html) {
  const stack = [];
  const errs = [];
  const re = /<!--[\s\S]*?-->|<\/?([a-zA-Z][a-zA-Z0-9:-]*)(?:\s+(?:[^"'<>]|"[^"]*"|'[^']*')*)?\s*(\/?)>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    if (m[0].startsWith("<!--")) continue;
    const raw = m[0];
    const tag = m[1].toLowerCase();
    const isClose = raw.startsWith("</");
    const isSelf = m[2] === "/" || VOID_TAGS.has(tag);
    if (isClose) {
      if (VOID_TAGS.has(tag)) continue;
      if (stack.includes("svg")) {
        if (tag === "svg") {
          while (stack.length && stack[stack.length - 1] !== "svg") stack.pop();
          if (stack[stack.length - 1] === "svg") stack.pop();
        }
        continue;
      }
      if (!stack.length) {
        errs.push(`extra </${tag}>`);
      } else if (stack[stack.length - 1] === tag) {
        stack.pop();
      } else if (stack.includes(tag)) {
        const idx = stack.lastIndexOf(tag);
        errs.push(`unclosed [${stack.slice(idx + 1).join(",")}] before </${tag}>`);
        stack.length = idx;
      } else {
        errs.push(`stray </${tag}> (top=${stack[stack.length - 1]})`);
      }
      continue;
    }
    if (isSelf) continue;
    if (stack.includes("svg") && tag !== "svg") continue;
    stack.push(tag);
  }
  if (stack.length) errs.push(`unclosed at EOF: [${stack.join(",")}]`);
  return errs;
}

export function validateQuickTry({ examId = null, skipSourceSync = false } = {}) {
  const catalogEntries = loadCatalogEntries(MOCK_ROOT);
  const byExamId = new Map(catalogEntries.map((x) => [x.exam.id, x]));
  const errors = [];
  const warnings = [];
  const globalItemIds = new Set();

  if (!fs.existsSync(QUICK_TRY_EXAMS_DIR)) {
    throw Error(`Missing Quick Try exams directory: ${QUICK_TRY_EXAMS_DIR}`);
  }

  const files = fs
    .readdirSync(QUICK_TRY_EXAMS_DIR)
    .filter((f) => f.endsWith(".json"))
    .filter((f) => !examId || f === `${examId}.json`)
    .sort();

  if (!files.length) {
    throw Error(
      examId
        ? `Quick Try file not found for exam: ${examId}`
        : "No Quick Try exam JSON files found",
    );
  }

  for (const fileName of files) {
    const filePath = path.join(QUICK_TRY_EXAMS_DIR, fileName);
    const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const ctx = fileName;
    const need = (ok, msg) => {
      if (!ok) errors.push(`${ctx}: ${msg}`);
    };

    need(data.schemaVersion === 1, "schemaVersion must be 1");
    const cat = byExamId.get(data.examId);
    need(!!cat, `examId ${data.examId} not found in catalog.json`);
    if (!cat) continue;

    const { entry, exam, examDir } = cat;
    const expectedKind = isPastExamEntry(entry) ? "past" : "original";
    need(data.examVersion === exam.version, `examVersion mismatch (${data.examVersion} !== ${exam.version})`);
    need(data.examKind === expectedKind, `examKind mismatch (${data.examKind} !== ${expectedKind})`);
    need(data.examManifest === entry.manifest, `examManifest mismatch (${data.examManifest} !== ${entry.manifest})`);
    need(Array.isArray(data.items) && data.items.length > 0, "items must be non-empty array");
    need(Array.isArray(data.curationLog), "curationLog must be an array");
    need(data.sectionAssets && typeof data.sectionAssets === "object", "sectionAssets missing");

    const fieldsMap = new Map(exam.fields.map((f) => [f.id, f]));
    const scoringMap = new Map(exam.scoring.map((u) => [u.id, u]));
    const scoringOrder = new Map(exam.scoring.map((u, idx) => [u.id, idx]));
    const itemsMap = new Map();
    const assignedScoringIds = new Map();
    const sectionItemOrders = new Map();

    for (const item of data.items || []) {
      const ic = `${ctx} [${item.id}]`;
      const ineed = (ok, msg) => {
        if (!ok) errors.push(`${ic}: ${msg}`);
      };

      ineed(typeof item.id === "string" && /^[A-Za-z0-9_-]{3,80}$/.test(item.id), "invalid item id");
      ineed(!globalItemIds.has(item.id), `duplicate global item id: ${item.id}`);
      globalItemIds.add(item.id);
      ineed(!itemsMap.has(item.id), `duplicate item id in file: ${item.id}`);
      itemsMap.set(item.id, item);

      ineed(item.examId === exam.id, "item.examId mismatch");
      ineed(item.examVersion === exam.version, "item.examVersion mismatch");
      ineed(item.examKind === expectedKind, "item.examKind mismatch");
      ineed(SECTION_ORDER.includes(item.sectionId), `invalid sectionId: ${item.sectionId}`);
      ineed(item.sectionTitle === SECTION_TITLES[item.sectionId], `sectionTitle mismatch: ${item.sectionTitle}`);
      ineed(Number.isInteger(item.order) && item.order >= 1, "order must be positive integer");
      ineed(typeof item.title === "string" && item.title.trim().length > 0, "title required");
      ineed(Array.isArray(item.scoringIds) && item.scoringIds.length > 0, "scoringIds required");
      ineed(Array.isArray(item.fieldIds) && item.fieldIds.length > 0, "fieldIds required");
      ineed(Array.isArray(item.fieldLabels) && item.fieldLabels.length === item.fieldIds.length, "fieldLabels mismatch");

      const orderList = sectionItemOrders.get(item.sectionId) || [];
      orderList.push(item.order);
      sectionItemOrders.set(item.sectionId, orderList);

      const expectedFieldIds = [];
      const expectedQuestions = new Set();
      let prevIdx = -1;
      for (const sid of item.scoringIds || []) {
        const u = scoringMap.get(sid);
        ineed(!!u, `unknown scoringId: ${sid}`);
        if (!u) continue;
        ineed(u.sectionId === item.sectionId, `cross-section scoringId: ${sid}`);
        ineed(!assignedScoringIds.has(sid), `duplicate scoringId across items: ${sid}`);
        assignedScoringIds.set(sid, item.id);
        const idx = scoringOrder.get(sid);
        ineed(idx > prevIdx, `scoringIds out of order: ${sid}`);
        prevIdx = idx;
        expectedFieldIds.push(...u.fields);
        expectedQuestions.add(u.question);
      }
      ineed(
        JSON.stringify(item.fieldIds) === JSON.stringify(expectedFieldIds),
        `fieldIds mismatch: expected ${JSON.stringify(expectedFieldIds)}, got ${JSON.stringify(item.fieldIds)}`,
      );
      ineed(
        JSON.stringify(item.fieldLabels) ===
          JSON.stringify(expectedFieldIds.map((fid) => fieldsMap.get(fid)?.label)),
        "fieldLabels mismatch with exam.json",
      );
      ineed(
        JSON.stringify(item.questions) === JSON.stringify([...expectedQuestions].sort((a, b) => a - b)),
        "questions array mismatch",
      );
      if ((item.scoringIds || []).length > 1) {
        ineed(
          typeof item.mergeReason === "string" && item.mergeReason.trim().length > 0,
          "mergeReason required when multiple scoringIds are combined",
        );
      }

      // Section asset check
      const sa = data.sectionAssets?.[item.sectionId];
      ineed(!!sa, `missing sectionAssets[${item.sectionId}]`);
      if (sa) {
        ineed(typeof sa.baseHref === "string" && sa.baseHref.startsWith(`exams/${exam.id}/${exam.version}/`), "invalid baseHref");
        ineed(typeof sa.problemHead === "string", "missing problemHead");
        ineed(typeof sa.solutionHead === "string", "missing solutionHead");
        ineed(Array.isArray(sa.problemWrap) && sa.problemWrap.length === 2, "invalid problemWrap");
        ineed(Array.isArray(sa.solutionWrap) && sa.solutionWrap.length === 2, "invalid solutionWrap");
      }

      // Expand HTML & validate DOM invariants
      let expandedProblem = "";
      let expandedExplanation = "";
      try {
        expandedProblem = expandQuickTryHtml(item.problemHtml, data.sharedFragments || {});
      } catch (err) {
        ineed(false, err.message);
      }
      try {
        expandedExplanation = expandQuickTryHtml(item.explanationHtml, data.sharedFragments || {});
      } catch (err) {
        ineed(false, err.message);
      }

      ineed(expandedProblem.trim().length > 0, "empty problemHtml");
      ineed(expandedExplanation.trim().length > 0, "empty explanationHtml");
      ineed(!/<!--\s*@fragment:/i.test(expandedProblem + expandedExplanation), "unresolved fragment placeholder");
      ineed(!/<script\b|<iframe\b|<object\b|<embed\b|<form\b/i.test(expandedProblem + expandedExplanation), "forbidden active tag");
      ineed(!/\bon[a-z]+\s*=/i.test(expandedProblem + expandedExplanation), "forbidden inline event handler");
      ineed(!/javascript:/i.test(expandedProblem + expandedExplanation), "forbidden javascript: URL");
      for (const err of checkTagBalance(expandedProblem)) {
        ineed(false, `problemHtml tag balance error: ${err}`);
      }
      for (const err of checkTagBalance(expandedExplanation)) {
        ineed(false, `explanationHtml tag balance error: ${err}`);
      }

      const pElements = scanElements(expandedProblem);
      const sElements = scanElements(expandedExplanation);

      // Field checks
      const foundFields = new Set();
      for (const el of pElements) {
        if (Object.hasOwn(el.attrs, "data-field")) {
          const fid = el.attrs["data-field"];
          ineed(item.fieldIds.includes(fid), `foreign or unexpected data-field in problemHtml: ${fid}`);
          const f = fieldsMap.get(fid);
          if (f) {
            ineed(el.attrs["data-input-type"] === f.type, `missing/wrong data-input-type on ${fid}`);
          }
          foundFields.add(fid);
        }
      }
      for (const fid of item.fieldIds) {
        ineed(foundFields.has(fid), `missing data-field in problemHtml: ${fid}`);
      }

      // Choice bindings check
      const foundChoiceValues = new Map(item.fieldIds.map((fid) => [fid, new Set()]));
      for (const el of pElements) {
        if (Object.hasOwn(el.attrs, "data-choice-fields")) {
          const fids = el.attrs["data-choice-fields"].split(/\s+/).filter(Boolean);
          const val = el.attrs["data-choice-value"];
          ineed(typeof val === "string" && val.length > 0, "data-choice-fields missing data-choice-value");
          for (const fid of fids) {
            ineed(item.fieldIds.includes(fid), `foreign field in data-choice-fields: ${fid}`);
            const f = fieldsMap.get(fid);
            if (f) {
              ineed(f.type === "choice", `non-choice field in data-choice-fields: ${fid}`);
              ineed(f.choices.some((c) => c.value === val), `unknown choice value ${val} for ${fid}`);
              foundChoiceValues.get(fid)?.add(val);
            }
          }
        }
      }
      for (const fid of item.fieldIds) {
        const f = fieldsMap.get(fid);
        if (f?.type === "choice") {
          const expectedVals = new Set(f.choices.map((c) => c.value));
          const gotVals = foundChoiceValues.get(fid) || new Set();
          const missing = [...expectedVals].filter((v) => !gotVals.has(v));
          ineed(missing.length === 0, `missing clickable choices for ${fid}: ${missing.join(",")}`);
        }
      }

      // Local images & SVG <use> references
      const definedIds = new Set(pElements.map((e) => e.attrs.id).filter(Boolean));
      const screenDir = sa ? path.join(MOCK_ROOT, sa.baseHref) : examDir;
      for (const [label, elems, idSet] of [
        ["problemHtml", pElements, definedIds],
        ["explanationHtml", sElements, new Set(sElements.map((e) => e.attrs.id).filter(Boolean))],
      ]) {
        for (const el of elems) {
          if (el.tag === "img" && el.attrs.src) {
            const src = el.attrs.src;
            if (!/^(?:https?:|data:)/i.test(src)) {
              const resolved = path.resolve(screenDir, decodeURIComponent(src.split(/[?#]/)[0]));
              ineed(
                resolved.startsWith(examDir + path.sep) && fs.existsSync(resolved),
                `missing image asset in ${label}: ${src}`,
              );
            }
          }
          if (el.tag === "use") {
            const ref = el.attrs["xlink:href"] || el.attrs.href || "";
            if (ref.startsWith("#")) {
              ineed(idSet.has(ref.slice(1)), `dangling SVG <use> reference ${ref} in ${label}`);
            }
          }
        }
      }

      // Independence & anti-leakage text checks
      const pText = stripTags(expandedProblem).normalize("NFKC");
      const forbiddenPatterns = [
        [/次の問い[（(]問/, "leftover section multi-question prompt (次の問い（問...)"],
        [/後の問い[（(]問/, "leftover section multi-question prompt (後の問い（問...)"],
        [/[(（]配点\s*\d+/, "leftover section maxPoints label (配点...)"],
        [/第[1-4]問\s+次の/, "leftover section heading (第N問 次の...)"],
        [/前の?問|直前の問|先の問/, "unresolved previous-question reference"],
        [/問[1-9]\s*(?:で求め|の結果|の空欄|で答え|で選|で作|と同じ|と同様|に続)/, "unresolved question-number cross-reference"],
        [/さきほど|前述の問/, "unresolved previous-question phrasing"],
        [/当てはまる文字をマークせよ/, "obsolete mark instruction"],
      ];
      for (const [re, desc] of forbiddenPatterns) {
        if (re.test(pText)) {
          ineed(false, `${desc}: matched ${pText.match(re)[0]}`);
        }
      }

      // Check figure/table references against HTML content
      const hasFigureEl = pElements.some((e) => ["figure", "svg", "img"].includes(e.tag));
      const hasTableEl = pElements.some((e) => ["table", "figure", "img"].includes(e.tag));
      const figRefs = new Set([...pText.matchAll(/図\s*([1-9])/g)].map((m) => m[1]));
      const tblRefs = new Set([...pText.matchAll(/表\s*([1-9])/g)].map((m) => m[1]));
      const allowRefs = new Set(item.allowedReferences || []);
      for (const num of figRefs) {
        if (allowRefs.has(`図${num}`)) continue;
        const captionMatches =
          /<figcaption\b[^>]*>[\s\S]*?図\s*([1-9０-９])[\s\S]*?<\/figcaption>/gi.test(
            expandedProblem.normalize("NFKC"),
          ) ||
          /<p\b[^>]*class="[^"]*(?:caption|figure-caption)[^"]*"[^>]*>[\s\S]*?図\s*([1-9])[\s\S]*?<\/p>/gi.test(
            expandedProblem.normalize("NFKC"),
          ) ||
          pElements.some((e) => e.tag === "img" && new RegExp(`図\\s*${num}`).test((e.attrs.alt || "").normalize("NFKC"))) ||
          [...pText.matchAll(new RegExp(`図\\s*${num}`, "g"))].length >= 2;
        if (!hasFigureEl || !captionMatches) {
          ineed(false, `text references 図${num} without matching figure/caption`);
        }
      }
      for (const num of tblRefs) {
        if (allowRefs.has(`表${num}`)) continue;
        const tableMatches =
          new RegExp(`<(?:caption|figcaption)\\b[^>]*>[\\s\\S]*?表\\s*${num}\\b`, "i").test(
            expandedProblem.normalize("NFKC"),
          ) ||
          pElements.some((e) => e.tag === "img" && new RegExp(`表\\s*${num}`).test((e.attrs.alt || "").normalize("NFKC"))) ||
          [...pText.matchAll(new RegExp(`表\\s*${num}`, "g"))].length >= 2;
        if (!hasTableEl || !tableMatches) {
          ineed(false, `text references 表${num} without matching table/caption`);
        }
      }

      // Explanation basic check
      const eText = stripTags(expandedExplanation).normalize("NFKC");
      for (const label of item.fieldLabels) {
        if (!eText.includes(label.normalize("NFKC"))) {
          warnings.push(`${ic}: explanation text does not mention field label ${label}`);
        }
      }

      // Source provenance hash validation
      if (!skipSourceSync) {
        const src = item.source;
        ineed(!!src && typeof src === "object", "missing item.source metadata");
        if (src) {
          const sec = exam.sections.find((s) => s.id === item.sectionId);
          const pPath = path.join(examDir, sec.screenProblem || sec.problem);
          const sPath = path.join(examDir, sec.screenSolution || sec.solution);
          const curPSha = sha256(fs.readFileSync(pPath, "utf8"));
          const curSSha = sha256(fs.readFileSync(sPath, "utf8"));
          const curScoreSha = computeScoringSliceHash(exam, item.scoringIds, item.fieldIds);
          ineed(src.examVersion === exam.version, "source.examVersion out of date");
          ineed(src.problemSha256 === curPSha, "source.problemSha256 out of sync with screenProblem");
          ineed(src.solutionSha256 === curSSha, "source.solutionSha256 out of sync with screenSolution");
          ineed(src.examScoringSha256 === curScoreSha, "source.examScoringSha256 out of sync with exam.json");
        }
      }
    }

    // Check section orders are 1..N contiguous
    for (const [sid, orders] of sectionItemOrders.entries()) {
      const sorted = [...orders].sort((a, b) => a - b);
      const expected = sorted.map((_, i) => i + 1);
      need(
        JSON.stringify(sorted) === JSON.stringify(expected),
        `${sid} item order values must be 1..${sorted.length}, got ${JSON.stringify(sorted)}`,
      );
    }

    // Curation log completeness
    const loggedUnits = new Set();
    for (const entryLog of data.curationLog || []) {
      const u = scoringMap.get(entryLog.scoringId);
      need(!!u, `curationLog unknown scoringId: ${entryLog.scoringId}`);
      need(!loggedUnits.has(entryLog.scoringId), `duplicate curationLog scoringId: ${entryLog.scoringId}`);
      loggedUnits.add(entryLog.scoringId);
      need(["adopted", "excluded"].includes(entryLog.status), `invalid curation status: ${entryLog.status}`);
      need(typeof entryLog.reason === "string" && entryLog.reason.trim().length > 0, `curation reason required for ${entryLog.scoringId}`);
      if (entryLog.status === "excluded") {
        need(entryLog.itemId === null, `excluded unit ${entryLog.scoringId} must have itemId: null`);
        need(!assignedScoringIds.has(entryLog.scoringId), `excluded unit ${entryLog.scoringId} is also in items`);
      } else {
        need(typeof entryLog.itemId === "string" && itemsMap.has(entryLog.itemId), `adopted unit ${entryLog.scoringId} points to missing itemId ${entryLog.itemId}`);
        need(assignedScoringIds.get(entryLog.scoringId) === entryLog.itemId, `curationLog itemId mismatch for ${entryLog.scoringId}`);
      }
    }
    for (const u of exam.scoring) {
      need(loggedUnits.has(u.id), `curationLog missing scoring unit: ${u.id}`);
    }
  }

  // Also check index.json and runtime chunk consistency when checking all exams
  if (!examId && fs.existsSync(path.join(QUICK_TRY_ROOT, "index.json"))) {
    const indexData = JSON.parse(fs.readFileSync(path.join(QUICK_TRY_ROOT, "index.json"), "utf8"));
    const indexedIds = new Set((indexData.items || []).map((x) => x.id));
    if (
      indexedIds.size !== globalItemIds.size ||
      [...globalItemIds].some((id) => !indexedIds.has(id))
    ) {
      errors.push("index.json is out of sync with quick-try/exams/*.json (run node scripts/build_quick_try_index.mjs)");
    }

    const runtimeRoot = path.join(QUICK_TRY_ROOT, "runtime");
    const checkFragments = (html, frags, label) => {
      for (const m of String(html || "").matchAll(/<!--\s*@fragment:([A-Za-z0-9_-]+)\s*-->/g)) {
        if (!Object.hasOwn(frags || {}, m[1])) {
          errors.push(`${label}: unresolved @fragment:${m[1]}`);
        }
      }
    };
    for (const file of files) {
      const data = JSON.parse(fs.readFileSync(path.join(QUICK_TRY_EXAMS_DIR, file), "utf8"));
      const bySec = new Map();
      for (const it of data.items || []) {
        if (!bySec.has(it.sectionId)) bySec.set(it.sectionId, []);
        bySec.get(it.sectionId).push(it);
      }
      for (const [sid, secItems] of bySec.entries()) {
        const probPath = path.join(runtimeRoot, data.examId, `${sid}.problem.json`);
        const explPath = path.join(runtimeRoot, data.examId, `${sid}.explanation.json`);
        if (!fs.existsSync(probPath)) {
          errors.push(`Missing runtime chunk: runtime/${data.examId}/${sid}.problem.json (run node scripts/build_quick_try_index.mjs)`);
          continue;
        }
        if (!fs.existsSync(explPath)) {
          errors.push(`Missing runtime chunk: runtime/${data.examId}/${sid}.explanation.json (run node scripts/build_quick_try_index.mjs)`);
          continue;
        }
        const probData = JSON.parse(fs.readFileSync(probPath, "utf8"));
        const explData = JSON.parse(fs.readFileSync(explPath, "utf8"));
        const probIds = new Set((probData.items || []).map((x) => x.id));
        const explMap = explData.explanations || {};
        for (const it of secItems) {
          if (!probIds.has(it.id)) {
            errors.push(`runtime/${data.examId}/${sid}.problem.json missing item ${it.id}`);
          }
          if (!Object.hasOwn(explMap, it.id)) {
            errors.push(`runtime/${data.examId}/${sid}.explanation.json missing explanation for ${it.id}`);
          } else {
            checkFragments(explMap[it.id], explData.sharedFragments, `runtime/${data.examId}/${sid}.explanation.json:${it.id}`);
          }
        }
        for (const pit of probData.items || []) {
          checkFragments(pit.problemHtml, probData.sharedFragments, `runtime/${data.examId}/${sid}.problem.json:${pit.id}`);
        }
      }
    }
  }

  return { files, itemCount: globalItemIds.size, errors, warnings };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const result = validateQuickTry({ examId: targetExam, skipSourceSync });
  for (const w of result.warnings) console.warn("WARN:", w);
  if (result.errors.length) {
    for (const e of result.errors) console.error("ERR:", e);
    console.error(`FAIL Quick Try validation: ${result.errors.length} error(s)`);
    process.exit(1);
  }
  console.log(
    `PASS Quick Try validation: ${result.itemCount} items across ${result.files.length} exam file(s), 0 errors`,
  );
}
