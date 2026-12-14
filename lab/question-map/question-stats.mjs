import { readQuestionStats } from "../../assets/question-stats.mjs";

export async function loadQuestionStats(ids, { onCached, ...options } = {}) {
  const { records, expiresAt } = await readQuestionStats(ids, {
    ...options, onCached: onCached && (rows => onCached(toRates(rows))),
  });
  return { rates: toRates(records), expiresAt };
}

function toRates(records) {
  const rates = new Map();
  for (const [id, { attempts, correct }] of records) {
    if (attempts) rates.set(id, { attempts, correct, rate: correct / attempts });
  }
  return rates;
}
