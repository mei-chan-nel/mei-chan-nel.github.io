// Each node represents one occurrence. A URL can appear anywhere on the route.
export function createReadingRoute({ defaultNext, related, previous }) {
  function node(candidate, before = null, origin = null) {
    return { candidate, before, origin, next: null, children: new Map() };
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
      const fromOrigin = point.origin && await standardNext(point.origin);
      // A nested choice can already be its source's standard continuation.
      const primary = fromOrigin && fromOrigin.url !== point.candidate.url ? fromOrigin : own;
      const options = primary ? [primary] : [];
      const others = point.candidate.kind === "lab" ? []
        : point.origin ? [own, relations(point).lab] : relations(point).alternatives;
      for (const option of others) {
        if (option && !options.some((item) => item.kind === option.kind)) options.push(option);
      }
      return { primary, options };
    })();
  }

  async function returnChoices(point) {
    const origin = point.origin;
    return origin ? [
      origin.candidate,
      ...(await choices(origin)).options.filter((item) => item.url !== point.candidate.url),
    ] : [];
  }

  function child(point, candidate, primary) {
    if (point.next?.candidate.url === candidate.url) return point.next;
    let result = point.children.get(candidate.url);
    if (!result) {
      result = node(candidate, point, candidate === primary ? null : point);
      point.children.set(candidate.url, result);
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

  return { node, choices, returnChoices, child, predecessor, relations };
}
