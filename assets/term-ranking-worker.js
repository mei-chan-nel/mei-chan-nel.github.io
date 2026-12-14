import "./term-state.js?v=2026120204";
import { rankGlobal, rankPersonal } from "./term-order.js";

const model = self.StudyAtlasTerms;
let related;

async function loadRelated(terms, questionTags) {
  const available = new Set(terms);
  const index = new Map();
  for (const [id, tags] of Object.entries(questionTags)) {
    const linked = Array.isArray(tags) ? tags.filter((tag) => available.has(tag)) : [];
    if (linked.length) index.set(id, linked);
  }
  return index;
}

async function loadGlobal(index) {
  const { readQuestionStats } = await import("./question-stats.mjs");
  const { records, complete, savedAt } = await readQuestionStats([...index.keys()], {
    partial: true, signal: AbortSignal.timeout(6500),
    onCached(snapshot) {
      // A saved ranking wins over partial data. Otherwise this can guide the
      // next card immediately, without saving a new freshness timestamp.
      self.postMessage({ type: "global", complete: false, order: rankGlobal(index, snapshot) });
    },
  });
  return { order: rankGlobal(index, records), complete, savedAt };
}

self.addEventListener("message", async ({ data }) => {
  if (data.type === "init") {
    related = loadRelated(data.terms, data.questionTags).catch(() => new Map());
    if (data.refreshGlobal) {
      const result = await related.then(loadGlobal).catch(() => ({ order: [], complete: false }));
      self.postMessage({ type: "global", ...result });
    }
  }
  if (data.type === "history") {
    let history = null;
    try {
      history = JSON.parse(data.value);
    } catch {
      // 読めない学習履歴は、履歴がまだない場合と同じように扱う。
    }
    const order = await related.then((index) => rankPersonal(index, history ?? {}, model)).catch(() => []);
    self.postMessage({ type: "personal", requestId: data.requestId, order });
  }
});
