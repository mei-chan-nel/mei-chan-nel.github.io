import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { modelFromSource } from "../program-trace/studio/builder-model.js";
import { validateDraft } from "../program-trace/studio/documents.js";
import { parseProgram } from "../program-trace/studio/parser.js";
import { compile, initialState, step, finish } from "../program-trace/studio/runtime.js";
import { decodeShare, encodeShare } from "../program-trace/studio/sharing.js";
import { LECTURE_PROGRAMS, LECTURE_PROGRAMS_BY_ID } from "./lecture_programs.mjs";
import { runBuild } from "./build_lecture_programs.mjs";

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const LECTURE_DIR = path.join(REPO_ROOT, "LectureNote");

function executeProgram(entry, inputs = []) {
  const draft = validateDraft({
    version: 1,
    title: entry.title,
    source: entry.source,
    settings: entry.settings,
  });
  const compiled = compile(draft.source);
  let state = initialState(compiled, 0x20261210);
  const inputQueue = [...inputs];
  let guard = 0;

  while (!state.completed) {
    assert.ok(++guard < 20000, `${entry.id}: execution guard exceeded`);
    const instruction = state.pc === null ? undefined : compiled.instructions[state.pc];
    const nextInput = instruction?.kind === "input" ? inputQueue.shift() : undefined;
    if (instruction?.kind === "input") {
      assert.notEqual(nextInput, undefined, `${entry.id}: missing test input for ${instruction.name}`);
    }
    state = step(compiled, state, draft.settings, nextInput);
  }
  assert.equal(inputQueue.length, 0, `${entry.id}: unconsumed test inputs`);
  const finalized = finish(state);
  return { state, finalized };
}

test("all 19 lecture programs parse, convert to Studio builder model, and round-trip share URLs", async () => {
  assert.equal(LECTURE_PROGRAMS.length, 19);

  for (const entry of LECTURE_PROGRAMS) {
    const draft = validateDraft({
      version: 1,
      title: entry.title,
      source: entry.source,
      settings: entry.settings,
    });
    const parsed = parseProgram(draft.source);
    assert.ok(parsed.lines.length > 0, `${entry.id}: parsed lines empty`);

    const builder = modelFromSource(draft.source);
    assert.ok(builder.nodes.length > 0, `${entry.id}: builder model empty`);

    const encoded = await encodeShare(draft, "https://mei-chan-nel.com/program-trace/studio/");
    const decoded = await decodeShare(new URL(encoded).hash);
    assert.equal(decoded.title, draft.title, `${entry.id}: decoded title mismatch`);
    assert.equal(decoded.source, draft.source, `${entry.id}: decoded source mismatch`);
    assert.deepEqual(decoded.settings, draft.settings, `${entry.id}: decoded settings mismatch`);
  }
});

test("all 19 lecture programs execute cleanly to expected outputs and variable states", () => {
  for (const entry of LECTURE_PROGRAMS) {
    for (const testCase of entry.cases) {
      const { state, finalized } = executeProgram(entry, testCase.inputs);
      assert.equal(finalized.error, undefined, `${entry.id}: unexpected runtime error`);
      assert.equal(finalized.currentLine, null);

      if (testCase.verify === "dice") {
        assert.equal(state.output.length, 1, `${entry.id}: expected 1 output line`);
        const counts = state.variables.Counts;
        assert.equal(Array.isArray(counts), true);
        assert.equal(counts.length, 6);
        assert.equal(counts.reduce((sum, n) => sum + n, 0), 20);
        assert.ok(counts.every((n) => Number.isInteger(n) && n >= 0));
        assert.equal(state.output[0], `[${counts.join(", ")}]`);
        continue;
      }

      if (testCase.outputs !== undefined) {
        assert.deepEqual(
          state.output,
          testCase.outputs,
          `${entry.id}(${testCase.inputs.join(",")}): outputs mismatch`,
        );
      }
      if (testCase.variables) {
        for (const [name, expected] of Object.entries(testCase.variables)) {
          assert.deepEqual(
            state.variables[name],
            expected,
            `${entry.id}(${testCase.inputs.join(",")}): variable ${name} mismatch`,
          );
        }
      }
    }
  }
});

test("branch-logic covers both-positive, either-negative, and zero-with-nonnegative branches", () => {
  const base = LECTURE_PROGRAMS_BY_ID.get("branch-logic");
  assert.ok(base);
  const cases = [
    [8, 3, "xもyも正"],
    [-2, 3, "xまたはyが負"],
    [0, -3, "xまたはyが負"],
    [-1, -5, "xまたはyが負"],
    [0, 3, "どちらも0以上で、xまたはyが0"],
    [5, 0, "どちらも0以上で、xまたはyが0"],
    [0, 0, "どちらも0以上で、xまたはyが0"],
  ];
  for (const [x, y, expectedOutput] of cases) {
    const variant = {
      ...base,
      source: base.source.replace("x = 8", `x = ${x}`).replace("y = 3", `y = ${y}`),
    };
    const { state, finalized } = executeProgram(variant);
    assert.equal(finalized.error, undefined);
    assert.deepEqual(state.output, [expectedOutput], `x=${x}, y=${y}`);
  }
});

test("LectureNote/programming-*.html cards stay synchronized with build_lecture_programs.mjs and audit fixes", async () => {
  const result = await runBuild({ checkOnly: true });
  assert.equal(result.checkedCount, 19);
  assert.deepEqual(result.changedFiles, []);

  const files = fs
    .readdirSync(LECTURE_DIR)
    .filter((name) => /^programming-[a-z0-9-]+\.html$/u.test(name))
    .sort();

  for (const name of files) {
    const html = fs.readFileSync(path.join(LECTURE_DIR, name), "utf8");
    assert.ok(!html.includes("trace-grid"), `${name}: legacy misaligned .trace-grid remains`);
    assert.ok(!/QUESTION\s+\d+/u.test(html), `${name}: external QUESTION reference remains`);
    assert.ok(!html.includes('class="code-block common-test-code"'), `${name}: unmigrated code block remains`);

    for (const [, id, href] of html.matchAll(
      /<figure class="lecture-program" data-lecture-program="([^"]+)">[\s\S]*?<a class="lecture-program__run" href="([^"]+)"/gu,
    )) {
      const entry = LECTURE_PROGRAMS_BY_ID.get(id);
      assert.ok(entry, `${name}: missing catalog entry for ${id}`);
      const hashIndex = href.indexOf("#");
      assert.ok(hashIndex >= 0, `${name}/${id}: missing share hash`);
      const decoded = await decodeShare(href.slice(hashIndex));
      assert.equal(decoded.title, entry.title);
      assert.equal(decoded.source, entry.source);
    }
  }
});
