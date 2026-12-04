import {
  GROUPS,
  FLAGS,
  RECHECK,
  mergeGroup,
  logical,
  count,
  same,
  gradedAfter,
} from "./model.mjs";
import { capture, prepare, applyLocal } from "./local.mjs";
import { stateKey, pending } from "./changes.mjs";
import { groupHeads, pack, Conflict } from "./cloud.mjs";

export function state(s, uid) {
  return (
    JSON.parse(s.getItem(stateKey(uid)) || "null") || {
      ready: false,
      generation: "",
      heads: {},
      checked: {},
      last: 0,
    }
  );
}
const subset = (heads, groups) =>
  Object.fromEntries(
    Object.entries(heads).filter(([k]) => groups.includes(k.split("-")[0])),
  );
const hasData = (data) =>
  Object.values(data).some((rows) => Object.keys(rows).length);
function markers(ops, g) {
  return Object.fromEntries(
    ops.filter((o) => o.group === g).map((o) => [o.key, o]),
  );
}
function includeChanges(data, ops) {
  for (const op of ops)
    if (FLAGS.includes(op.group) && data[op.group] && op.key !== "*") {
      if (op.action === "delete") delete data[op.group][op.key];
      else data[op.group][op.key] = true;
    }
}
export async function synchronize(
  { uid, storage: s, cloud, guard },
  wanted,
  options = {},
) {
  guard();
  const p = state(s, uid),
    save = () => {
      guard();
      s.setItem(stateKey(uid), JSON.stringify(p));
    };
  if (!p.ready && !options.manager) return { status: "initial", last: p.last };
  const ops = pending(s, uid);
  const groups = [
    ...new Set([
      ...(p.ready && !options.reset ? wanted : GROUPS),
      ...ops.map((o) => o.group),
      ...(p.receipt?.groups || []),
    ]),
  ];
  if (groups.includes("pauses") || groups.includes("exams"))
    for (const g of ["exams", "pauses"])
      if (!groups.includes(g)) groups.push(g);
  const raw = capture(s, groups, ops),
    local = structuredClone(raw);
  includeChanges(local, ops);
  const lp = await pack(local);
  if (
    !options.force &&
    p.ready &&
    !p.receipt &&
    !ops.length &&
    groups.every((g) => Date.now() - (p.checked[g] || 0) < RECHECK) &&
    same(lp.heads, subset(p.heads, groups))
  )
    return { status: "synced", last: p.last };
  const m = await cloud.manifest();
  if (
    (p.blocked || (p.generation && p.generation !== m.generation)) &&
    !options.reset
  )
    return { status: "reset", last: p.last };
  // Only digests survive a closed tab. If the transaction succeeded but local
  // application was interrupted, consume the committed version exactly once.
  const receipt = p.receipt;
  const recovering =
    receipt &&
    m.generation === receipt.generation &&
    same(subset(m.heads, receipt.groups), receipt.target);
  const first = (!p.ready && !recovering) || options.reset;
  const remote = {},
    next = {};
  for (const g of groups) {
    const theirs = groupHeads(m.heads, g),
      base = groupHeads(p.heads, g),
      mine = groupHeads(lp.heads, g);
    const changes = markers(ops, g),
      changed = Object.keys(changes).length > 0;
    const recovered =
      recovering &&
      receipt.groups.includes(g) &&
      same(mine, groupHeads(receipt.from, g));
    const exam = g === "exams" || g === "pauses";
    if (same(theirs, mine)) remote[g] = local[g];
    else if (
      !first &&
      !recovered &&
      !exam &&
      same(theirs, base) &&
      !options.choice
    ) {
      // The server still has the acknowledged version. No read is needed to send a local-only change.
      next[g] = local[g];
      continue;
    } else remote[g] = await cloud.read(g, m, lp);
    if (first) continue;
    if (recovered || (!changed && (exam || same(mine, base))))
      next[g] = remote[g];
    else
      next[g] = await mergeGroup(g, local[g], remote[g], {
        changes,
        initial: !changed && !exam,
        remoteChanged: !same(base, theirs),
      });
  }
  if (first) {
    const differences = groups.filter(
      (g) => !same(logical(g, local[g]), logical(g, remote[g])),
    );
    if (
      !options.choice &&
      hasData(local) &&
      hasData(remote) &&
      differences.length
    ) {
      return {
        status: "choice",
        last: p.last,
        differences,
        view: { generation: m.generation, heads: m.heads, local: lp.heads },
        counts: Object.fromEntries(
          groups.map((g) => [g, [count(g, local[g]), count(g, remote[g])]]),
        ),
      };
    }
    const view = options.view;
    if (
      view &&
      (m.generation !== view.generation ||
        !same(m.heads, view.heads) ||
        !same(lp.heads, view.local))
    )
      throw new Conflict();
    for (const g of groups)
      next[g] = await mergeGroup(g, local[g], remote[g], {
        initial: true,
        changes: markers(ops, g),
        mode: options.choice?.[g] || "merge",
      });
  }
  if (next.pauses)
    for (const [id, a] of Object.entries(next.pauses))
      if (gradedAfter(next.exams[a.id], a)) delete next.pauses[id];
  const packed = await pack(next),
    target = packed.heads,
    original = subset(m.heads, groups);
  const writes = !same(target, original),
    generation = m.generation || (writes ? crypto.randomUUID() : "");
  const uploads = groups.filter(
    (g) => !same(groupHeads(original, g), groupHeads(target, g)),
  );
  const prepared = await prepare(raw, next, uploads);
  guard();
  if (writes || groups.some((g) => !same(raw[g], next[g]))) {
    p.receipt = { groups, from: lp.heads, target, generation };
    save();
  }
  const result = writes ? await cloud.commit(m, groups, packed, generation) : m;
  const locks =
    prepared.size && globalThis.navigator?.locks?.query
      ? await navigator.locks.query()
      : null;
  guard();
  const live = capture(s, groups, pending(s, uid)),
    desired = structuredClone(next);
  let more = false;
  for (const g of groups)
    for (const k of new Set([
      ...Object.keys(raw[g]),
      ...Object.keys(live[g]),
    ])) {
      if (same(raw[g][k], live[g][k]) || same(next[g][k], live[g][k])) continue;
      more = true;
      if (live[g][k] === undefined) delete desired[g][k];
      else desired[g][k] = live[g][k];
      if (g === "exams" || g === "pauses")
        prepared.delete((live[g][k] || raw[g][k]).id);
    }
  applyLocal(
    s,
    live,
    desired,
    prepared,
    locks && new Set(locks.held.map((l) => l.name)),
  );
  // Never acknowledge a new edit made while the transaction was in progress.
  for (const op of ops)
    if (
      s.getItem(op.name) === op.raw &&
      (op.key === "*"
        ? same(raw[op.group], live[op.group])
        : same(raw[op.group][op.key], live[op.group][op.key]))
    )
      s.removeItem(op.name);
  const untouched = Object.fromEntries(
    Object.entries(p.heads).filter(
      ([id]) => !groups.includes(id.split("-")[0]),
    ),
  );
  p.heads = { ...untouched, ...subset(result.heads, groups) };
  p.generation = result.generation;
  p.ready = true;
  delete p.blocked;
  delete p.receipt;
  p.last = Date.now();
  for (const g of groups) p.checked[g] = p.last;
  save();
  return {
    status: more || pending(s, uid).length ? "pending" : "synced",
    last: p.last,
  };
}
