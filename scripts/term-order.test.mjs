import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { availableTerms, chooseTerm, rankGlobal, rankPersonal } from "../assets/term-order.js";

const window = {};
runInNewContext(readFileSync(new URL("../assets/term-state.js", import.meta.url), "utf8"), { window });
const model = window.StudyAtlasTerms;

test("personal ranking counts distinct wrong questions and uses the published score for ties", () => {
  const related = new Map([
    ["1", ["A", "B"]],
    ["2", ["A"]],
    ["3", ["C"]],
    ["4", ["D"]],
    ["5", ["E"]],
  ]);
  const history = {
    v: 1,
    q: {
      1: [10, 0, 0],
      2: [1, 0, 0],
      3: [5, 1, 1],
      4: [5, 0, -1],
      5: ["invalid", 0, 0],
    },
  };
  const ranked = rankPersonal(related, history.q, model);
  assert.equal(ranked[0], "A");
  assert.deepEqual(ranked.slice(1, 3).sort(), ["B", "D"]);
  assert.equal(ranked[3], "C");
});

test("aggregate ranking favors corroborated low accuracy over single small samples", () => {
  const related = new Map([
    ["1", ["two-low"]],
    ["2", ["two-low"]],
    ["3", ["one-low"]],
    ["4", ["one-tiny"]],
    ["5", ["correct"]],
    ["6", ["unavailable"]],
    ["7", ["invalid"]],
  ]);
  const stats = new Map([
    ["1", { attempts: 100, correct: 20 }],
    ["2", { attempts: 100, correct: 20 }],
    ["3", { attempts: 100, correct: 20 }],
    ["4", { attempts: 1, correct: 0 }],
    ["5", { attempts: 100, correct: 100 }],
    ["7", { attempts: 100, correct: 200 }],
  ]);
  assert.deepEqual(rankGlobal(related, stats), ["two-low", "one-low", "one-tiny", "correct"]);
});

test("unread terms take personal, aggregate and fallback priority in order", () => {
  const read = new Set(["already-read"]);
  const personal = ["already-read", "personal"];
  const global = ["aggregate"];
  const candidates = ["already-read", "unranked", "personal", "aggregate"];
  assert.equal(chooseTerm(candidates, read, personal, global, () => 0), "personal");
  assert.equal(chooseTerm(candidates, read, [], global, () => 0), "aggregate");
  assert.equal(chooseTerm(candidates, read, [], [], () => 0), "unranked");
  assert.equal(chooseTerm(["already-read"], read, personal, global, () => 0), "already-read");
});

test("a viewing round avoids repeats and never chooses the current or last article", () => {
  const terms = ["A", "B", "C", "D"];
  assert.deepEqual(availableTerms(terms, new Set(["A", "B"]), "A", "B"), ["C", "D"]);
  assert.deepEqual(availableTerms(terms, new Set(terms), "A", "D"), ["B", "C"]);
  assert.deepEqual(availableTerms(["A"], new Set(["A"]), "A", "A"), []);
});
