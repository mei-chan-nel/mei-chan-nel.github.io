import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
const firestore = process.env.FIRESTORE_EMULATOR_HOST,
  auth = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const project = process.env.GCLOUD_PROJECT || "demo-study-atlas";
test(
  "Firestore Rules isolate owners, reject malformed bodies and allow physical deletion",
  {
    skip:
      !firestore || !auth ? "Auth / Firestore Emulator を起動して実行" : false,
  },
  async () => {
    for (const host of [firestore, auth])
      assert.match(host, /^(127\.0\.0\.1|localhost):\d+$/);
    assert.ok(project.startsWith("demo-"));
    const docs = "projects/" + project + "/databases/(default)/documents",
      base = "http://" + firestore + "/v1/" + docs;
    async function user() {
      const r = await fetch(
        "http://" +
          auth +
          "/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ returnSecureToken: true }),
        },
      );
      assert.equal(r.status, 200);
      return r.json();
    }
    const [a, b] = await Promise.all([user(), user()]),
      root = docs + "/users/" + a.localId,
      block = root + "/blocks/read-0";
    const headers = (t) =>
      t
        ? { authorization: "Bearer " + t, "content-type": "application/json" }
        : { "content-type": "application/json" };
    const commit = (writes, t) =>
      fetch(base + ":commit", {
        method: "POST",
        headers: headers(t),
        body: JSON.stringify({ writes }),
      });
    const manifest = {
      update: {
        name: root,
        fields: {
          v: { integerValue: "1" },
          generation: { stringValue: randomUUID() },
          heads: {
            mapValue: { fields: { "read-0": { stringValue: "digest" } } },
          },
        },
      },
    };
    const part = {
      update: {
        name: block,
        fields: {
          body: { bytesValue: Buffer.from('["用語"]').toString("base64") },
        },
      },
    };
    assert.equal((await commit([manifest, part])).status, 403);
    assert.equal((await commit([manifest, part], b.idToken)).status, 403);
    assert.equal((await commit([manifest, part], a.idToken)).status, 200);
    for (const t of [undefined, b.idToken])
      for (const path of [root, block])
        assert.equal(
          (
            await fetch("http://" + firestore + "/v1/" + path, {
              headers: headers(t),
            })
          ).status,
          403,
        );
    assert.equal(
      (
        await fetch("http://" + firestore + "/v1/" + block, {
          headers: headers(a.idToken),
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await commit(
          [
            {
              update: {
                name: block,
                fields: { body: { stringValue: "invalid" } },
              },
            },
          ],
          a.idToken,
        )
      ).status,
      403,
    );
    assert.equal((await commit([{ delete: block }], b.idToken)).status, 403);
    assert.equal(
      (await commit([{ delete: block }, { delete: root }], a.idToken)).status,
      200,
    );
    assert.equal(
      (
        await fetch("http://" + firestore + "/v1/" + block, {
          headers: headers(a.idToken),
        })
      ).status,
      404,
    );
  },
);
