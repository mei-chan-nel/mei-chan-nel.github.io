import test from "node:test";
import assert from "node:assert/strict";
import { bindStepKeys } from "../program-trace/step-keys.js";
import { resizedPanelHeight, MIN_PANEL_HEIGHT, MAX_PANEL_HEIGHT } from "../program-trace/result-panels.js";
import { nextAutoplayCycle, autoplayButtonState, DEFAULT_INTERVAL_MS } from "../program-trace/autoplay.js";
import {
  buildStepSummary,
  resizedSplitHeight,
  MIN_MOBILE_PROGRAM_HEIGHT,
  MIN_MOBILE_RESULT_HEIGHT,
  MOBILE_SPLITTER_HEIGHT,
} from "../program-trace/runner-ui.js";

function keyboardHarness() {
  const status = { active: true, ready: true, modal: false, steps: 0 };
  const listeners = new Map(), next = { dataset: {} };
  const root = {
    querySelector: () => status.modal ? {} : null,
    addEventListener: (type, handler) => listeners.set(type, handler),
    removeEventListener: (type) => listeners.delete(type),
  };
  const remove = bindStepKeys({ root, isActive: () => status.active, canAdvance: () => status.ready,
    advance: () => status.steps++, nextButton: () => next });
  function key(key, options = {}) {
    const { control = null, ...fields } = options;
    const event = { key, code: key === " " ? "Space" : key, target: { closest: () => control },
      repeat: false, defaultPrevented: false, ...fields, preventDefault() { this.defaultPrevented = true; } };
    listeners.get("keydown")?.(event);
    return event;
  }
  return { status, key, next, remove };
}

test("SpaceとEnterは単押し・長押しの各キーイベントで1ステップだけ進む", () => {
  for (const key of [" ", "Enter"]) {
    const h = keyboardHarness();
    assert.equal(h.key(key).defaultPrevented, true);
    for (let count = 0; count < 20; count++) assert.equal(h.key(key, { repeat: true }).defaultPrevented, true);
    assert.equal(h.status.steps, 21);
    h.remove(); h.key(key); assert.equal(h.status.steps, 21);
  }
});

test("次へボタン上でもキーで進み、ネイティブのクリックによる二重実行を防ぐ", () => {
  const h = keyboardHarness();
  for (const control of [h.next, { dataset: { control: "next" } }]) {
    for (const key of [" ", "Enter"]) assert.equal(h.key(key, { control, repeat: true }).defaultPrevented, true);
  }
  assert.equal(h.status.steps, 4);
});

test("入力・他のボタン・パネルの高さ調整・IMEや修飾キーの操作は実行に変えない", () => {
  const h = keyboardHarness();
  for (const key of [" ", "Enter"]) {
    for (const control of [{ tagName: "INPUT" }, { tagName: "BUTTON" }, { role: "separator" }, { editable: true }]) {
      assert.equal(h.key(key, { control }).defaultPrevented, false);
    }
    for (const option of ["isComposing", "altKey", "ctrlKey", "metaKey", "shiftKey"]) {
      assert.equal(h.key(key, { [option]: true }).defaultPrevented, false);
    }
    h.key(key, { defaultPrevented: true });
  }
  assert.equal(h.status.steps, 0);
});

test("入力待ちのダイアログ・編集画面ではキー実行を止め、Worker待機中のイベントをためない", () => {
  const h = keyboardHarness();
  h.status.modal = true; assert.equal(h.key("Enter", { repeat: true }).defaultPrevented, false);
  h.status.modal = false; h.status.active = false; assert.equal(h.key(" ").defaultPrevented, false);
  h.status.active = true; h.status.ready = false;
  for (let count = 0; count < 10; count++) assert.equal(h.key("Enter", { repeat: true }).defaultPrevented, true);
  assert.equal(h.status.steps, 0);
  h.status.ready = true; assert.equal(h.status.steps, 0);
  h.key("Enter", { repeat: true }); assert.equal(h.status.steps, 1);
  h.status.ready = false; h.key("Enter", { repeat: true }); assert.equal(h.status.steps, 1);
});

test("ドラッグとキーによる高さ変更は同じ上下限で止まり、小数座標も整数の高さに収める", () => {
  assert.equal(resizedPanelHeight(230, 120), 350);
  assert.equal(resizedPanelHeight(230, -80), 150);
  assert.equal(resizedPanelHeight(230, -1000), MIN_PANEL_HEIGHT);
  assert.equal(resizedPanelHeight(230, 3000), MAX_PANEL_HEIGHT);
  assert.equal(resizedPanelHeight(230, 20.3), 250);
  for (const start of [MIN_PANEL_HEIGHT, 230, MAX_PANEL_HEIGHT]) for (const delta of [-5000, -20, 0, 20, 5000]) {
    const height = resizedPanelHeight(start, delta);
    assert.ok(height >= MIN_PANEL_HEIGHT && height <= MAX_PANEL_HEIGHT);
  }
});

