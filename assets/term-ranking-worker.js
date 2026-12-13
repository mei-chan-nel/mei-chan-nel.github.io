import "./term-state.js?v=2026120102";
import { rankGlobal, rankPersonal } from "./term-order.js";

const TAGS_URL = "/data/term-question-tags.json";
const model = self.StudyAtlasTerms;
// 学習アプリの公開用集計RPC。取得するのは問題IDに対応する匿名集計のみ。
const STATS_URL = "https://yygezzpowsvpzarqdtls.supabase.co/rest/v1/rpc/get_question_stats";
const PUBLISHABLE_KEY = "sb_publishable_rQmX7MCx_8W3nz-xWXQBpA_CHzdRQSk";
const BATCH_SIZE = 200;
const MAX_CONCURRENT_BATCHES = 3;
let related;

async function fetchJson(url, options, signal) {
  const response = await fetch(url, { ...options, signal, priority: "low" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function loadRelated(terms) {
  const questionTags = await fetchJson(TAGS_URL, {}, AbortSignal.timeout(8000));
  const available = new Set(terms);
  const index = new Map();
  for (const [id, tags] of Object.entries(questionTags)) {
    const linked = Array.isArray(tags) ? tags.filter((tag) => available.has(tag)) : [];
    if (linked.length) index.set(id, linked);
  }
  return index;
}

async function loadGlobal(index) {
  const ids = [...index.keys()];
  const stats = new Map();
  // セッションの統計取得に共通の上限を設け、部分的に取得できた集計は活用する。
  const signal = AbortSignal.timeout(6500);
  let offset = 0;
  let failed = false;
  async function readBatches() {
    while (offset < ids.length && !signal.aborted && !failed) {
      const batch = ids.slice(offset, offset + BATCH_SIZE);
      offset += BATCH_SIZE;
      try {
        const result = await fetchJson(STATS_URL, {
          method: "POST",
          headers: {
            apikey: PUBLISHABLE_KEY,
            Authorization: `Bearer ${PUBLISHABLE_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ p_ids: batch }),
        }, signal);
        if (!result?.questions || typeof result.questions !== "object" || Array.isArray(result.questions)) {
          throw new Error("Invalid question statistics");
        }
        for (const id of batch) {
          if (result?.questions?.[id]) stats.set(id, result.questions[id]);
        }
      } catch {
        failed = true;
      }
    }
  }
  await Promise.all(Array.from({ length: MAX_CONCURRENT_BATCHES }, readBatches));
  return { order: rankGlobal(index, stats), complete: !failed && !signal.aborted && offset >= ids.length };
}

self.addEventListener("message", async ({ data }) => {
  if (data.type === "init") {
    related = loadRelated(data.terms).catch(() => new Map());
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
