import { readQuestionStats } from "../../assets/question-stats.mjs";

export async function loadQuestionStats(ids, options) {
  const { records, expiresAt } = await readQuestionStats(ids, options);
  const rates = new Map();
  for (const [id, { attempts, correct }] of records) {
    if (attempts) rates.set(id, { attempts, correct, rate: correct / attempts });
  }
  return { rates, expiresAt };
}
