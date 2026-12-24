import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const DEFAULT_SUPABASE_URL = "https://yygezzpowsvpzarqdtls.supabase.co";
const DEFAULT_PUBLISHABLE_KEY = "sb_publishable_rQmX7MCx_8W3nz-xWXQBpA_CHzdRQSk";
const DEFAULT_CATALOG = "mock-exams/catalog.json";
const DEFAULT_OUT = "data/mock-exam-stats.json";
const VALID_SECTIONS = new Set(["q1", "q2a", "q2b", "q3", "q4"]);
const RETRY_DELAYS_MS = [2000, 5000];
const REQUEST_TIMEOUT_MS = 20000;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateEdition(id, version) {
  if (
    typeof id !== "string" ||
    !/^[A-Za-z0-9_-]{1,100}$/.test(id) ||
    !Number.isInteger(version) ||
    version < 1 ||
    version > 2147483647
  ) {
    throw new Error(`Invalid mock exam edition: id=${String(id)} version=${String(version)}`);
  }
}

export function collectCatalogEditions(catalog) {
  if (!Array.isArray(catalog) || !catalog.length) {
    throw new Error("Invalid catalog: expected a non-empty array");
  }
  const byKey = new Map();
  const add = (id, version) => {
    validateEdition(id, version);
    const key = `${id}:${version}`;
    if (!byKey.has(key)) byKey.set(key, { id, version, key });
  };
  for (const entry of catalog) {
    if (!isPlainObject(entry)) throw new Error("Invalid catalog entry");
    add(entry.id, entry.version);
    if (entry.versions != null) {
      if (!Array.isArray(entry.versions)) {
        throw new Error(`Invalid versions list for exam "${entry.id}"`);
      }
      for (const prev of entry.versions) {
        if (!isPlainObject(prev)) {
          throw new Error(`Invalid previous version entry for exam "${entry.id}"`);
        }
        add(entry.id, prev.version);
      }
    }
  }
  return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
}

export function normalizeMockExamStats(rawExams, { generatedAt = new Date().toISOString(), expectedKeys = [] } = {}) {
  if (!isPlainObject(rawExams)) {
    throw new Error("Invalid mock exam stats payload: expected { exams: { ... } }");
  }
  if (typeof generatedAt !== "string" || !generatedAt.trim()) {
    throw new Error("Invalid generatedAt timestamp");
  }
  for (const key of expectedKeys) {
    if (!Object.hasOwn(rawExams, key)) {
      throw new Error(`Missing expected mock exam edition "${key}"`);
    }
  }

  const exams = {};
  const keys = Object.keys(rawExams).sort();
  for (const key of keys) {
    const rows = rawExams[key];
    if (!Array.isArray(rows)) {
      throw new Error(`Invalid items array for mock exam "${key}"`);
    }
    const seen = new Set();
    const normalizedRows = [];
    for (const row of rows) {
      if (!isPlainObject(row)) {
        throw new Error(`Invalid stats row for mock exam "${key}"`);
      }
      const { section_id, scoring_id } = row;
      const answered_count = Number(row.answered_count);
      const correct_count = Number(row.correct_count);
      const points_sum = Number(row.points_sum);
      if (
        typeof scoring_id !== "string" ||
        !scoring_id ||
        seen.has(scoring_id) ||
        !VALID_SECTIONS.has(section_id) ||
        row.answered_count == null ||
        row.correct_count == null ||
        row.points_sum == null ||
        !Number.isSafeInteger(answered_count) ||
        answered_count < 0 ||
        !Number.isSafeInteger(correct_count) ||
        correct_count < 0 ||
        correct_count > answered_count ||
        !Number.isFinite(points_sum) ||
        points_sum < 0 ||
        (answered_count === 0 && points_sum !== 0)
      ) {
        throw new Error(`Invalid stats row "${scoring_id}" in mock exam "${key}"`);
      }
      seen.add(scoring_id);
      normalizedRows.push({
        section_id,
        scoring_id,
        answered_count,
        correct_count,
        points_sum,
      });
    }
    normalizedRows.sort((a, b) =>
      a.section_id.localeCompare(b.section_id) || a.scoring_id.localeCompare(b.scoring_id),
    );
    exams[key] = normalizedRows;
  }

  return { generatedAt, exams };
}

