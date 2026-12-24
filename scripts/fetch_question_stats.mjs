import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const DEFAULT_SUPABASE_URL = "https://yygezzpowsvpzarqdtls.supabase.co";
const DEFAULT_PUBLISHABLE_KEY = "sb_publishable_rQmX7MCx_8W3nz-xWXQBpA_CHzdRQSk";
const DEFAULT_OUT = "data/question-stats.json";
const RETRY_DELAYS_MS = [2000, 5000];
const REQUEST_TIMEOUT_MS = 20000;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonNegativeSafeInt(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function normalizeQuestionStats(raw, { generatedAt = new Date().toISOString(), minCount = 1 } = {}) {
  if (!isPlainObject(raw) || !isPlainObject(raw.questions)) {
    throw new Error("Invalid question stats payload: expected { questions: { ... } }");
  }
  if (typeof generatedAt !== "string" || !generatedAt.trim()) {
    throw new Error("Invalid generatedAt timestamp");
  }

  const questions = {};
  const ids = Object.keys(raw.questions).sort();
  for (const id of ids) {
    const record = raw.questions[id];
    if (!isPlainObject(record)) {
      throw new Error(`Invalid stats record for question "${id}"`);
    }
    const { attempts, correct, choices } = record;
    if (!isNonNegativeSafeInt(attempts)) {
      throw new Error(`Invalid attempts count for question "${id}"`);
    }
    if (!isNonNegativeSafeInt(correct) || correct > attempts) {
      throw new Error(`Invalid correct count for question "${id}"`);
    }
    const normalized = { attempts, correct };
    if (choices != null) {
      if (!isPlainObject(choices)) {
        throw new Error(`Invalid choices object for question "${id}"`);
      }
      const sortedChoices = {};
      for (const choiceId of Object.keys(choices).sort()) {
        const count = choices[choiceId];
        if (!isNonNegativeSafeInt(count) || count > attempts) {
          throw new Error(`Invalid choice count for "${id}" / "${choiceId}"`);
        }
        sortedChoices[choiceId] = count;
      }
      normalized.choices = sortedChoices;
    }
    questions[id] = normalized;
  }

  if (ids.length < minCount) {
    throw new Error(`Question stats count ${ids.length} is below required minimum ${minCount}`);
  }

  return { generatedAt, questions };
}

function parseArgs(argv) {
  const options = {
    out: DEFAULT_OUT,
    minCount: 1,
    fallbackUrl: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out") {
      options.out = argv[++i];
      if (!options.out) throw new Error("--out requires a file path");
    } else if (arg === "--min-count") {
      const value = Number(argv[++i]);
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new Error("--min-count must be a non-negative integer");
      }
      options.minCount = value;
    } else if (arg === "--fallback-url") {
      options.fallbackUrl = argv[++i];
      if (!options.fallbackUrl) throw new Error("--fallback-url requires a URL");
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

async function fetchFromSupabase({ supabaseUrl, publishableKey, minCount }) {
  const endpoint = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/get_question_stats`;
  let lastError;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          apikey: publishableKey,
          Authorization: `Bearer ${publishableKey}`,
          "Content-Type": "application/json",
        },
        body: "{}",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const raw = await response.json();
      return normalizeQuestionStats(raw, { generatedAt: new Date().toISOString(), minCount });
    } catch (error) {
      lastError = error;
      if (attempt < RETRY_DELAYS_MS.length) {
        const waitMs = RETRY_DELAYS_MS[attempt];
        console.warn(`Attempt ${attempt + 1} failed (${error.message}); retrying in ${waitMs}ms...`);
        await delay(waitMs);
      }
    }
  }
  throw lastError;
}

async function fetchFallback(fallbackUrl, minCount) {
  const response = await fetch(fallbackUrl, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Fallback HTTP ${response.status}`);
  }
  const raw = await response.json();
  if (typeof raw?.generatedAt !== "string" || !raw.generatedAt.trim()) {
    throw new Error("Fallback JSON is missing generatedAt");
  }
  return normalizeQuestionStats(raw, { generatedAt: raw.generatedAt, minCount });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const supabaseUrl = process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || DEFAULT_PUBLISHABLE_KEY;

  let snapshot;
  try {
    snapshot = await fetchFromSupabase({
      supabaseUrl,
      publishableKey,
      minCount: options.minCount,
    });
  } catch (error) {
    if (!options.fallbackUrl) throw error;
    console.warn(`WARNING: Supabase fetch failed (${error.message}); falling back to ${options.fallbackUrl}`);
    snapshot = await fetchFallback(options.fallbackUrl, options.minCount);
  }

  const outPath = resolve(options.out);
  const tmpPath = `${outPath}.tmp`;
  const payload = JSON.stringify(snapshot);
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(tmpPath, payload, "utf8");
  await rename(tmpPath, outPath);

  const count = Object.keys(snapshot.questions).length;
  const bytes = Buffer.byteLength(payload, "utf8");
  console.log(`Wrote ${outPath}: ${count} questions, generatedAt=${snapshot.generatedAt}, ${bytes} bytes`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`ERROR: ${error.message}`);
    process.exitCode = 1;
  });
}
