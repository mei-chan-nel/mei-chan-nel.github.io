(() => {
  "use strict";
  const model = window.StudyAtlasTerms;
  const element = document.querySelector("[data-term-article]");
  const controls = element?.querySelector("[data-term-page-state]");
  const tag = document.querySelector('meta[name="study-atlas-term-tag"]')?.content;
  if (!model || !controls || !tag) return;

  const storage = {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
  };
  const store = model.createStore(storage, () => {
    element.querySelector("[data-term-storage-message]").textContent = "このブラウザでは既読・お気に入りを保存できません。";
  });

  function render(articleControls, term, state = {}) {
    const status = articleControls.querySelector("[data-term-read-status]");
    const star = articleControls.querySelector("[data-term-favorite]");
    articleControls.hidden = false;
    status.textContent = state.read ? "既読" : "未読";
    status.setAttribute("aria-pressed", String(Boolean(state.read)));
    status.setAttribute("aria-label", `${term}を${state.read ? "未読に戻す" : "既読にする"}`);
    star.setAttribute("aria-pressed", String(Boolean(state.favorite)));
    star.setAttribute("aria-label", `${term}をお気に入り${state.favorite ? "から解除" : "に登録"}`);
    star.firstElementChild.textContent = state.favorite ? "★" : "☆";
  }

  function onPreference(event) {
    if (event.target.closest("[data-term-read-status]")) render(controls, tag, store.toggleRead(tag));
    if (event.target.closest("[data-term-favorite]")) render(controls, tag, store.toggleFavorite(tag));
  }

  const saved = store.read()[tag];
  controls.addEventListener("click", onPreference);
  render(controls, tag, saved?.manualUnread ? store.beginReading(tag) : saved);
  function begin() {
    import("./term-reading.js?v=2026120103").then(({ startTermReading }) => {
      if (startTermReading({ element, tag, model, store, render, storage })) {
        controls.removeEventListener("click", onPreference);
      }
    }).catch((error) => console.warn("用語解説の連続表示を開始できませんでした。", error));
  }
  requestAnimationFrame(() => setTimeout(() => {
    if (!window.PerformanceObserver?.supportedEntryTypes?.includes("paint")) {
      requestAnimationFrame(begin);
      return;
    }
    const observer = new PerformanceObserver((list) => {
      if (list.getEntriesByName("first-contentful-paint").length) {
        observer.disconnect();
        begin();
      }
    });
    observer.observe({ type: "paint", buffered: true });
  }, 0));
})();

// Locate normalized search words inside the explanation, preserving the article markup.
(() => {
  const model = window.StudyAtlasTerms;
  const body = document.querySelector('#term-explanation');
  if (!model || !body) return;
  function jumpToMatch() {
    if (!location.hash.startsWith('#term-find=')) return;
    let words;
    try { words = model.keywords(decodeURIComponent(location.hash.slice(11))).slice(0,20); } catch (_) { return; }
    body.querySelectorAll('mark.term-search-hit').forEach(mark => mark.replaceWith(document.createTextNode(mark.textContent)));
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let text = '', node;
    while ((node = walker.nextNode())) {
      if (node.parentElement.closest('script,style,nav,button,.choice-list,[data-manual-ad]')) continue;
      nodes.push({node, start:text.length});
      text += node.textContent;
    }
    const ranges = model.matchRanges(text, words);
    let first;
    for (const {node,start} of nodes) {
      const local = ranges.map(([a,b]) => [Math.max(0,a-start),Math.min(node.length,b-start)]).filter(([a,b])=>a<b);
      if (!local.length) continue;
      const fragment = document.createDocumentFragment();
      let cursor = 0;
      for (const [a,b] of local) {
        fragment.append(document.createTextNode(node.textContent.slice(cursor,a)));
        const mark = document.createElement('mark');
        mark.className = 'term-search-hit';
        mark.textContent = node.textContent.slice(a,b);
        fragment.append(mark);
        first ||= mark;
        cursor = b;
      }
      fragment.append(document.createTextNode(node.textContent.slice(cursor)));
      node.replaceWith(fragment);
    }
    if (first) {
      first.tabIndex = -1;
      first.focus({preventScroll:true});
      first.scrollIntoView({block:'center',behavior:'instant'});
    }
  }
  window.addEventListener('hashchange',jumpToMatch);
  window.addEventListener('load',jumpToMatch,{once:true});
  jumpToMatch();
})();
