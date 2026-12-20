import { expandQuickTryHtml } from "./quick-try.mjs?v=2026122002";

export const manifestCache = new Map();
export const documentCache = new Map();
export const quickTryJsonCache = new Map();
export const warmedSubresources = new Set();

export function shouldAutoPrefetch(nav = globalThis.navigator) {
  const conn = nav?.connection;
  if (!conn) return true;
  if (conn.saveData === true) return false;
  if (/^(slow-2g|2g)$/.test(String(conn.effectiveType || ""))) return false;
  return true;
}

export function scheduleIdleWork(
  task,
  { delayMs = 300, timeoutMs = 1800 } = {},
) {
  let canceled = false;
  let timerId = null;
  let idleId = null;
  const run = () => {
    if (canceled) return;
    try {
      const result = task();
      if (result && typeof result.catch === "function") {
        result.catch(() => {});
      }
    } catch {
      /* background work must never surface uncaught errors */
    }
  };
  timerId = setTimeout(() => {
    timerId = null;
    if (canceled) return;
    if (typeof globalThis.requestIdleCallback === "function") {
      idleId = globalThis.requestIdleCallback(
        () => {
          idleId = null;
          run();
        },
        { timeout: timeoutMs },
      );
    } else {
      timerId = setTimeout(() => {
        timerId = null;
        run();
      }, 0);
    }
  }, delayMs);

  return () => {
    canceled = true;
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    if (idleId !== null && typeof globalThis.cancelIdleCallback === "function") {
      globalThis.cancelIdleCallback(idleId);
      idleId = null;
    }
  };
}

export function fetchJsonCached(cache, url, errorMessage, fetchImpl = fetch) {
  if (!cache.has(url)) {
    const promise = Promise.resolve()
      .then(() => fetchImpl(url))
      .then((r) => {
        if (!r.ok) throw Error(errorMessage);
        return r.json();
      })
      .catch((error) => {
        cache.delete(url);
        throw error;
      });
    cache.set(url, promise);
  }
  return cache.get(url);
}

export function fetchTextCached(cache, url, errorMessage, fetchImpl = fetch) {
  if (!cache.has(url)) {
    const promise = Promise.resolve()
      .then(() => fetchImpl(url))
      .then((r) => {
        if (!r.ok) throw Error(errorMessage);
        return r.text();
      })
      .catch((error) => {
        cache.delete(url);
        throw error;
      });
    cache.set(url, promise);
  }
  return cache.get(url);
}

export function fetchExamManifest(url, fetchImpl = fetch) {
  return fetchJsonCached(
    manifestCache,
    url,
    "問題データを読み込めません。もう一度お試しください。",
    fetchImpl,
  );
}

export function fetchSectionDocument(url, fetchImpl = fetch) {
  return fetchTextCached(
    documentCache,
    url,
    "問題を読み込めません。大問を選び直してください。",
    fetchImpl,
  );
}

export function fetchQuickTryChunk(url, fetchImpl = fetch) {
  return fetchJsonCached(
    quickTryJsonCache,
    url,
    "クイックトライの問題データを読み込めません。",
    fetchImpl,
  );
}

