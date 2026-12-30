// Each node represents one occurrence. A URL can appear anywhere on the route.
export function createReadingRoute({ defaultNext, related, previous, practice, mock }) {
  function node(candidate, before = null, origin = null, returnToOrigin = false) {
    return { candidate, before, origin, returnToOrigin, next: null, children: new Map() };
  }

  function standardNext(point) {
    if (point.candidate.kind === "app") return choices(point).then((plan) => plan.primary);
    return point.standardNext ??= Promise.resolve().then(() => defaultNext(point));
  }

  function relations(point) {
    return point.relations ??= related(point);
  }

  function choices(point) {
    return point.choices ??= (async () => {
      if (point.candidate.isAppSummary) {
        if (!point.origin) {
          const next = point.initialNext ?? null;
          return { primary: next, options: next ? [next] : [] };
        }
        return { primary: null, options: [] };
      }
      if (point.candidate.kind === "app") {
        // Copy the actual plan, including nested returns and the last video choice.
        // Recalculating it would reroll the term or lose the original default.
        const { primary, options } = point.origin.plan ?? await choices(point.origin);
        return { primary, options: options.filter((item) => item.kind !== "app") };
      }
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
      if (point.candidate.kind !== "lab" && !options.some((item) => item.kind === "app")) {
        const app = point.practice ??= practice?.(point);
        if (app) options.push(app);
      }
      if (point.candidate.kind !== "lab" && !options.some((item) => item.kind === "mock")) {
        const mockCard = point.mock ??= mock?.(point);
        if (mockCard) {
          if (options.length >= 5) {
            const labIndex = options.findIndex((item) => item.kind === "lab");
            if (labIndex >= 0) options.splice(labIndex, 1);
          }
          if (options.length < 5) options.push(mockCard);
        }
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
