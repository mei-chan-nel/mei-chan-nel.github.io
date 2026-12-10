export const MIN_INTERVAL_MS = 1;
export const INTERVAL_STEP_MS = 100;
export const DEFAULT_INTERVAL_MS = 500;
// setTimeout が扱える範囲内で整数のミリ秒として保持する。
export const MAX_INTERVAL_MS = 2147483600;

export const AUTOPLAY_PRESETS = [
  { id: "normal", label: "普通", shortIcon: "▶", ms: 500 },
  { id: "fast", label: "速く", shortIcon: "▶▶", ms: 100 },
  { id: "fastest", label: "超速", shortIcon: "▶▶▶", ms: 10 },
];

export function intervalSeconds(milliseconds) {
  return (milliseconds / 1000).toFixed(milliseconds >= 100 ? 1 : milliseconds >= 10 && milliseconds % 10 === 0 ? 2 : 3);
}

/** 0.1秒未満では桁を変え、0.1秒以上では0.1秒ずつ調整する。 */
export function adjustInterval(milliseconds, direction) {
  if (direction < 0) return Math.max(MIN_INTERVAL_MS, milliseconds <= 100 ? Math.round(milliseconds / 10) : milliseconds - INTERVAL_STEP_MS);
  return Math.min(MAX_INTERVAL_MS, milliseconds < 100 ? Math.min(100, milliseconds * 10) : milliseconds + INTERVAL_STEP_MS);
}

export function autoplaySpeedPreset(milliseconds) {
  return AUTOPLAY_PRESETS.find((preset) => preset.ms === milliseconds) ?? null;
}

/** 停止中なら開始し、実行中なら 普通(0.5s) -> 速く(0.1s) -> 超速(0.01s) -> 停止(0.5sに戻す) へ進む。 */
export function nextAutoplayCycle(running, intervalMs) {
  if (!running) return { action: "start", interval: intervalMs };
  if (intervalMs > 100) return { action: "speed", interval: 100 };
  if (intervalMs > 10) return { action: "speed", interval: 10 };
  return { action: "stop", nextInterval: DEFAULT_INTERVAL_MS };
}

export function autoplayButtonState(running, intervalMs, { compact = false, completed = false } = {}) {
  const seconds = intervalSeconds(intervalMs);
  if (!running) {
    return {
      icon: "▶",
      label: compact ? "自動" : "自動実行",
      tier: 0,
      title: `${seconds}秒ごとに1ステップ実行します。${completed ? "最初から再実行します。" : ""}`,
      ariaLabel: `自動実行（${seconds}秒ごとに実行）`,
    };
  }
  const presetIndex = AUTOPLAY_PRESETS.findIndex((preset) => preset.ms === intervalMs);
  const preset = presetIndex >= 0 ? AUTOPLAY_PRESETS[presetIndex] : null;
  const tier = preset ? presetIndex + 1 : intervalMs > 100 ? 1 : intervalMs > 10 ? 2 : 3;
  const icon = preset ? preset.shortIcon : tier === 1 ? "▶" : tier === 2 ? "▶▶" : "▶▶▶";
  const label = preset ? preset.label : `${seconds}秒`;
  const nextText = intervalMs > 100 ? "速く（0.1秒）に切り替えます。" : intervalMs > 10 ? "すごく速く（0.01秒）に切り替えます。" : "停止します。";
  return {
    icon,
    label,
    tier,
    title: `${seconds}秒ごとに自動実行中。クリックで${nextText}`,
    ariaLabel: `自動実行中（${seconds}秒）。クリックで${nextText}`,
  };
}

/** advance が false を返すと終了する。停止後も選択中の速度を保持する。 */
export function createAutoplay({
  advance,
  setTimer = (callback, delay) => globalThis.setTimeout(callback, delay),
  clearTimer = (timer) => globalThis.clearTimeout(timer),
}) {
  let interval = DEFAULT_INTERVAL_MS;
  let running = false;
  let timer = null;

  function cancelTimer() {
    if (timer !== null) clearTimer(timer);
    timer = null;
  }

  function stop() {
    running = false;
    cancelTimer();
  }

  function schedule() {
    if (!running) return;
    timer = setTimer(() => {
      timer = null;
      if (!running) return;
      if (!advance()) { stop(); return; }
      schedule();
    }, interval);
  }

  return {
    get running() { return running; },
    get interval() { return interval; },
    start({ immediate = true } = {}) {
      if (running) return;
      running = true;
      if (immediate && !advance()) { stop(); return; }
      schedule();
    },
    setInterval(milliseconds) {
      if (!Number.isSafeInteger(milliseconds) || milliseconds < MIN_INTERVAL_MS || milliseconds > MAX_INTERVAL_MS || (milliseconds >= 100 && milliseconds % INTERVAL_STEP_MS !== 0)) return false;
      if (interval !== milliseconds) {
        interval = milliseconds;
        if (running) { cancelTimer(); schedule(); }
      }
      return true;
    },
    stop,
  };
}