function resolveAssetUrl(raw, baseUrl) {
  const value = String(raw || "").trim();
  if (!value) return null;
  if (/^(data:|blob:|javascript:|#)/i.test(value)) return null;
  try {
    return new URL(value, baseUrl).href;
  } catch {
    return null;
  }
}

function getAttr(attrText, name) {
  const re = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\\\`]+))`,
    "i",
  );
  const match = re.exec(attrText || "");
  return match ? (match[1] ?? match[2] ?? match[3] ?? "") : "";
}

export function extractSubresourceUrls(html, baseUrl) {
  const source = String(html || "");
  const styles = new Set();
  const images = new Set();

  for (const m of source.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = m[1];
    const rel = getAttr(attrs, "rel").toLowerCase().split(/\s+/);
    if (!rel.includes("stylesheet")) continue;
    const href = resolveAssetUrl(getAttr(attrs, "href"), baseUrl);
    if (href) styles.add(href);
  }

  for (const m of source.matchAll(/<img\b([^>]*)>/gi)) {
    const attrs = m[1];
    const src = resolveAssetUrl(getAttr(attrs, "src"), baseUrl);
    if (src) images.add(src);
  }

  return {
    styles: [...styles],
    images: [...images],
  };
}

export function warmSubresources(
  { styles = [], images = [] } = {},
  { fetchImpl = fetch, ImageCtor = globalThis.Image } = {},
) {
  for (const url of styles) {
    if (!url || warmedSubresources.has(url)) continue;
    warmedSubresources.add(url);
    Promise.resolve()
      .then(() => fetchImpl(url, { credentials: "same-origin", priority: "low" }))
      .then((r) => {
        if (!r?.ok) warmedSubresources.delete(url);
      })
      .catch(() => warmedSubresources.delete(url));
  }

  for (const url of images) {
    if (!url || warmedSubresources.has(url)) continue;
    warmedSubresources.add(url);
    if (typeof ImageCtor === "function") {
      try {
        const img = new ImageCtor();
        img.decoding = "async";
        img.onerror = () => warmedSubresources.delete(url);
        img.src = url;
        continue;
      } catch {
        warmedSubresources.delete(url);
      }
    }
    warmedSubresources.add(url);
    Promise.resolve()
      .then(() => fetchImpl(url, { credentials: "same-origin", priority: "low" }))
      .then((r) => {
        if (!r?.ok) warmedSubresources.delete(url);
      })
      .catch(() => warmedSubresources.delete(url));
  }
}

export async function prefetchQuickTryProblem({
  item,
  manifestUrl,
  problemUrl,
  mockExamsRootUrl,
  fetchImpl = fetch,
  ImageCtor = globalThis.Image,
} = {}) {
  if (!item || !manifestUrl || !problemUrl) return;
  const manifestPromise = fetchExamManifest(manifestUrl, fetchImpl).catch(() => null);
  const problemPromise = fetchQuickTryChunk(problemUrl, fetchImpl).catch(() => null);
  const [, problemData] = await Promise.all([manifestPromise, problemPromise]);
  if (!problemData || !mockExamsRootUrl) return;
  try {
    const fullItem = (problemData.items || []).find((x) => x.id === item.id);
    if (!fullItem) return;
    const sa = problemData.sectionAsset || problemData.sectionAssets?.[item.sectionId];
    if (!sa) return;
    const expanded = expandQuickTryHtml(
      fullItem.problemHtml || "",
      problemData.sharedFragments || {},
    );
    const sectionBaseUrl = new URL(
      String(sa.baseHref || "").replace(/^\/+/, ""),
      mockExamsRootUrl,
    ).href;
    const subresources = extractSubresourceUrls(
      `${sa.problemHead || ""}\n${expanded}`,
      sectionBaseUrl,
    );
    warmSubresources(subresources, { fetchImpl, ImageCtor });
  } catch {
    /* ignore warmup subresource errors */
  }
}

export async function prefetchQuickTryExplanation({
  itemId,
  explanationUrl,
  mockExamsRootUrl,
  fetchImpl = fetch,
  ImageCtor = globalThis.Image,
} = {}) {
  if (!itemId || !explanationUrl) return;
  const explData = await fetchQuickTryChunk(explanationUrl, fetchImpl).catch(
    () => null,
  );
  if (!explData || !mockExamsRootUrl) return;
  try {
    const sa = explData.sectionAsset;
    if (!sa) return;
    const rawHtml = explData.explanations?.[itemId] || "";
    const expanded = expandQuickTryHtml(rawHtml, explData.sharedFragments || {});
    const sectionBaseUrl = new URL(
      String(sa.baseHref || "").replace(/^\/+/, ""),
      mockExamsRootUrl,
    ).href;
    const subresources = extractSubresourceUrls(
      `${sa.solutionHead || ""}\n${expanded}`,
      sectionBaseUrl,
    );
    warmSubresources(subresources, { fetchImpl, ImageCtor });
  } catch {
    /* ignore warmup subresource errors */
  }
}

export async function prefetchExamSection({
  section,
  examBaseUrl,
  mode = "problem",
  includeProblem = false,
  fetchImpl = fetch,
  ImageCtor = globalThis.Image,
} = {}) {
  if (!section || !examBaseUrl) return;
  const targets = [];
  if (mode === "problem") {
    const rel = section.screenProblem || section.problem;
    if (rel) targets.push(rel);
  } else if (mode === "reading") {
    const solRel = section.screenSolution || section.solution;
    if (solRel) targets.push(solRel);
    if (includeProblem) {
      const probRel = section.screenProblem || section.problem;
      if (probRel && probRel !== solRel) targets.push(probRel);
    }
  }
  await Promise.all(
    targets.map(async (rel) => {
      try {
        const url = new URL(rel, examBaseUrl).href;
        const html = await fetchSectionDocument(url, fetchImpl);
        const subresources = extractSubresourceUrls(html, url);
        warmSubresources(subresources, { fetchImpl, ImageCtor });
      } catch {
        /* ignore prefetch errors; foreground navigation will retry */
      }
    }),
  );
}
