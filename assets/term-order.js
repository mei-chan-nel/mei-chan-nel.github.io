export function rankPersonal(related, records, model) {
  const scores = new Map();
  for (const [id, tags] of related) {
    if (!model.questionState(records[id])?.wrong) continue;
    for (const tag of tags) scores.set(tag, (scores.get(tag) ?? 0) + 1);
  }
  const tieScores = model.recommendationScores(records, Object.fromEntries(related));
  return rank(scores, tieScores);
}

export function rankGlobal(related, stats) {
  const evidence = new Map();
  for (const [id, tags] of related) {
    const { attempts, correct } = stats.get(id) ?? {};
    if (!Number.isInteger(attempts) || !Number.isInteger(correct)
      || attempts <= 0 || correct < 0 || correct > attempts) continue;
    // 少数の回答は軽く扱い、低正答率の問題が複数あれば平均の信頼度を上げる。
    const weight = attempts / (attempts + 10);
    const error = (attempts - correct) / (attempts + 10);
    for (const tag of tags) {
      const score = evidence.get(tag) ?? { weight: 0, error: 0 };
      score.weight += weight;
      score.error += error;
      evidence.set(tag, score);
    }
  }
  return rank(new Map([...evidence].map(([tag, { weight, error }]) => [tag, error / (1 + weight)])));
}

function rank(scores, tieScores = new Map()) {
  return [...scores]
    .map(([tag, score]) => ({ tag, score, tie: Math.random() }))
    .sort((left, right) => right.score - left.score
      || (tieScores.get(right.tag) ?? 0) - (tieScores.get(left.tag) ?? 0)
      || right.tie - left.tie)
    .map(({ tag }) => tag);
}

export function availableTerms(terms, shown, current, last) {
  const eligible = terms.filter((tag) => tag !== current && tag !== last);
  const unshown = eligible.filter((tag) => !shown.has(tag));
  return unshown.length ? unshown : eligible;
}

export function chooseTerm(candidates, read, personal, global, random = Math.random) {
  const unread = candidates.filter((tag) => !read.has(tag));
  const pool = unread.length ? unread : candidates;
  const recommended = unread.length
    ? personal.find((tag) => unread.includes(tag)) ?? global.find((tag) => unread.includes(tag))
    : undefined;
  return recommended ?? pool[Math.floor(random() * pool.length)];
}
