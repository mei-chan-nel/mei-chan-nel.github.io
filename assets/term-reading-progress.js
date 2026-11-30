// Use the published term state for both local progress and the list's read filters.
export function createTermReadingProgress({ model, storage, startTime, onChange, store = model.createStore(storage) }) {
  const clock = model.createReadingClock(startTime, false);
  const visited = new WeakSet();
  const pending = new Map();
  let states = Object.assign(Object.create(null), store.read());
  let timedTag = null;

  function update(tag, state) {
    const previous = states[tag];
    states[tag] = state;
    if (Boolean(previous?.read) !== state.read || Boolean(previous?.favorite) !== state.favorite) {
      onChange(tag, state, previous);
    }
  }

  function pendingProgress(tag) {
    if (!pending.has(tag)) pending.set(tag, { elapsed: 0, coverage: [] });
    return pending.get(tag);
  }

  function trackable(tag) {
    return !states[tag]?.read && !states[tag]?.manualUnread;
  }

  function sample(visible, now, viewportHeight, flush = false) {
    let nextTimedTag = null;
    for (const { article, top } of visible) {
      const { key: tag, element, body } = article;
      if (!visited.has(element)) {
        visited.add(element);
        if (states[tag]?.manualUnread) update(tag, store.beginReading(tag));
      }
      if (!trackable(tag)) continue;

      const visibleRange = model.visibleRange(body.getBoundingClientRect(), viewportHeight);
      if (visibleRange.length) {
        const pendingCoverage = pending.get(tag)?.coverage ?? [];
        const previous = model.mergeCoverage([...(states[tag]?.coverage ?? []), ...pendingCoverage]);
        const coverage = model.mergeCoverage([...previous, ...visibleRange]);
        if (coverage.length !== previous.length || coverage.some(([start, end], index) => {
          return start !== previous[index][0] || end !== previous[index][1];
        })) {
          pendingProgress(tag).coverage = coverage;
        }
      }
      if (top <= 0) nextTimedTag = tag;
    }

    const elapsed = clock(now, nextTimedTag !== null);
    if (timedTag !== null && elapsed > 0 && trackable(timedTag)) {
      pendingProgress(timedTag).elapsed += elapsed;
    }
    timedTag = nextTimedTag;

    for (const [tag, progress] of pending) {
      const state = states[tag];
      if (!trackable(tag)) {
        pending.delete(tag);
        continue;
      }
      const enoughTime = (state?.time ?? 0) + progress.elapsed >= model.CONFIG.readTimeMs;
      const enoughCoverage = model.coverageRatio([...(state?.coverage ?? []), ...progress.coverage])
        >= model.CONFIG.readReach;
      if (flush || enoughTime || enoughCoverage) {
        pending.delete(tag);
        update(tag, store.progress(tag, progress.elapsed, progress.coverage));
      }
    }
  }

  function reload() {
    const next = store.reload();
    const tags = new Set([...Object.keys(states), ...Object.keys(next)]);
    const readChanged = [...tags].some((tag) => Boolean(states[tag]?.read) !== Boolean(next[tag]?.read));
    states = Object.assign(Object.create(null), next);
    for (const tag of pending.keys()) {
      if (!trackable(tag)) pending.delete(tag);
    }
    return readChanged;
  }

  return {
    sample,
    reload,
    get: (tag) => states[tag],
    markVisited: (element) => visited.add(element),
    toggleRead(tag, element) {
      visited.add(element);
      pending.delete(tag);
      update(tag, store.toggleRead(tag));
    },
    toggleFavorite(tag) {
      update(tag, store.toggleFavorite(tag));
    },
  };
}
