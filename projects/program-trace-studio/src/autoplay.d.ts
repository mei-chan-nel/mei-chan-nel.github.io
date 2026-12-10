export interface AutoplayPreset {
  id: 'normal' | 'fast' | 'fastest';
  label: string;
  shortIcon: string;
  ms: number;
}
export declare const DEFAULT_INTERVAL_MS: number;
export declare const AUTOPLAY_PRESETS: AutoplayPreset[];
export declare function intervalSeconds(milliseconds: number): string;
export declare function autoplaySpeedPreset(milliseconds: number): AutoplayPreset | null;
export declare function nextAutoplayCycle(
  running: boolean,
  intervalMs: number,
):
  | { action: 'start'; interval: number }
  | { action: 'speed'; interval: number }
  | { action: 'stop'; nextInterval: number };
export declare function autoplayButtonState(
  running: boolean,
  intervalMs: number,
  options?: { compact?: boolean; completed?: boolean },
): {
  icon: string;
  label: string;
  tier: number;
  title: string;
  ariaLabel: string;
};