function parseArgs(argv) {
  const options = {
    catalog: DEFAULT_CATALOG,
    out: DEFAULT_OUT,
    fallbackUrl: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--catalog") {
      options.catalog = argv[++i];
      if (!options.catalog) throw new Error("--catalog requires a file path");
    } else if (arg === "--out") {
      options.out = argv[++i];
      if (!options.out) throw new Error("--out requires a file path");
    } else if (arg === "--fallback-url") {
      options.fallbackUrl = argv[++i];
      if (!options.fallbackUrl) throw new Error("--fallback-url requires a URL");
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

async function fetchEditionFromSupabase({ supabaseUrl, publishableKey, edition }) {
  const endpoint = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/get_mock_exam_stats`;
  let lastError;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          apikey: publishableKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          p_exam_id: edition.id,
          p_exam_version: edition.version,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} for ${edition.key}`);
      }
      const raw = await response.json();
      if (!isPlainObject(raw) || !Array.isArray(raw.items)) {
        throw new Error(`Invalid RPC response for ${edition.key}`);
      }
      return raw.items;
    } catch (error) {
      lastError = error;
      if (attempt < RETRY_DELAYS_MS.length) {
        const waitMs = RETRY_DELAYS_MS[attempt];
        console.warn(`Attempt ${attempt + 1} for ${edition.key} failed (${error.message}); retrying in ${waitMs}ms...`);
        await delay(waitMs);
      }
    }
  }
  throw lastError;
}

async function fetchAllFromSupabase({ supabaseUrl, publishableKey, editions }) {
  const rawExams = {};
  for (const edition of editions) {
    rawExams[edition.key] = await fetchEditionFromSupabase({ supabaseUrl, publishableKey, edition });
  }
  return normalizeMockExamStats(rawExams, {
    generatedAt: new Date().toISOString(),
    expectedKeys: editions.map((e) => e.key),
  });
}

async function fetchFallback(fallbackUrl, editions) {
  const response = await fetch(fallbackUrl, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Fallback HTTP ${response.status}`);
  }
  const raw = await response.json();
  if (typeof raw?.generatedAt !== "string" || !raw.generatedAt.trim() || !isPlainObject(raw.exams)) {
    throw new Error("Fallback JSON is missing generatedAt or exams");
  }
  const merged = { ...raw.exams };
  for (const edition of editions) {
    if (!Object.hasOwn(merged, edition.key)) {
      console.warn(`WARNING: Fallback missing new edition "${edition.key}"; filling with []`);
      merged[edition.key] = [];
    }
  }
  return normalizeMockExamStats(merged, {
    generatedAt: raw.generatedAt,
    expectedKeys: editions.map((e) => e.key),
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const supabaseUrl = process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || DEFAULT_PUBLISHABLE_KEY;
  const catalog = JSON.parse(await readFile(resolve(options.catalog), "utf8"));
  const editions = collectCatalogEditions(catalog);

  let snapshot;
  try {
    snapshot = await fetchAllFromSupabase({ supabaseUrl, publishableKey, editions });
  } catch (error) {
    if (!options.fallbackUrl) throw error;
    console.warn(`WARNING: Supabase fetch failed (${error.message}); falling back to ${options.fallbackUrl}`);
    snapshot = await fetchFallback(options.fallbackUrl, editions);
  }

  const outPath = resolve(options.out);
  const tmpPath = `${outPath}.tmp`;
  const payload = JSON.stringify(snapshot);
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(tmpPath, payload, "utf8");
  await rename(tmpPath, outPath);

  const totalItems = Object.values(snapshot.exams).reduce((sum, rows) => sum + rows.length, 0);
  const bytes = Buffer.byteLength(payload, "utf8");
  console.log(
    `Wrote ${outPath}: ${Object.keys(snapshot.exams).length} editions, ${totalItems} items, generatedAt=${snapshot.generatedAt}, ${bytes} bytes`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`ERROR: ${error.message}`);
    process.exitCode = 1;
  });
}
