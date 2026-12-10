export interface StepSummary {
  badge: string;
  text: string;
  tone: 'idle' | 'step' | 'true' | 'false' | 'output' | 'complete' | 'error' | 'input';
}

export declare function buildStepSummary(options?: {
  lineLabel?: string;
  event?: {
    title?: string;
    explanation?: string;
    condition?: { resolved?: string; result?: boolean };
    returnValue?: string | number | boolean;
  } | null;
  completed?: boolean;
  steps?: number;
  error?: string;
  pendingInput?: { name: string; line: number } | null;
  latestOutput?: string;
}): StepSummary;

export declare function createRunnerUI(options: {
  runner: HTMLElement;
  workspace: HTMLElement;
  controlPanel: HTMLElement | null;
  summaryBar: HTMLElement | null;
  switcher: HTMLElement | null;
  moreButton: HTMLButtonElement | null;
  moreDialog: HTMLDialogElement | null;
  moreBody: HTMLElement | null;
  moreItems?: Array<HTMLElement | null | undefined>;
  onLayout?: () => void;
}): {
  readonly isCompact: boolean;
  enterRunner(): void;
  leaveRunner(): void;
  resetMobilePanel(): void;
  closeMore(): void;
  revealLine(): void;
  sync(options?: {
    summary?: StepSummary;
    outputCount?: number;
    hasNewOutput?: boolean;
    steps?: number;
    currentLine?: number | null;
  }): void;
};
