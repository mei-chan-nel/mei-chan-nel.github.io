// Each node represents one occurrence. A URL can appear anywhere on the route.
export function createReadingRoute({ defaultNext, related, previous }) {
  function node(candidate, before = null, origin = null, returnToOrigin = false) {
    return { candidate, before, origin, returnToOrigin, next: null, children: new Map() };
  }

  function standardNext(point) {
    return point.standardNext ??= Promise.resolve().then(() => defaultNext(point));
  }

  function relations(point) {
    return point.relations ??= related(point);
  }

  function choices(point) {
    return point.choices ??= (async () => {
      const own = await standardNext(point);
      const fromOrigin = point.origin && (point.returnToOrigin ? point.origin.candidate : await standardNext(point.origin));
      // A nested choice can already be its source's standard continuation.
      const primary = fromOrigin && fromOrigin.url !== point.candidate.url ? fromOrigin : own;
      const options = primary ? [primary] : [];
      const others = point.candidate.kind === "lab" ? []
        : point.origin ? [own, ...relations(point).alternatives] : relations(point).alternatives;
      for (const option of others) {
        if (option && !options.some((item) => item.kind === option.kind)) options.push(option);
      }
      return { primary, options };
    })();
  }

  // Recompute only the alternatives. Keep the same default continuation and history.
  function refresh(point) {
    point.relations = null;
    point.choices = null;
    return choices(point);
  }

  function child(point, candidate, primary, { returnToOrigin = false } = {}) {
    if (point.next?.candidate.url === candidate.url && Boolean(point.next.returnToOrigin) === returnToOrigin) {
      return point.next;
    }
    const cacheKey = `${returnToOrigin ? "return:" : ""}${candidate.url}`;
    let result = point.children.get(cacheKey);
    if (!result) {
      result = node(candidate, point, candidate === primary && !returnToOrigin ? null : point, returnToOrigin);
      point.children.set(cacheKey, result);
    }
    return result;
  }

  function predecessor(point) {
    const candidate = previous(point.candidate);
    if (!candidate) return null;
    const result = node(candidate);
    result.next = point;
    result.children.set(point.candidate.url, point);
    return result;
  }

  return { node, choices, refresh, child, predecessor, relations };
}
