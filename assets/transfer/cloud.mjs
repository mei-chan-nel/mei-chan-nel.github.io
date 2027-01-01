import { FILES, FLAGS, dict, digest, canonical, same } from "./model.mjs";
export class Conflict extends Error {}
export const emptyManifest = () => ({ v: 1, generation: "", heads: {} });
export const groupHeads = (heads, g) =>
  Object.fromEntries(
    Object.entries(heads).filter(([id]) => id.startsWith(g + "-")),
  );
const direct = (g) => FILES.includes(g) || g === "exams" || g === "pauses";
const encoder = new TextEncoder(),
  decoder = new TextDecoder("utf-8", { fatal: true });
function bucket(g, k) {
  if (FLAGS.includes(g)) return 0;
  let h = 0;
  for (const c of k) h = (Math.imul(h, 31) + c.codePointAt(0)) >>> 0;
  return h % (g === "learning" || g === "choices" ? 16 : 4);
}
function encode(g, rows) {
  if (FLAGS.includes(g)) return JSON.stringify(rows.map(([k]) => k));
  if (direct(g)) return canonical(rows.map(([, v]) => v));
  return canonical(Object.fromEntries(rows));
}
function unpack(g, body) {
  const data = JSON.parse(body);
  if (FLAGS.includes(g)) return Object.fromEntries(data.map((k) => [k, true]));
  if (direct(g))
    return Object.fromEntries(
      data.map((v) => [g === "pauses" ? v.examId : v.id, v]),
    );
  return data;
}
export async function pack(groups) {
  const blocks = {},
    heads = {};
  async function write(g, id, rows) {
    const data = encoder.encode(encode(g, rows));
    if (data.length > 720000) {
      if (rows.length === 1)
        throw Error(
          "1件の保存データが同期できる容量を超えています。端末の記録は保存されています。",
        );
      const mid = Math.ceil(rows.length / 2);
      await write(g, id + "a", rows.slice(0, mid));
      await write(g, id + "b", rows.slice(mid));
      return;
    }
    blocks[id] = data;
    heads[id] = await digest(data);
  }
  for (const [g, items] of Object.entries(groups)) {
    const buckets = {};
    for (const k of Object.keys(items).sort())
      (buckets[bucket(g, k)] ||= []).push([k, items[k]]);
    for (const [b, rows] of Object.entries(buckets))
      await write(g, g + "-" + b, rows);
  }
  return { blocks, heads };
}
export class Cloud {
  constructor(api, db, uid, guard) {
    Object.assign(this, { api, db, guard });
    this.root = api.doc(db, "users", uid);
    this.blocks = api.collection(this.root, "blocks");
  }
  async manifest() {
    this.guard();
    const doc = await this.api.getDoc(this.root);
    this.guard();
    const m = doc.exists() ? doc.data() : emptyManifest();
    if (m.v !== 1 || !m.heads || typeof m.generation !== "string")
      throw Error("クラウドのデータ形式を確認してください。");
    return m;
  }
  async read(g, m, local) {
    const out = dict();
    await Promise.all(
      Object.entries(groupHeads(m.heads, g)).map(async ([id, hash]) => {
        let bytes = local.blocks[id];
        if (hash !== local.heads[id]) {
          this.guard();
          const doc = await this.api.getDoc(this.api.doc(this.blocks, id));
          if (!doc.exists()) throw new Conflict();
          bytes = doc.data().body.toUint8Array();
          if ((await digest(bytes)) !== hash) throw new Conflict();
        }
        Object.assign(out, unpack(g, decoder.decode(bytes)));
      }),
    );
    this.guard();
    return out;
  }
  async commit(expected, groups, packed, generation) {
    this.guard();
    const ids = new Set([
      ...Object.keys(expected.heads),
      ...Object.keys(packed.heads),
    ]);
    const changed = [...ids].filter(
      (id) =>
        groups.includes(id.split("-")[0]) &&
        expected.heads[id] !== packed.heads[id],
    );
    if (!changed.length) return expected;
    if (
      changed.length > 490 ||
      changed.reduce((n, id) => n + (packed.blocks[id]?.length || 0), 0) >
        8_000_000
    )
      throw Error(
        "一度に同期できる容量を超えています。保存作品の件数を確認してください。",
      );
    const { api } = this;
    return api.runTransaction(this.db, async (tx) => {
      const doc = await tx.get(this.root),
        live = doc.exists() ? doc.data() : emptyManifest();
      if (
        live.generation !== expected.generation ||
        groups.some(
          (g) =>
            !same(groupHeads(live.heads, g), groupHeads(expected.heads, g)),
        )
      )
        throw new Conflict();
      const heads = { ...live.heads };
      this.guard();
      for (const id of changed) {
        const ref = api.doc(this.blocks, id);
        if (packed.blocks[id]) {
          tx.set(ref, { body: api.Bytes.fromUint8Array(packed.blocks[id]) });
          heads[id] = packed.heads[id];
        } else {
          tx.delete(ref);
          delete heads[id];
        }
      }
      const next = { v: 1, generation, heads };
      tx.set(this.root, next);
      return next;
    });
  }
  async erase(account) {
    this.guard();
    return this.api.runTransaction(this.db, async (tx) => {
      const doc = await tx.get(this.root),
        generation = crypto.randomUUID();
      this.guard();
      for (const id of Object.keys(doc.data()?.heads || {}))
        tx.delete(this.api.doc(this.blocks, id));
      if (account) tx.delete(this.root);
      else tx.set(this.root, { v: 1, generation, heads: {} });
      return generation;
    });
  }
}
