import { ProgramEditor } from './editor.js';
import { RunnerView } from './runner-view.js';
import { createRunnerUI, buildStepSummary } from './runner-ui.js';
import { DEFAULT_INTERVAL_MS, intervalSeconds, nextAutoplayCycle, autoplayButtonState } from './autoplay.js';
import { bindFlowchartConversion } from './flowchart-link.js';
import { bindStepKeys } from './step-keys.js';
import { ProgramStorage } from './storage.js';
import { documentJSON, parseDocument, validateInput } from './documents.js';
import { encodeShare, decodeShare } from './sharing.js';
import { replaceInitialValues } from './edit-values.js';
import { valueEditor, inputInitial } from './value-editor.js';
import type { ValueEditor } from './value-editor.js';
import { LIMITS, diagnostic, StudioError } from './errors.js';
import { draftFingerprint, emptyDraft, exportFilename } from './document-actions.js';
import { tapControls } from './tap-controls.js';
import { byId, element, button, showMessage, showFormError, download, setupDialogs, diagnosticText } from './dom.js';
import type { Draft, WorkerRequest, WorkerResponse, ProgramInfo, ViewState, Value } from './types.js';
import type { SavedProgram } from './storage.js';
let worker: Worker | undefined, generation = 0, busy = false, preparing = false, watchdog = 0;
let info: ProgramInfo | undefined, state: ViewState | undefined, activeDraft: Draft = emptyDraft();
let storage: ProgramStorage | undefined, savedId: string | undefined, storageError = '';
let running = false, paused = false, timer = 0, speed = 0.5, autosaveTimer = 0, runnerVisible = false;
let canGoBack = false;
let inputRequest: WorkerResponse['request'], inputField: ValueEditor | undefined, resumeAfterInput = false;
let sharedSource = false, pendingLoad: { draft: Draft; id?: string } | undefined;
let shareGeneration = 0;
let recoveryDraft: Draft | undefined;
let savedFingerprint: string | undefined, saveBeforeNew = false;
let pendingExport: { text: string; fingerprint?: string } | undefined;
function protectSharedPage(): void {
  document.querySelector<HTMLMetaElement>('meta[name="robots"]')?.setAttribute('content', 'noindex, follow');
  const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (canonical) canonical.href = 'https://mei-chan-nel.com/program-trace/studio/share.html';
}
// New shares use a statically noindex entry. Protect old editor#v1 links too.
if (document.body.dataset.studioEntry === 'shared' || /^#v\d/u.test(location.hash)) protectSharedPage();
const isEmbedded = new URLSearchParams(location.search).get('embed') === '1';
if (isEmbedded) document.documentElement.classList.add('is-embedded-runner');
const view = new RunnerView(pause);
const runnerUI = createRunnerUI({
  runner: byId('runner-view'),
  workspace: byId('workspace'),
  controlPanel: byId('runner-view').querySelector('.control-panel'),
  summaryBar: byId('step-summary-bar'),
  switcher: byId('panel-switcher'),
  moreButton: byId<HTMLButtonElement>('more-button'),
  moreDialog: byId<HTMLDialogElement>('more-dialog'),
  moreBody: byId('more-menu-body'),
  moreItems: [byId('edit-values-button'), byId('to-editor'), byId('document-tools'), byId('flowchart-button')],
  onLayout: () => {
    if (runnerVisible) view.layout();
    controls();
  },
});
const editor = new ProgramEditor(edited);
setupDialogs();
for (const id of ['value-fields', 'input-fields']) {
  const container = byId(id); new MutationObserver(() => tapControls(container)).observe(container, { childList: true, subtree: true });
}
const form = (id: string): HTMLFormElement => byId<HTMLFormElement>(id);
const dialog = (id: string): HTMLDialogElement => byId<HTMLDialogElement>(id);
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : '操作できませんでした。'; }
function guarded(action: () => void): void { try { action(); } catch (error) { showMessage(errorMessage(error), true); } }
function clearShareLocation(): void {
  if (document.body.dataset.studioEntry !== 'shared' && !/^#v\d/u.test(location.hash)) return;
  const url = new URL('./', location.href); url.search = location.search; url.searchParams.delete('edit');
  history.replaceState(null, '', url.pathname + url.search); document.body.dataset.studioEntry = 'editor';
}
function edited(): void {
  sharedSource = false; clearShareLocation();
  byId('recover-draft').hidden = true; recoveryDraft = undefined;
  window.clearTimeout(autosaveTimer);
  byId('draft-status').textContent = '編集しています…';
  autosaveTimer = window.setTimeout(autosave, 700);
}
function autosave(): void {
  window.clearTimeout(autosaveTimer);
  if (sharedSource) return;
  try {
    const draft = editor.get();
    if (!storage) { byId('draft-status').textContent = '下書きの自動保存は利用できません'; return; }
    storage.saveDraft(draft); byId('draft-status').textContent = '下書きを自動保存しました';
  } catch (error) { byId('draft-status').textContent = '下書きを保存できません'; byId('draft-status').title = errorMessage(error); }
}
function currentDraft(): Draft { return editor.get(); }
function saveFile(): void {
  const draft = currentDraft();
  openExport(draft);
}
function openExport(draft: Draft, recovering = false): void {
  pause(); pendingExport = { text: documentJSON(draft), ...(recovering ? {} : { fingerprint: draftFingerprint(draft) }) };
  byId<HTMLInputElement>('export-name').value = exportFilename(draft.title);
  showFormError(form('export-form'), ''); dialog('export-dialog').showModal();
}
form('export-form').addEventListener('submit', event => {
  event.preventDefault(); if (!pendingExport) return;
  try {
    const name = exportFilename(byId<HTMLInputElement>('export-name').value); byId<HTMLInputElement>('export-name').value = name;
    // Keep the download link inside the active modal; links in the inert page
    // beneath a modal cannot be activated in some browsers.
    download(pendingExport.text, name, dialog('export-dialog'));
    if (pendingExport.fingerprint === draftFingerprint(currentDraft())) savedFingerprint = pendingExport.fingerprint;
    dialog('export-dialog').close(); showMessage(`「${name}」を書き出しました。`);
  } catch (error) { showFormError(form('export-form'), errorMessage(error)); }
});
dialog('export-dialog').addEventListener('close', () => { pendingExport = undefined; });
function createNew(): void {
  pause(); showEditor(); editor.set(emptyDraft(Number(editor.base.value) as 0 | 1)); savedId = undefined; sharedSource = false;
  clearShareLocation();
  savedFingerprint = draftFingerprint(currentDraft()); recoveryDraft = undefined; byId('recover-draft').hidden = true;
  info = undefined; state = undefined; worker?.terminate(); worker = undefined; busy = preparing = false; window.clearTimeout(watchdog);
  autosave(); controls(); showMessage('新しいプログラムを作成しました。');
}
byId('new-program').addEventListener('click', () => guarded(() => {
  pause();
  if (draftFingerprint(currentDraft()) === savedFingerprint) { createNew(); return; }
  showFormError(dialog('new-dialog'), ''); dialog('new-dialog').showModal();
}));
byId('new-discard').addEventListener('click', () => { dialog('new-dialog').close(); createNew(); });
byId('new-save').addEventListener('click', () => {
  try {
    if (!storage) throw new StudioError(storageError || 'ブラウザ内に保存できません。キャンセルして「ファイルに書出」を使ってください。');
    dialog('new-dialog').close(); openSave(true);
  } catch (error) { showFormError(dialog('new-dialog'), errorMessage(error)); }
});
function controls(): void {
  const ended = !!state?.completed, finalDismissed = ended && state?.currentLine === null;
  const compact = runnerUI.isCompact, compactStop = compact && running;
  byId<HTMLButtonElement>('next-button').disabled = compactStop ? false : (busy || !state || finalDismissed || !!state.error || running || !!inputRequest);
  byId('next-button').classList.toggle('is-stop-mode', compactStop);
  byId('next-icon').textContent = compactStop ? '⏸' : '→';
  byId('next-label').textContent = compactStop ? '停止' : '次へ';
  byId('next-button').title = compactStop ? '自動実行を停止します' : '次の1行を実行します';
  byId<HTMLButtonElement>('previous-button').disabled = busy || !worker || !canGoBack || !!inputRequest;
  byId<HTMLButtonElement>('play-button').disabled = (!state || ended && !state.steps || !!state.error || busy || !!inputRequest) && !running;
  byId<HTMLButtonElement>('stop-button').disabled = !running;
  byId<HTMLButtonElement>('reset-button').disabled = !state || preparing;
  byId<HTMLButtonElement>('edit-values-button').disabled = busy || !info?.editable.length;
  byId<HTMLButtonElement>('prepare-button').disabled = preparing;
  const playUi = autoplayButtonState(running, Math.round(speed * 1000), { compact, completed: ended });
  byId('play-label').textContent = playUi.label;
  byId('play-icon').textContent = playUi.icon;
  byId('play-button').dataset.speedTier = String(playUi.tier);
  byId('play-button').classList.toggle('is-running', running);
  byId('play-button').setAttribute('aria-pressed', String(running));
  byId('play-button').title = playUi.title;
  byId('play-button').setAttribute('aria-label', playUi.ariaLabel);
  byId('speed-button').title = `1ステップ${speed}秒。クリックで実行速度を調整します。`;
  byId<HTMLButtonElement>('speed-decrease').disabled = speed <= 0.001;
  byId<HTMLButtonElement>('speed-increase').disabled = speed >= 10;
  if (isEmbedded) byId('more-button').hidden = !info?.editable.length;
}
function syncRunnerUI(append: string[] = [], reset = false): void {
  if (!state) return;
  const isError = !!state.error;
  const displayedLine = inputRequest?.line ?? state.currentLine;
  const isPrintEvent = !inputRequest && !isError && state.event?.title === '表示する';
  const latestOutput = isPrintEvent ? (view.outputs.at(-1) ?? '') : '';
  runnerUI.sync({
    summary: buildStepSummary({
      lineLabel: displayedLine === null ? '' : `（${displayedLine}）`,
      event: isError ? null : state.event,
      completed: state.completed,
      steps: state.steps,
      error: state.error?.message ?? '',
      pendingInput: inputRequest ? { name: inputRequest.name, line: inputRequest.line } : null,
      latestOutput,
    }),
    outputCount: view.outputs.length,
    hasNewOutput: append.length > 0 && !reset && !inputRequest && !isError,
    currentLine: displayedLine,
  });
}
function renderView(append: string[] = [], reset = false): void {
  if (state && runnerVisible) {
    view.render(state, append, reset, running, speed, { paused, input: inputRequest });
    syncRunnerUI(append, reset);
  }
}
function pause(): void { if (running) paused = true; running = false; window.clearTimeout(timer); controls(); renderView(); }
function schedule(): void { window.clearTimeout(timer); if (running && !busy && !state?.completed && !state?.error) timer = window.setTimeout(next, speed * 1000); }
function createWorker(): Worker {
  if (typeof Worker !== 'function') throw new StudioError('このブラウザでは実行機能を利用できません。新しいブラウザで開いてください。');
  worker?.terminate();
  const nextWorker = new Worker(new URL('./worker.js?v=20261023-range', import.meta.url), { type: 'module' });
  nextWorker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => receive(event.data));
  nextWorker.addEventListener('error', () => failWorker('実行処理を読み込めませんでした。ページを再読み込みしてください。'));
  worker = nextWorker; return nextWorker;
}
function send(action: WorkerRequest['action'], input?: Value): void {
  if (!worker) return;
  busy = true; controls(); window.clearTimeout(watchdog);
  watchdog = window.setTimeout(() => failWorker('実行に時間がかかりすぎたため停止しました。プログラムを編集するか、最初から実行してください。'), 5000);
  worker.postMessage({ generation, action, ...(action === 'prepare' ? { draft: activeDraft } : {}), ...(input !== undefined ? { input } : {}) } satisfies WorkerRequest);
}
function failWorker(message: string): void {
  worker?.terminate(); worker = undefined; busy = preparing = false; window.clearTimeout(watchdog); pause();
  if (state) { state = { ...state, error: { message, line: state.currentLine ?? 1, column: 1 } }; view.render(state); syncRunnerUI(); }
  showMessage(message, true); controls();
}
function prepare(fromShare = false): void {
  pause(); paused = false; closeSpeedPanel(); showMessage(''); byId('editor-error').hidden = true;
  try { editor.ready(); activeDraft = currentDraft(); generation++; preparing = true; state = undefined; createWorker(); send('prepare'); if (fromShare) sharedSource = true; }
  catch (error) {
    preparing = busy = false; const detail = diagnostic(error); byId('editor-error').textContent = diagnosticText(detail); byId('editor-error').hidden = false; editor.focusLine(detail.line); controls();
    if (isEmbedded && window.parent !== window) window.parent.postMessage({ type: 'study-atlas-embed-ready' }, location.origin);
  }
}
function showRunner(): void {
  runnerVisible = true; byId('editor-view').hidden = true; byId('runner-view').hidden = false; byId('to-editor').hidden = false;
  byId('runner-document-tools').append(byId('document-tools'));
  byId('more-button').before(byId('flowchart-button'));
  document.body.classList.add('is-tracing'); byId('studio-title').textContent = activeDraft.title;
  runnerUI.enterRunner();
  runnerUI.resetMobilePanel();
  if (!isEmbedded) byId('studio-title').focus({ preventScroll: true });
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  if (isEmbedded && window.parent !== window) window.parent.postMessage({ type: 'study-atlas-embed-ready' }, location.origin);
}
function showEditor(): void {
  runnerUI.leaveRunner();
  closeSpeedPanel();
  pause(); worker?.terminate(); worker = undefined; generation++; busy = preparing = false; window.clearTimeout(watchdog);
  runnerVisible = false; byId('editor-view').hidden = false; byId('runner-view').hidden = true; byId('to-editor').hidden = true;
  byId('editor-document-tools').append(byId('document-tools'));
  byId('document-tools').append(byId('flowchart-button'));
  document.body.classList.remove('is-tracing'); byId('studio-title').replaceChildren(document.createTextNode('プログラムを、'), element('em', '', '書いて動かす。'));
  controls(); editor.focus();
}
function next(): void { if (busy || !state || state.error || inputRequest || state.completed && state.currentLine === null) return; paused = false; send('step'); }
function receive(message: WorkerResponse): void {
  if (message.generation !== generation) return;
  window.clearTimeout(watchdog); busy = false;
  if (message.kind === 'error') {
    const error = message.error ?? { message: '実行できませんでした。', line: 1, column: 1 };
    pause();
    if (preparing) {
      preparing = false; showEditor(); byId('editor-error').textContent = diagnosticText(error); byId('editor-error').hidden = false; editor.focusLine(error.line);
      if (isEmbedded && window.parent !== window) window.parent.postMessage({ type: 'study-atlas-embed-ready' }, location.origin);
    } else {
      if (message.state) state = { ...message.state, error };
      if (state) { view.render(state); syncRunnerUI(); }
      byId('run-error').textContent = diagnosticText(error); byId('run-error').hidden = false;
    }
    controls(); return;
  }
  if (message.info) info = message.info;
  if (message.state) state = message.state;
  if (preparing) { preparing = false; if (!info || !state) return; view.prepare(info, activeDraft); showRunner(); }
  canGoBack = !!message.canGoBack;
  byId('run-error').hidden = true;
  if (state?.completed) { running = false; paused = false; window.clearTimeout(timer); }
  renderView(message.outputAppend ?? [], message.kind === 'ready' || !!message.outputReset);
  controls();
  if (message.request) { openInput(message.request); return; }
  if (state && !running && !message.request) byId('execution-announcement').textContent = `${state.currentLine === null ? '実行前' : `${state.currentLine}行目を実行`}${state.completed ? '。実行が終わりました。' : ''}`;
  // Restarting autoplay after completion first resets the Worker, then steps.
  if (message.kind === 'ready' && running && !state?.completed) { next(); return; }
  schedule();
}
byId('prepare-button').addEventListener('click', () => prepare());
byId('to-editor').addEventListener('click', () => showEditor());
byId('next-button').addEventListener('click', () => {
  if (running && runnerUI.isCompact) {
    pause();
    setSpeed(DEFAULT_INTERVAL_MS / 1000);
    return;
  }
  next();
});
byId('previous-button').addEventListener('click', () => { if (busy || !worker || !canGoBack || inputRequest) return; pause(); paused = false; send('previous'); });
byId('reset-button').addEventListener('click', () => { pause(); paused = false; closeSpeedPanel(); byId('run-error').hidden = true; if (worker) send('reset'); else prepare(); });
byId('play-button').addEventListener('click', () => {
  if (!state || state.error || inputRequest) return;
  const decision = nextAutoplayCycle(running, Math.round(speed * 1000));
  if (decision.action === 'stop') {
    pause();
    setSpeed(decision.nextInterval / 1000);
    return;
  }
  if (decision.action === 'speed') {
    setSpeed(decision.interval / 1000);
    return;
  }
  if (busy || (state.completed && !state.steps)) return;
  running = true; paused = false; controls(); renderView();
  if (state.completed) send('reset'); else next();
});
byId('stop-button').addEventListener('click', pause);
bindStepKeys({
  isActive: () => runnerVisible,
  canAdvance: () => !running && !busy && !!state && !(state.completed && state.currentLine === null) && !state.error && !inputRequest,
  advance: next,
  nextButton: () => byId<HTMLButtonElement>('next-button'),
});
function closeSpeedPanel(): void {
  byId('speed-panel').hidden = true; byId('speed-button').setAttribute('aria-expanded', 'false');
  byId<HTMLInputElement>('speed-input').value = intervalSeconds(Math.round(speed * 1000)); byId('speed-error').hidden = true; byId('speed-input').removeAttribute('aria-invalid');
}
byId('speed-button').addEventListener('click', () => {
  const panel = byId('speed-panel'); if (!panel.hidden) closeSpeedPanel();
  else { panel.hidden = false; byId('speed-button').setAttribute('aria-expanded', 'true'); }
});
function setSpeed(value: number): void {
  const error = byId('speed-error');
  if (!Number.isFinite(value) || value < 0.001 || value > 10) { error.textContent = '0.001～10秒で指定してください。'; error.hidden = false; byId('speed-input').setAttribute('aria-invalid', 'true'); return; }
  speed = Math.round(value * 1000) / 1000;
  const formatted = intervalSeconds(Math.round(speed * 1000));
  if (document.activeElement !== byId('speed-input')) byId<HTMLInputElement>('speed-input').value = formatted;
  byId('speed-value').textContent = `${formatted}秒`; error.hidden = true; byId('speed-input').removeAttribute('aria-invalid'); controls(); schedule();
  renderView();
}
byId('speed-decrease').addEventListener('click', () => setSpeed(speed > 0.1 ? Math.max(0.1, speed - 0.1) : speed > 0.01 ? 0.01 : 0.001));
byId('speed-increase').addEventListener('click', () => setSpeed(speed < 0.01 ? 0.01 : speed < 0.1 ? 0.1 : Math.min(10, speed + 0.1)));
byId('speed-input').addEventListener('input', () => setSpeed(Number(byId<HTMLInputElement>('speed-input').value)));
byId('speed-input').addEventListener('change', () => setSpeed(Number(byId<HTMLInputElement>('speed-input').value)));
document.addEventListener('click', event => {
  if (!(event.target as Element).closest('.speed-control')) closeSpeedPanel();
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (!byId('speed-panel').hidden) { event.preventDefault(); closeSpeedPanel(); byId('speed-button').focus(); }
  else if (isEmbedded && !document.querySelector('dialog[open]') && window.parent !== window) {
    event.preventDefault();
    window.parent.postMessage({ type: 'study-atlas-close-embed' }, location.origin);
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
window.addEventListener('pagehide', pause);
window.addEventListener('resize', () => { if (runnerVisible) view.layout(); });
byId('variables-full').addEventListener('click', event => { event.stopPropagation(); pause(); view.inspect(); });
byId('output-full').addEventListener('click', event => { event.stopPropagation(); pause(); view.inspect(undefined, 'output'); });
byId('explanation-full').addEventListener('click', event => { event.stopPropagation(); pause(); view.inspect(undefined, 'explanation'); });
let valueFields = new Map<string, ValueEditor>();
byId('edit-values-button').addEventListener('click', () => guarded(() => {
  pause(); valueFields.clear(); const container = byId('value-fields'); container.replaceChildren();
  for (const item of info?.editable ?? []) { const field = valueEditor(item.value, item.label, { base: activeDraft.settings.indexBase }); valueFields.set(item.key, field); container.append(field.node); }
  showFormError(form('values-form'), ''); dialog('values-dialog').showModal();
  byId('values-heading').focus({ preventScroll: true });
}));
form('values-form').addEventListener('submit', event => {
  event.preventDefault();
  try {
    const values: Record<string, Value> = {}; for (const [key, field] of valueFields) values[key] = field.read();
    const draft = currentDraft(); draft.source = replaceInitialValues(draft.source, values); delete draft.builder; editor.set(draft); sharedSource = false; clearShareLocation(); autosave(); dialog('values-dialog').close(); prepare();
  } catch (error) { showFormError(form('values-form'), errorMessage(error)); }
});
function openInput(request: NonNullable<WorkerResponse['request']>): void {
  resumeAfterInput = running; inputRequest = request; pause();
  const spec = request.spec; inputField = valueEditor(inputInitial(spec), request.name, { base: activeDraft.settings.indexBase, spec, dimensions: spec.kind === 'array' });
  byId('input-fields').replaceChildren(inputField.node);
  byId('input-description').textContent = `${request.line}行目：${request.name} に入れる${{ number: '数値', text: '文字列', array: '配列', matrix: '二次元配列' }[spec.kind]}を入力してください。${spec.kind === 'number' || spec.elementKind === 'number' && spec.kind !== 'text' ? ` ${spec.min}～${spec.max}の${spec.integer ? '整数' : '数値'}。` : ''}${spec.kind === 'array' ? ` 要素数：${spec.minLength}～${spec.maxLength}個。` : ''}`;
  showFormError(form('input-form'), ''); dialog('input-dialog').showModal(); byId('input-heading').focus({ preventScroll: true });
}
form('input-form').addEventListener('submit', event => {
  event.preventDefault(); if (!inputField || !inputRequest) return;
  try {
    const value = validateInput(inputField.read(), inputRequest.spec); const resume = resumeAfterInput;
    resumeAfterInput = false; inputRequest = undefined; dialog('input-dialog').close(); running = resume; send('step', value);
  } catch (error) { showFormError(form('input-form'), errorMessage(error)); }
});
dialog('input-dialog').addEventListener('close', () => {
  const cancelled = !!inputRequest; resumeAfterInput = false; inputRequest = undefined; inputField = undefined;
  if (cancelled) { controls(); renderView(); byId('next-button').focus({ preventScroll: true }); }
});
function confirmLoad(draft: Draft, id?: string): void {
  const checked = editor.validateIncoming(draft);
  pause(); pendingLoad = { draft: checked, id }; byId('confirm-copy').textContent = `「${checked.title}」を読み込みます。`; dialog('confirm-dialog').showModal();
}
form('confirm-form').addEventListener('submit', event => {
  event.preventDefault(); if (!pendingLoad) return;
  showEditor(); editor.set(pendingLoad.draft); savedId = pendingLoad.id; sharedSource = false; clearShareLocation(); savedFingerprint = draftFingerprint(currentDraft()); recoveryDraft = undefined; byId('recover-draft').hidden = true; autosave(); dialog('confirm-dialog').close(); pendingLoad = undefined; showMessage('プログラムを読み込みました。');
});
function openSave(beforeNew = false): void {
  pause(); if (!storage) throw new StudioError(storageError || 'ブラウザ内に保存できません。「ファイルに書出」を使ってください。');
  const draft = currentDraft(); byId<HTMLInputElement>('save-name').value = draft.title;
  byId('save-copy').hidden = !savedId; byId('save-submit').textContent = savedId ? '上書き保存する' : '保存する';
  showFormError(form('save-form'), ''); dialog('save-dialog').showModal();
  saveBeforeNew = beforeNew;
}
byId('save-button').addEventListener('click', () => guarded(() => openSave()));
function saveNamed(copy: boolean): void {
  try {
    if (!storage) throw new StudioError('ローカル保存を利用できません。');
    const title = byId<HTMLInputElement>('save-name').value.trim(); if (!title) throw new StudioError('プログラム名を入力してください。');
    const draft = currentDraft(); draft.title = title; const record = storage.save(draft, copy ? undefined : savedId);
    editor.title.value = title; activeDraft.title = title; if (runnerVisible) byId('studio-title').textContent = title;
    savedId = record.id; sharedSource = false; clearShareLocation(); savedFingerprint = draftFingerprint(currentDraft());
    const makeNew = saveBeforeNew; saveBeforeNew = false; autosave(); dialog('save-dialog').close();
    if (makeNew) { createNew(); showMessage(`「${title}」を保存して、新しいプログラムを作成しました。`); }
    else showMessage(`「${title}」をこのブラウザに保存しました。`);
  } catch (error) { showFormError(form('save-form'), errorMessage(error)); }
}
form('save-form').addEventListener('submit', event => { event.preventDefault(); saveNamed(false); });
byId('save-copy').addEventListener('click', () => saveNamed(true));
dialog('save-dialog').addEventListener('close', () => { saveBeforeNew = false; });
function renderSaved(): void {
  if (!storage) throw new StudioError(storageError || 'ローカル保存を利用できません。');
  const records = storage.list(), container = byId('saved-list'); container.replaceChildren();
  if (!records.length) container.append(element('p', 'dialog-description', '名前をつけて保存したプログラムはまだありません。'));
  for (const record of records) {
    const row = element('div', 'saved-item'), text = element('div'), controls = element('div'); text.append(element('strong', '', record.draft.title));
    const time = element('time', '', new Date(record.updatedAt).toLocaleString('ja-JP')); time.dateTime = new Date(record.updatedAt).toISOString(); text.append(time);
    controls.append(button('読込', () => { dialog('load-dialog').close(); confirmLoad(record.draft, record.id); }));
    const remove = button('削除', () => {
      if (remove.dataset.confirm !== 'yes') { remove.dataset.confirm = 'yes'; remove.textContent = '削除する'; return; }
      storage!.remove(record.id); if (savedId === record.id) { savedId = undefined; savedFingerprint = undefined; } renderSaved();
    }); controls.append(remove); row.append(text, controls); container.append(row);
  }
}
byId('load-button').addEventListener('click', () => guarded(() => { pause(); renderSaved(); dialog('load-dialog').showModal(); }));
byId('export-button').addEventListener('click', () => guarded(saveFile));
byId('import-button').addEventListener('click', () => { pause(); byId<HTMLInputElement>('file-input').click(); });
byId('file-input').addEventListener('change', async () => {
  const input = byId<HTMLInputElement>('file-input'), file = input.files?.[0]; input.value = '';
  if (!file) return;
  try { if (file.size > LIMITS.fileBytes) throw new StudioError('ファイルが大きすぎます（300KB以内）。'); confirmLoad(parseDocument(await file.text())); }
  catch (error) { showMessage(errorMessage(error), true); }
});
byId('share-button').addEventListener('click', async () => {
  pause(); const urlField = byId<HTMLTextAreaElement>('share-url'); urlField.value = ''; byId('share-error').hidden = true;
  byId('share-status').textContent = '共有URLを作っています…'; byId<HTMLButtonElement>('copy-url').disabled = true;
  byId('native-share').hidden = true; dialog('share-dialog').showModal();
  try {
    const url = await encodeShare(currentDraft(), location.href); urlField.value = url; byId<HTMLButtonElement>('copy-url').disabled = false;
    byId('share-status').textContent = `${url.length.toLocaleString('ja-JP')}文字のURLです。${url.length > 2000 ? '長いURLは送信先で途中までしか届かない場合があります。うまく送れないときはファイルを使ってください。' : ''}`;
    byId('native-share').hidden = typeof navigator.share !== 'function';
  } catch (error) { byId('share-error').textContent = errorMessage(error); byId('share-error').hidden = false; byId('share-status').textContent = ''; }
});
byId('share-export').addEventListener('click', () => guarded(saveFile));
byId('copy-url').addEventListener('click', async () => {
  const node = byId<HTMLTextAreaElement>('share-url');
  try { await navigator.clipboard.writeText(node.value); byId('share-status').textContent = 'URLをコピーしました。'; }
  catch { node.focus(); node.select(); byId('share-status').textContent = 'URLを選択しました。コピーして送ってください。'; }
});
byId('native-share').addEventListener('click', async () => {
  try { await navigator.share({ title: currentDraft().title, url: byId<HTMLTextAreaElement>('share-url').value }); }
  catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) byId('share-status').textContent = '共有できませんでした。URLをコピーするか、ファイルを使ってください。'; }
});
byId('recover-draft').addEventListener('click', () => guarded(() => { if (recoveryDraft) openExport(recoveryDraft, true); }));
window.addEventListener('pagehide', () => { pause(); if (!sharedSource && !recoveryDraft) autosave(); });
function openSharedProgram(): void {
  if (new URLSearchParams(location.search).get('edit') !== '1') prepare(true);
}
window.addEventListener('hashchange', async () => {
  if (!/^#v\d/u.test(location.hash) && document.body.dataset.studioEntry !== 'shared') return;
  protectSharedPage();
  const token = ++shareGeneration; pause();
  for (const openDialog of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) openDialog.close();
  try {
    const decoded = await decodeShare(location.hash); if (token !== shareGeneration) return;
    showEditor(); editor.set(decoded); savedId = undefined; sharedSource = true; savedFingerprint = draftFingerprint(currentDraft()); openSharedProgram();
  } catch (error) { if (token === shareGeneration) { showEditor(); showMessage(errorMessage(error), true); } }
});
async function start(): Promise<void> {
  let draft = emptyDraft(), error = '';
  try { storage = new ProgramStorage(localStorage); const previous = storage.draft(); if (previous) draft = previous; }
  catch (cause) { storageError = errorMessage(cause); error = storageError; }
  const shared = document.body.dataset.studioEntry === 'shared' || /^#v\d/u.test(location.hash);
  if (shared) {
    try { draft = await decodeShare(location.hash); sharedSource = true; }
    catch (cause) { error = errorMessage(cause); sharedSource = false; }
  }
  try { editor.set(draft); }
  catch (cause) {
    recoveryDraft = draft; byId('recover-draft').hidden = false;
    error = `保存されている下書きを行の編集画面に変換できませんでした。${errorMessage(cause)} 元の下書きは下のボタンからファイルに書き出せます。`;
    draft = emptyDraft(); editor.set(draft); sharedSource = false;
  }
  activeDraft = draft; controls();
  if (sharedSource || !draft.source.trim() && draft.title === '新しいプログラム') savedFingerprint = draftFingerprint(currentDraft());
  else if (storage) {
    try {
      const current = draftFingerprint(currentDraft()), saved = storage.list().find(record => draftFingerprint(record.draft) === current);
      if (saved) { savedId = saved.id; savedFingerprint = current; }
    } catch { /* An unreadable named-save list must not discard the recovered draft. */ }
  }
  if (sharedSource) openSharedProgram();
  else {
    if (error) showMessage(error, true);
    else byId('draft-status').textContent = '下書きはこのブラウザに自動保存されます';
    if (isEmbedded && window.parent !== window) window.parent.postMessage({ type: 'study-atlas-embed-ready' }, location.origin);
  }
}
bindFlowchartConversion({read: currentDraft, pause});
void start();