test("自動実行のワンタップ循環は 500ms→100ms→10ms→停止＆500ms復元 で動作し、PC任意速度からも段階切替できる", () => {
  assert.deepEqual(nextAutoplayCycle(false, 500), { action: "start", interval: 500 });
  assert.deepEqual(nextAutoplayCycle(false, 300), { action: "start", interval: 300 });
  assert.deepEqual(nextAutoplayCycle(true, 500), { action: "speed", interval: 100 });
  assert.deepEqual(nextAutoplayCycle(true, 100), { action: "speed", interval: 10 });
  assert.deepEqual(nextAutoplayCycle(true, 10), { action: "stop", nextInterval: DEFAULT_INTERVAL_MS });
  assert.deepEqual(nextAutoplayCycle(true, 300), { action: "speed", interval: 100 });
  assert.deepEqual(nextAutoplayCycle(true, 50), { action: "speed", interval: 10 });
  assert.deepEqual(nextAutoplayCycle(true, 1), { action: "stop", nextInterval: DEFAULT_INTERVAL_MS });
});

test("autoplayButtonState はスマホとPCの表示と段階アイコンを正しく返す", () => {
  const idleCompact = autoplayButtonState(false, 500, { compact: true });
  assert.equal(idleCompact.icon, "▶");
  assert.equal(idleCompact.label, "自動");
  assert.equal(idleCompact.tier, 0);

  const idlePcCompleted = autoplayButtonState(false, 300, { compact: false, completed: true });
  assert.equal(idlePcCompleted.label, "自動実行");
  assert.match(idlePcCompleted.title, /最初から再実行します/);

  assert.deepEqual(
    [500, 100, 10].map((ms) => {
      const s = autoplayButtonState(true, ms, { compact: true });
      return [s.icon, s.label, s.tier];
    }),
    [["▶", "普通", 1], ["▶▶", "速く", 2], ["▶▶▶", "超速", 3]],
  );

  const customPc = autoplayButtonState(true, 300, { compact: false });
  assert.equal(customPc.icon, "▶");
  assert.equal(customPc.label, "0.3秒");
  assert.equal(customPc.tier, 1);

  const ultraFastCustom = autoplayButtonState(true, 1, { compact: false });
  assert.equal(ultraFastCustom.icon, "▶▶▶");
  assert.equal(ultraFastCustom.label, "0.001秒");
  assert.equal(ultraFastCustom.tier, 3);
});

test("buildStepSummary はエラー・入力・完了・条件真偽・出力・戻り値・通常ステップの優先順位で1行要約を返す", () => {
  assert.deepEqual(buildStepSummary(), { badge: "準備完了", text: "「次へ」で1行目を実行", tone: "idle" });
  assert.deepEqual(
    buildStepSummary({ error: "停止しました", pendingInput: { name: "x" }, completed: true }),
    { badge: "エラー", text: "停止しました", tone: "error" },
  );
  assert.deepEqual(
    buildStepSummary({ pendingInput: { name: "Array" }, completed: true }),
    { badge: "入力待ち", text: "Array の値を入力してください", tone: "input" },
  );
  assert.deepEqual(
    buildStepSummary({ completed: true, steps: 12 }),
    { badge: "完了", text: "実行が終わりました（12ステップ）", tone: "complete" },
  );
  assert.deepEqual(
    buildStepSummary({
      lineLabel: "（05）",
      event: { title: "比較", condition: { resolved: "low <= high", result: true } },
      latestOutput: "ignored",
    }),
    { badge: "真", text: "low ≤ high → 成り立つ", tone: "true" },
  );
  assert.deepEqual(
    buildStepSummary({
      lineLabel: "（05）",
      event: { title: "比較", condition: { resolved: "i > 5", result: false } },
    }),
    { badge: "偽", text: "i > 5 → 成り立たない", tone: "false" },
  );
  assert.deepEqual(
    buildStepSummary({ lineLabel: "（08）", event: { title: "表示する" }, latestOutput: "結果:\n42" }),
    { badge: "出力", text: "結果: 42", tone: "output" },
  );
  assert.deepEqual(
    buildStepSummary({ lineLabel: "（03）", event: { title: "返す", returnValue: 120 } }),
    { badge: "返す", text: "返す値：120", tone: "step" },
  );
  assert.deepEqual(
    buildStepSummary({ lineLabel: "（02）", event: { title: "sum に加算する", explanation: "詳しい説明" } }),
    { badge: "（02）行", text: "sum に加算する", tone: "step" },
  );
});

test("resizedSplitHeight は境界の上下移動方向と最小高さを守り、整数に丸める", () => {
  const maxFor600 = 600 - MIN_MOBILE_PROGRAM_HEIGHT - MOBILE_SPLITTER_HEIGHT;
  assert.equal(resizedSplitHeight(600, 260, -60), 320);
  assert.equal(resizedSplitHeight(600, 260, 60), 200);
  assert.equal(resizedSplitHeight(600, 260, -1000), maxFor600);
  assert.equal(resizedSplitHeight(600, 260, 1000), MIN_MOBILE_RESULT_HEIGHT);
  assert.equal(resizedSplitHeight(600, 260, -19.6), 280);
  assert.equal(resizedSplitHeight(150, 120, -20), MIN_MOBILE_RESULT_HEIGHT);
});
