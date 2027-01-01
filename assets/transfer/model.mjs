// Study records keep the application's original five history fields. Bookmarks
// and study days are merged independently.
export const GROUPS = [
  "learning",
  "days",
  "saved",
  "choices",
  "read",
  "favorite",
  "exams",
  "pauses",
  "quicktry",
  "programs",
  "circuit",
  "flow",
  "cpu",
];
export const FILES = ["programs", "circuit", "flow", "cpu"];
export const FLAGS = ["days", "saved", "read", "favorite"];
export const INTERVAL = 120_000,
  RECHECK = 300_000;
export const dict = () => Object.create(null);
export const canonical = (v) =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, x[k]]),
        )
      : x,
  );
export const same = (a, b) => canonical(a) === canonical(b);
export async function digest(s) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    typeof s === "string" ? new TextEncoder().encode(s) : s,
  );
  return Array.from(new Uint8Array(bytes).slice(0, 16), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export function groupsFor(path) {
  if (path.includes("/data-sync/")) return GROUPS;
  if (path.includes("/terms/")) return ["read", "favorite", "learning"];
  if (/\/(app|question-map)\//.test(path)) return ["learning", "days", "saved", "choices"];
  if (path.includes("/mock-exams/")) return ["exams", "pauses", "quicktry"];
  if (path.includes("/program-trace/studio/")) return ["programs"];
  for (const [slug, group] of [
    ["logic-circuit", "circuit"],
    ["flowchart", "flow"],
    ["cpu-memory", "cpu"],
  ])
    if (path.includes("/lab/" + slug + "/")) return [group];
  return /^\/(index\.html)?$/.test(path) ? ["learning"] : [];
}
export function history(local, cloud, mode = "merge") {
  if (!cloud || !local) return local || cloud;
  if (same(local, cloud) || mode === "history-cloud") return cloud;
  if (mode === "cloud-first" || mode === "device-first") {
    const [a, b] = mode === "cloud-first" ? [cloud, local] : [local, cloud];
    return [a[0] + b[0], a[1] + b[1], b[2], b[3], a[4] + b[4]];
  }
  if (local[0] !== cloud[0]) return local[0] > cloud[0] ? local : cloud;
  return mode !== "count-cloud" && local[3] > cloud[3] ? local : cloud;
}
export function latestChoice(local, cloud, mode = "merge") {
  if (!cloud || !local) return local || cloud;
  if (same(local, cloud) || mode === "history-cloud" || mode === "device-first")
    return cloud;
  if (mode === "cloud-first") return local;
  return local[1] > cloud[1] ? local : cloud;
}
export function gradedAfter(grade, pause) {
  return (
    grade?.id === pause.id &&
    (grade.revision > pause.revision ||
      (grade.revision === pause.revision && grade.updatedAt >= pause.updatedAt))
  );
}
const version = (item) => item?.updated ?? item?.updatedAt ?? null;
export async function mergeGroup(
  g,
  local,
  cloud,
  { mode = "merge", initial = false, changes = {}, remoteChanged = true } = {},
) {
  if (mode === "cloud") return cloud;
  if (mode === "local") return local;
  const out = Object.assign(dict(), cloud);
  const whole = Object.hasOwn(changes, "*");
  for (const k of new Set([
    ...Object.keys(local),
    ...Object.keys(cloud),
    ...Object.keys(changes),
  ])) {
    if (k === "*") continue;
    const op = changes[k],
      a = local[k],
      b = cloud[k];
    if (!initial && !op && !whole) continue;
    if (op?.action === "delete" || (!initial && whole && !a)) {
      if (g !== "pauses" || !b || !op?.attempt || b.id === op.attempt)
        delete out[k];
      continue;
    }
    if (!a) continue;
    if (!b || same(a, b)) {
      out[k] = a;
      continue;
    }
    if (g === "learning" || g === "quicktry") out[k] = history(a, b, mode);
    else if (g === "choices") out[k] = latestChoice(a, b, mode);
    else if (g === "exams" || g === "pauses") {
      if (g === "exams" && a.revision !== b.revision)
        out[k] = a.revision > b.revision ? a : b;
      else out[k] = a.updatedAt > b.updatedAt ? a : b;
    } else if (FILES.includes(g)) {
      const body = a.document ?? a.draft;
      if (same(body, b.document ?? b.draft)) continue;
      if (
        !initial &&
        (!remoteChanged ||
          (op && op.base !== undefined && version(b) === op.base))
      )
        out[k] = a;
      else {
        const id = "copy-" + (await digest(canonical([k, body])));
        if (!Object.hasOwn(out, id)) out[id] = { ...a, id };
      }
    } else out[k] = a;
  }
  return out;
}
export function logical(g, entries) {
  if (!FILES.includes(g)) return entries;
  return Object.fromEntries(
    Object.entries(entries).map(([k, v]) => [k, v.draft ?? v.document]),
  );
}
export const count = (g, entries) =>
  g === "learning" || g === "quicktry"
    ? Object.values(entries).reduce((sum, v) => sum + v[0], 0)
    : Object.keys(entries).length;
