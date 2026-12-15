import { make, motionPlot, cameraPanel } from './curves.mjs';
import { modelDraft } from './model-draft.mjs';
import { controlPresets } from './control-presets.mjs';
import { contactSheet } from './contact-sheet.mjs';
import { previewAudio } from './preview-audio.mjs';
import { firstFrameAt, formatTimecode, frameAtSample, frameTimecode, samplesAtFrame } from './timing.mjs';

const get = id => document.getElementById(id);
const editor = get('editor');
const frame = get('frame');
const previewQuality = get('preview-quality');
const sampleOptions = () => previewQuality.hidden ? {} : { quality: previewQuality.value };
function sampledFilm({ segments, overlays }) {
  return segments?.some(clip => clip.tracing || clip.aperture) || overlays?.some(layer => layer.sampled || sampledFilm(layer));
}
const scrub = get('scrub');
const audioMute = get('preview-mute');
const workspace = document.querySelector('.workspace');
const split = get('split');
const divider = get('split-divider');
const switcher = get('switcher');
const switcherInput = get('switcher-input');
const switcherResults = get('switcher-results');
const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext;
const tabs = ['view', 'source', 'split'];
const editorPanels = [['view', 'monitor-title'], ['source', 'source-name']];
const inspectorTabs = ['details', 'controls', 'bindings', 'jobs'];
const controlReview = get('control-review');
const undoControls = [];
const redoControls = [];
const status = get('status');
const access = get('access');
const activeJobs = new Set(['queued', 'running', 'cancelling']);
const kinds = { Mesh: 'GLB', Game: 'GAME', Video: 'FILM' };
const glyphs = {
  Mesh: 'm10 2 7 4v8l-7 4-7-4V6Zm-7 4 7 4 7-4m-7 4v8',
  Game: 'M6 6h8l3 2 1 5-2 2-3-2H7l-3 2-2-2 1-5Zm-2 4h4m-2-2v4m7-2h1m2-2h1',
  Video: 'M3 4h14v12H3Zm4 0v12m6-12v12M3 8h4m-4 4h4m6-4h4m-4 4h4',
  File: 'M5 2.5h7l3 3V17H5Zm7 0v3.5h3M8 10h4m-4 3h4',
};
const segmentNames = { scene3d: '3D scene', take: 'Recorded take', showcase: 'Mesh turntable', still: 'Still', card: 'Title', footage: 'Footage', imageSequence: 'Image sequence', label: 'Text', shape: 'Vector shape', transparent: 'Transparent' };
const maskNames = { ellipse: 'Ellipse', rounded: 'Rounded rectangle', polygon: 'Polygon', image: 'Image matte' };
const accessKey = 'riffglass:studio-token';
let token = location.hash.slice(1);
try {
  if (token) sessionStorage.setItem(accessKey, token);
  else token = sessionStorage.getItem(accessKey);
} catch { /* The URL still authenticates this page when storage is disabled. */ }
if (location.hash) {
  history.replaceState(null, '', '/');
}

let project;
let currentFile;
let selected;
let targetInfo;
let frameRequest;
let pictureUrl;
let filmstripRequest;
const filmstripUrls = [];
let highlightRequest;
let playing = false;
let playGeneration = 0;
let reachedPlaybackEnd = false;
let audioContext;
let playingAudio;
let jobsTimer;
let projectRequest;
let lastSourceRequest = 0;
let lastTargetRequest = 0;
let actionPending = false;
let renderEstimateRequest;
let activeTab = 'view';
let detailsFrameKey;
let pictureClips = [];
let activeClip = -1;
let jobDetails = new Map();
let statusDiagnostic;
let controlProposal;
let controlPicture;
let controlRequest = 0;
let controlWriting = false;
let switcherMatches = [];
let switcherIndex = -1;
const drafts = new Map();
const draftKey = path => `riffglass:draft:${project.workspaceId}:${path}`;

function itemIcon(kind) {
  const icon = make('span', undefined, kind === 'File' ? 'file-symbol' : 'target-symbol');
  icon.dataset.kind = kind;
  icon.setAttribute('aria-hidden', 'true');
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  const path = document.createElementNS(namespace, 'path');
  svg.setAttribute('viewBox', '0 0 20 20');
  path.setAttribute('d', glyphs[kind] ?? glyphs.File);
  svg.append(path);
  icon.append(svg);
  return icon;
}

async function api(action, input = {}, signal, keepalive = false) {
  const response = await fetch('/api', {
    method: 'POST', signal, keepalive,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ action, input }),
  });
  if (response.ok && (action === 'preview' || action === 'picture')) {
    return { image: await response.blob(), quality: response.headers.get('X-Riffglass-Quality'), time: response.headers.get('X-Riffglass-Time'),
      sourceImage: response.headers.get('X-Riffglass-Source-Image'),
    };
  }
  if (response.ok && action === 'audio_preview') {
    return {
      wav: await response.arrayBuffer(),
      start: Number(response.headers.get('X-Riffglass-Sample-Start')),
      end: Number(response.headers.get('X-Riffglass-Sample-End')),
    };
  }
  const payload = await response.json();
  if (!payload.ok) {
    throw payload.diagnostic ?? { message: response.status === 403 ? 'Reopen the Studio link printed by Riffglass.' : 'Studio could not complete that request.' };
  }
  return payload.data;
}

// `actions` are buttons beside the message, each { title, run }; they go when the next message comes.
let statusActions = [];
let statusVersion = 0;
let sourceVersion = 0;
function announce(message, problem, actions = []) {
  statusDiagnostic = problem;
  statusActions = actions.map(({ title, run }) => {
    const button = make('button', title, 'plain-button');
    button.type = 'button';
    button.addEventListener('click', () => void run());
    return button;
  });
  status.textContent = problem?.code ? `${problem.code} · ${message}` : message;
  if (problem?.code === 'RG101' && problem.notes?.length) status.textContent += ' ' + problem.notes[0];
  status.classList.toggle('error', Boolean(problem));
  status.classList.remove('warning');
  get('jump-diagnostic').hidden = !problem?.location;
  void offerFixes(problem, ++statusVersion);
}

// Offers and ranges belong to the exact draft that was checked. Choosing a
// fix edits that draft and checks it. Only Apply writes source to disk.
async function offerFixes(problem, request) {
  const holder = get('quick-fixes');
  holder.hidden = !statusActions.length;
  holder.replaceChildren(...statusActions);
  if (problem && (!['RG101', 'RG204', 'RG205', 'RG206', 'RG207', 'RG209'].includes(problem.code) || !problem.location)) return;
  try {
    const version = sourceVersion;
    const draft = currentFile && !currentFile.readOnly ? { path: currentFile.path, text: editor.value } : undefined;
    const current = () => request === statusVersion && version === sourceVersion && (!draft || draft.text === editor.value);
    const found = await api('fixes', draft ? { draft } : {});
    if (!current()) return;
    let { fixes } = found;
    if (!problem) {
      // With nothing wrong, the bar names the first unused name, where it is, and how many more there are.
      const [first, ...more] = found.warnings ?? [];
      if (!first) return;
      statusDiagnostic = first;
      status.textContent += ` · ${first.code} ${first.message}${more.length ? ` (and ${more.length} more)` : ''}`;
      status.classList.add('warning');
      get('jump-diagnostic').hidden = false;
      fixes = first.fix ? [first.fix] : [];
    }
    if (!fixes.length) return;
    const limit = fixes[0].path === currentFile?.path ? 3 : 1;
    holder.append(...fixes.slice(0, limit).map(fix => {
      const title = currentFile?.path === fix.path ? fix.title : `Check ${fix.path} for fixes`;
      const button = make('button', title, 'plain-button');
      button.type = 'button';
      if (fix.remaining) button.title = `Then: ${fix.remaining.message}`;
      button.addEventListener('click', () => { if (current()) void useFix(fix); });
      return button;
    }));
    holder.hidden = false;
  } catch {
    // No fixes to offer.
  }
}
async function useFix(fix) {
  if (currentFile?.path !== fix.path) {
    // Another file may open a recovered draft instead of the checked disk revision.
    await openSource(fix.path, fix);
    if (currentFile?.path === fix.path && !currentFile.stale) await applySource(false);
    return;
  }
  if (currentFile.readOnly) return;
  const lines = editor.value.split('\n');
  const offset = lines.slice(0, fix.line - 1).reduce((sum, line) => sum + line.length + 1, 0) + fix.column - 1;
  if (activeTab === 'view') useTab('source');
  editor.focus();
  editor.setRangeText(fix.replacement, offset, offset + fix.length, 'end');
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  await applySource(false);
}

function error(problem) {
  if (problem.name !== 'AbortError') announce(problem.message, problem);
}

function number(value) {
  const [n, d = '1'] = String(value).split('/');
  return Number(n) / Number(d);
}

function durationLabel(value) {
  return `${Number(number(value).toFixed(3))} s`;
}

function useTab(name, focus = false) {
  if (directionRead) resetDirection();
  activeTab = name;
  const combined = name === 'split';
  for (const [id, heading] of editorPanels) {
    const panel = get(id);
    if (combined && panel.parentElement !== split) {
      if (id === 'view') divider.before(panel);
      else divider.after(panel);
    }
    if (!combined && panel.parentElement === split) get('desk').insertBefore(panel, split);
    panel.hidden = !combined && name !== id;
    panel.setAttribute('role', combined ? 'region' : 'tabpanel');
    panel.setAttribute('aria-labelledby', combined ? heading : 'tab-' + id);
  }
  split.hidden = !combined;
  const focusButton = get('focus-monitor');
  const focusLabel = combined ? 'Focus split workspace' : 'Focus monitor';
  focusButton.setAttribute('aria-label', focusLabel);
  focusButton.title = focusLabel + ' (F)';
  for (const id of tabs) {
    const active = id === name;
    const tab = get('tab-' + id);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    if (active && focus) tab.focus();
  }
  if (name === 'source') {
    focusMonitor(false);
    stop();
  }
}

function focusMonitor(enabled) {
  const button = get('focus-monitor');
  workspace.dataset.focus = String(enabled);
  button.setAttribute('aria-pressed', String(enabled));
}

function resizeSplit(width) {
  const percentage = Math.max(30, Math.min(70, Math.round(width)));
  split.style.setProperty('--picture-share', percentage + 'fr');
  split.style.setProperty('--source-share', 100 - percentage + 'fr');
  divider.setAttribute('aria-valuenow', percentage);
  divider.setAttribute('aria-valuetext', `${percentage}% picture, ${100 - percentage}% source`);
}

function useInspector(name, focus = false) {
  if (name !== 'controls' && directionRead) resetDirection();
  for (const id of inspectorTabs) {
    const active = id === name;
    const tab = get('inspect-' + id);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    get(id + '-panel').hidden = !active;
    if (active && focus) tab.focus();
  }
}

function title(name) {
  return name.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2');
}

function nav() {
  const focused = document.activeElement?.dataset.nav;
  const entries = [];
  get('sources').replaceChildren(...project.files.map(({ path }) => {
    const li = make('li');
    const button = make('button');
    button.type = 'button';
    button.dataset.nav = path;
    button.append(itemIcon('File'), make('span', path, 'file-name'));
    // A file with unsaved edits says so, whether or not it is the open one.
    if (readDraft(path)) button.append(make('span', 'draft', 'draft-mark'));
    button.setAttribute('aria-current', String(activeTab !== 'view' && currentFile?.path === path));
    button.addEventListener('click', () => void openSource(path));
    entries.push(button);
    li.append(button);
    return li;
  }));
  get('targets').replaceChildren(...project.targets.map(target => {
    const li = make('li');
    const button = make('button');
    button.type = 'button';
    button.dataset.nav = target.id;
    button.setAttribute('aria-label', `${kinds[target.type] ?? target.type} ${target.name}`);
    button.setAttribute('aria-current', String(selected?.name === target.name));
    button.append(itemIcon(target.type), make('span', title(target.name), 'target-label'));
    button.addEventListener('click', () => void selectTarget(target, { view: true }));
    entries.push(button);
    li.append(button);
    return li;
  }));
  if (focused) entries.find(button => button.dataset.nav === focused)?.focus({ preventScroll: true });
}

function chooseMatch(index, scroll = false) {
  switcherResults.children[switcherIndex]?.setAttribute('aria-selected', 'false');
  switcherIndex = index;
  const option = switcherResults.children[index];
  if (option) {
    option.setAttribute('aria-selected', 'true');
    switcherInput.setAttribute('aria-activedescendant', option.id);
    if (scroll) option.scrollIntoView({ block: 'nearest' });
  } else {
    switcherInput.removeAttribute('aria-activedescendant');
  }
}

function findMatches() {
  const terms = switcherInput.value.trim().toLowerCase().split(/\s+/);
  const entries = [
    ...project.targets.map(target => ({
      label: title(target.name), kind: target.type, target, search: `${target.name} ${target.path} ${kinds[target.type] ?? ''}`,
    })),
    ...project.files.map(({ path }) => ({ label: path, kind: 'File', path, search: 'source' })),
  ];
  switcherMatches = entries.filter(({ label, kind, search }) => {
    const text = `${label} ${kind} ${search}`.toLowerCase();
    return terms.every(term => text.includes(term));
  });
  switcherResults.replaceChildren(...switcherMatches.map(({ label, kind }, index) => {
    const row = make('li');
    row.id = 'switcher-match-' + index;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', 'false');
    row.append(itemIcon(kind), make('span', label), make('span', kinds[kind] ?? kind, 'path'));
    row.addEventListener('click', () => openMatch(index));
    return row;
  }));
  switcherIndex = -1;
  chooseMatch(switcherMatches.length ? 0 : -1);
  switcherResults.scrollTop = 0;
  get('switcher-empty').hidden = Boolean(switcherMatches.length);
}

function openMatch(index) {
  const match = switcherMatches[index];
  if (!match) return;
  switcher.close();
  if (match.target) void selectTarget(match.target, { view: true });
  else void openSource(match.path);
}

// The Library shows every output with its picture: a mesh on its turntable, a game at its first tick, a film at its middle frame.
// Pictures are asked for one at a time, since the server draws them one at a time, and are kept until the project changes.
const library = get('library');
const libraryPictures = new Map();
let libraryKind = 'All';
let libraryRun = 0;
function clearLibraryPictures() {
  for (const url of libraryPictures.values()) if (typeof url === 'string') URL.revokeObjectURL(url);
  libraryPictures.clear();
}
async function libraryPicture(target) {
  if (target.type !== 'Video') return api('picture', { target: target.name, width: 320, height: 180 });
  const info = await api('inspect', { target: target.name });
  return api('preview', { target: target.name, frame: Math.floor(info.frames / 2), quality: 'layout', width: 320, height: 180, fingerprint: info.fingerprint });
}
async function showLibrary() {
  const run = ++libraryRun;
  const present = [...new Set(project.targets.map(target => target.type))];
  if (libraryKind !== 'All' && !present.includes(libraryKind)) libraryKind = 'All';
  get('library-kinds').replaceChildren(...['All', ...present].map(kind => {
    const button = make('button', kind === 'All' ? `All ${project.targets.length}` :
      `${kinds[kind] ?? kind} ${project.targets.filter(target => target.type === kind).length}`);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(kind === libraryKind));
    button.addEventListener('click', () => { libraryKind = kind; void showLibrary(); });
    return button;
  }));
  const shown = project.targets.filter(target => libraryKind === 'All' || target.type === libraryKind);
  get('library-empty').hidden = project.targets.length > 0;
  const frames = new Map();
  get('library-items').replaceChildren(...shown.map(target => {
    const li = make('li');
    const button = make('button');
    button.type = 'button';
    button.setAttribute('aria-label', `${kinds[target.type] ?? target.type} ${target.name}`);
    button.setAttribute('aria-current', String(selected?.name === target.name));
    const picture = make('div', 'Drawing…', 'thumb');
    frames.set(target.name, picture);
    const caption = make('span', undefined, 'caption');
    caption.append(itemIcon(target.type), make('span', title(target.name)));
    button.append(picture, caption, make('span', target.path, 'path'));
    button.addEventListener('click', () => {
      library.close();
      useTab('view');
      void selectTarget(target, { view: true });
    });
    li.append(button);
    return li;
  }));
  for (const target of shown) {
    if (run !== libraryRun || !library.open) return;
    if (!libraryPictures.has(target.name)) {
      try {
        libraryPictures.set(target.name, URL.createObjectURL((await libraryPicture(target)).image));
      } catch (problem) {
        libraryPictures.set(target.name, { message: problem.message });
      }
    }
    if (run !== libraryRun) return;
    const picture = libraryPictures.get(target.name);
    const frame = frames.get(target.name);
    if (typeof picture === 'string') {
      const image = new Image();
      image.alt = '';
      image.src = picture;
      frame.replaceWith(image);
    } else frame.textContent = picture.message;
  }
}
function openLibrary() {
  if (!project || library.open) return;
  if (directionRead) resetDirection();
  library.showModal();
  void showLibrary();
}

function openSwitcher() {
  if (!project || switcher.open) return;
  if (directionRead) resetDirection();
  switcherInput.value = '';
  findMatches();
  switcher.showModal();
  switcherInput.focus();
}

const syntaxPattern = /\/\/[^\n]*|"(?:[^"\\\r\n]|\\.)*"|\b\d+(?:\.\d+)?(?:fps|ms|deg|px|m|s)?\b|\b(?:pub|use|export|asset|const|fn|record|enum|system|rule|on|game|video|input|event|sound|let|var|if|else|for|in|match|while|emit|return|sequence|true|false)\b|\b[A-Z][A-Za-z0-9_]*\b/g;

function syncEditorScroll() {
  get('line-numbers').scrollTop = editor.scrollTop;
  const sheet = get('source-highlight');
  sheet.scrollTop = editor.scrollTop;
  sheet.scrollLeft = editor.scrollLeft;
}

function highlightSource() {
  cancelAnimationFrame(highlightRequest);
  highlightRequest = requestAnimationFrame(() => {
    const source = editor.value;
    const sheet = get('source-highlight');
    if (source.length > 40_000) {
      sheet.textContent = source + '\n';
    } else {
      let end = 0;
      const fragment = document.createDocumentFragment();
      for (const match of source.matchAll(syntaxPattern)) {
        const text = match[0];
        fragment.append(source.slice(end, match.index));
        const kind = text.startsWith('//') ? 'comment' : text.startsWith('"') ? 'string' :
          /^\d/.test(text) ? 'number' : /^[A-Z]/.test(text) ? 'type' : 'keyword';
        fragment.append(make('span', text, 'syntax-' + kind));
        end = match.index + text.length;
      }
      fragment.append(source.slice(end), '\n');
      sheet.replaceChildren(fragment);
    }
    syncEditorScroll();
  });
}

function readDraft(path) {
  if (drafts.has(path)) return drafts.get(path);
  try {
    const draft = JSON.parse(sessionStorage.getItem(draftKey(path)));
    if (draft && typeof draft.text === 'string' && typeof draft.base === 'string') return draft;
  } catch { /* Browser storage can be unavailable or contain an old draft format. */ }
}

// Coalesce drafts while typing. A tab can disappear inside the 400ms
// debounce window. Keep the latest request itself so we can send it then.
const draftTimers = new Map();
const controlDraftTimers = new Map();
function queueDraft(timers, key, action, input) {
  clearTimeout(timers.get(key)?.timer);
  const send = keepalive => {
    timers.delete(key);
    api(action, input, undefined, keepalive).catch(() => { /* The edit is still local. */ });
  };
  timers.set(key, { action, input, send, timer: setTimeout(() => send(false), 400) });
}

function keepDraft(path, draft) {
  if (draft) queueDraft(draftTimers, path, 'draft_keep', { path, text: draft.text, expectedSha256: draft.base });
  else queueDraft(draftTimers, path, 'draft_drop', { path });
}

function flushDrafts() {
  // Fetch shares a 64 KiB keepalive allowance across in-flight requests.
  // Prioritize small control changes. Larger source files can still use
  // a regular request when the tab becomes hidden and stay in sessionStorage.
  let remaining = 60 * 1024;
  for (const pending of [controlDraftTimers, draftTimers]) {
    for (const { timer, action, input, send } of pending.values()) {
      clearTimeout(timer);
      const bytes = new TextEncoder().encode(JSON.stringify({ action, input })).length;
      const keepalive = bytes <= remaining;
      if (keepalive) remaining -= bytes;
      send(keepalive);
    }
  }
}

async function recoverDrafts() {
  let kept;
  try {
    ({ drafts: kept } = await api('draft_list'));
  } catch {
    return [];
  }
  const recovered = [];
  for (const { path, text, base } of kept) {
    if (readDraft(path)) continue;
    drafts.set(path, { text, base });
    recovered.push(path);
  }
  return recovered;
}

function writeDraft(path, draft) {
  const had = Boolean(readDraft(path));
  if (draft) drafts.set(path, draft);
  else drafts.delete(path);
  keepDraft(path, draft);
  try {
    if (draft) sessionStorage.setItem(draftKey(path), JSON.stringify(draft));
    else sessionStorage.removeItem(draftKey(path));
  } catch { /* The current tab still retains the draft in memory. */ }
  if (had !== Boolean(draft) && project) nav();
}

// HTML textareas normalize newlines. Keep the exact source bytes for
// history and revision checks and compare like with like in the editor.
const editorMatchesSource = () => editor.value === currentFile.text.replace(/\r\n?/g, '\n');

function sourceControls() {
  ++sourceVersion;
  const holder = get('quick-fixes');
  if (holder.childElementCount > statusActions.length) {
    holder.replaceChildren(...statusActions);
    holder.hidden = !statusActions.length;
  }
  const active = currentFile && !editorMatchesSource();
  // A slow project load can otherwise expose a blank, editable buffer
  // before its saved revision and any recovered draft have arrived.
  get('tab-source').disabled = get('tab-split').disabled = !currentFile;
  editor.readOnly = !currentFile || Boolean(currentFile.readOnly);
  sheetButtons();
  get('check').disabled = !currentFile || editor.readOnly;
  get('save').disabled = !active || editor.readOnly || !project.capabilities.applySource;
  get('discard').hidden = !active && !currentFile?.stale;
  get('source-name').textContent = currentFile ? currentFile.path +
    (editor.readOnly ? ' · locked package' : active ? ' · draft' : '') : '';
  get('line-numbers').textContent = Array.from({ length: editor.value.split('\n').length }, (_, index) => index + 1).join('\n');
  highlightSource();
}

function revealSource(location) {
  if (activeTab !== 'split') useTab('source');
  nav();
  if (location) {
    const lines = editor.value.split('\n');
    const index = Math.max(0, location.line - 1);
    const start = lines.slice(0, index).reduce((offset, line) => offset + line.length + 1, 0) + Math.max(0, location.column - 1);
    editor.focus();
    editor.setSelectionRange(start, start + (location.length || 1));
    editor.scrollTop = Math.max(0, (index - 3) * 21);
  }
}

async function openSource(path, location, discard = false) {
  const version = ++lastSourceRequest;
  if (location && currentFile?.path === path && !discard) {
    revealSource(location);
    return;
  }
  try {
    const file = await api('source', { path });
    if (version !== lastSourceRequest) return;
    if (discard) writeDraft(path, null);
    const draft = readDraft(path);
    currentFile = { ...file, base: draft?.base ?? file.sha256, stale: Boolean(draft && draft.base !== file.sha256) };
    editor.value = draft?.text ?? file.text;
    editor.scrollTop = 0;
    sourceControls();
    revealSource(location);
    if (currentFile.stale) announce('This draft is based on an earlier revision. Discard it or copy its changes before applying.', { code: 'RG411' });
    else if (discard) announce('Reloaded source from disk');
  } catch (problem) {
    error(problem);
  }
}

async function applySource(apply, review) {
  if (!currentFile || currentFile.readOnly || (apply && !project.capabilities.applySource)) return;
  const version = sourceVersion;
  try {
    const file = currentFile;
    const text = editor.value;
    const action = review ? 'sheet_apply' : apply ? 'edit_apply' : 'edit_preview';
    const edited = await api(action, { path: file.path, text, expectedSha256: file.base, ...review });
    if (apply) {
      if (currentFile === file) {
        currentFile = { ...file, text, sha256: edited.sha256, base: edited.sha256, stale: false };
        writeDraft(file.path, editor.value === text ? null : { text: editor.value, base: edited.sha256 });
        sourceControls();
      } else if (readDraft(file.path)?.text === text) writeDraft(file.path, null);
      await refresh(false);
    }
    if (apply || version === sourceVersion) announce(apply ? 'Source applied' : 'Draft passed compilation');
  } catch (problem) {
    if (apply || version === sourceVersion) error(problem);
  }
}

function propertyList(values) {
  const element = make('dl');
  for (const [label, value] of values) {
    element.append(make('dt', label), make('dd', value));
  }
  return element;
}

function detailsHeading(text) {
  const section = make('section', undefined, 'inspect-section');
  section.append(make('h3', text));
  return section;
}

function masksAt(layers, time) {
  const names = [];
  for (const layer of layers ?? []) {
    const start = number(layer.start);
    if (!layer.opacity || time < start || time >= number(layer.end)) continue;
    if (layer.fadeStart !== undefined && time <= number(layer.fadeStart)) continue;
    if (layer.mask) names.push(maskNames[layer.mask.kind]);
    names.push(...masksAt(layer.overlays, time - start));
  }
  return names;
}

// The scene of the clip under the playhead as a tree. Parents come from the inspected target; each row's world position,
// turn and scale are asked for at the shown frame and filled in when they arrive.
const collapsedNodes = new Set();
const chosenNodes = new Map();
let hierarchyRequest = 0;
let placeScene = () => {};
function sceneTree(nodes) {
  const section = detailsHeading('Scene');
  const tree = make('ul', undefined, 'scene-tree');
  tree.setAttribute('role', 'tree');
  tree.setAttribute('aria-label', 'Scene objects');
  const children = new Map();
  for (const node of nodes) children.set(node.parent, [...(children.get(node.parent) ?? []), node]);
  const rows = new Map();
  const scope = selected.name + '#';
  function branch(node, depth, list) {
    const inner = children.get(node.id);
    const item = make('li');
    item.setAttribute('role', 'treeitem');
    item.setAttribute('aria-level', String(depth + 1));
    item.dataset.node = node.id;
    item.tabIndex = -1;
    item.setAttribute('aria-selected', 'false');
    item.addEventListener('focus', () => chooseNode(node));
    const row = make('div', undefined, 'scene-row');
    row.style.paddingInlineStart = Math.min(depth, 8) * 14 + 'px';
    const toggle = make('span', inner ? '▾' : '', 'scene-toggle');
    toggle.setAttribute('aria-hidden', 'true');
    const where = make('span', '', 'scene-where');
    rows.set(node.id, { item, where });
    row.append(toggle, make('span', node.id, 'scene-name'), where);
    item.append(row);
    list.append(item);
    if (!inner) {
      row.addEventListener('click', () => item.focus());
      return;
    }
    const group = make('ul');
    group.setAttribute('role', 'group');
    item.append(group);
    const fold = folded => {
      item.setAttribute('aria-expanded', String(!folded));
      group.hidden = folded;
      toggle.textContent = folded ? '▸' : '▾';
      collapsedNodes[folded ? 'add' : 'delete'](scope + node.id);
    };
    item.fold = fold;
    fold(collapsedNodes.has(scope + node.id));
    row.addEventListener('click', event => { if (event.target === toggle) fold(!group.hidden); item.focus(); });
    for (const child of inner) branch(child, depth + 1, group);
  }
  for (const node of children.get(null) ?? []) branch(node, 0, tree);
  const first = tree.querySelector('[role="treeitem"]');
  if (first) first.tabIndex = 0;
  tree.addEventListener('keydown', event => {
    const shown = [...tree.querySelectorAll('[role="treeitem"]')].filter(item => !item.closest('ul[hidden]'));
    const at = shown.indexOf(document.activeElement);
    if (at < 0) return;
    const item = shown[at];
    const open = item.getAttribute('aria-expanded');
    let next;
    if (event.key === 'ArrowDown') next = shown[at + 1];
    else if (event.key === 'ArrowUp') next = shown[at - 1];
    else if (event.key === 'Home') next = shown[0];
    else if (event.key === 'End') next = shown.at(-1);
    else if (event.key === 'ArrowRight') { if (open === 'false') item.fold(false); else if (open === 'true') next = shown[at + 1]; }
    else if (event.key === 'ArrowLeft') { if (open === 'true') item.fold(true); else next = item.parentElement.closest('[role="treeitem"]'); }
    else if (event.key === 'Enter' || event.key === ' ') { if (open) item.fold(open === 'true'); }
    else return;
    event.preventDefault();
    if (next) {
      for (const other of shown) other.tabIndex = -1;
      next.tabIndex = 0;
      next.focus();
    }
  });
  const lights = make('p', '', 'scene-lights muted');
  // The chosen row's own motion: one line per value that changes over the clip, a mark at each key, and the playhead.
  const graph = make('div', undefined, 'motion');
  graph.hidden = true;
  let chosen;
  let drawnMotion;
  let motionRequest = 0;
  const channels = [['X', 'm', pose => pose.position[0]], ['Y', 'm', pose => pose.position[1]], ['Z', 'm', pose => pose.position[2]],
    ['Turn', '°', pose => pose.yaw], ['Scale', '×', pose => pose.scale]];
  const playhead = () => drawnMotion?.place(Number(frame.value));
  function chooseNode(node) {
    for (const [id, { item }] of rows) item.setAttribute('aria-selected', String(id === node.id));
    if (chosen === node.id) return;
    chosen = node.id;
    chosenNodes.set(target, node.id);
    const request = ++motionRequest;
    drawnMotion = undefined;
    graph.hidden = false;
    if (!node.keys) {
      graph.replaceChildren(make('p', `${node.id} has no keys: it stays where it is placed.`, 'muted'));
      return;
    }
    graph.replaceChildren(make('p', 'Reading motion…', 'muted'));
    api('motion', { target, frame: Number(frame.value), node: node.id, fingerprint: targetInfo?.fingerprint }).then(info => {
      if (request !== motionRequest || built !== hierarchyRequest) return;
      drawnMotion = motionPlot(node.id, info, channels);
      const { keys } = info;
      const { across, legend, moving, plot } = drawnMotion;
      const heading = make('h4', `${node.id} motion`);
      const marks = make('div', undefined, 'motion-keys');
      keys.forEach((key, index) => {
        if (key.frame === undefined) return;
        const mark = make('button', String(index + 1));
        mark.type = 'button';
        mark.style.insetInlineStart = across(key.frame) + '%';
        mark.setAttribute('aria-label', `Go to key ${index + 1} of ${node.id}, frame ${key.frame}`);
        mark.title = `Key ${index + 1} · frame ${key.frame}`;
        mark.addEventListener('click', () => { stop(); void showFrame(key.frame); });
        marks.append(mark);
      });
      const hiddenKeys = keys.filter(key => key.frame === undefined).length;
      graph.replaceChildren(heading, plot, marks, legend,
        ...(moving.length ? [] : [make('p', 'Nothing changes within this clip.', 'muted')]),
        ...(hiddenKeys ? [make('p', `${hiddenKeys} of ${keys.length} keys fall outside this clip.`, 'muted')] : []));
      playhead();
    }, problem => {
      if (request === motionRequest) graph.replaceChildren(make('p', problem.message, 'muted'));
    });
  }
  section.append(tree, lights, graph);
  const target = selected.name;
  const built = ++hierarchyRequest;
  let asking = false;
  let wanted;
  // One request at a time; while one is out, only the latest frame asked for is kept.
  placeScene = index => {
    if (built !== hierarchyRequest) return;
    wanted = index;
    if (asking || tree.dataset.frame === String(index)) return;
    asking = true;
    const asked = wanted;
    api('hierarchy', { target, frame: asked, fingerprint: targetInfo?.fingerprint }).then(place, () => {}).finally(() => {
      asking = false;
      if (built === hierarchyRequest && wanted !== asked) placeScene(wanted);
    });
  };
  const place = ({ nodes: placed, lights: lit, frame: shown }) => {
    if (built !== hierarchyRequest || selected?.name !== target) return;
    tree.dataset.frame = String(shown);
    playhead();
    const short = value => String(Number(value.toFixed(2)));
    for (const node of placed) {
      const row = rows.get(node.id);
      if (!row) continue;
      const facts = [node.position.map(short).join(', ') + ' m'];
      if (node.yaw) facts.push(short(node.yaw) + '°');
      if (node.scale !== 1) facts.push('×' + short(node.scale));
      if (node.keys) facts.push(node.keys + ' keys');
      if (node.clip) facts.push('plays ' + node.clip);
      row.where.textContent = facts.join(' · ');
      row.item.setAttribute('aria-label', `${node.kind === 'group' ? 'Group' : 'Object'} ${node.id}, at ${facts.join(', ')}`);
    }
    if (lit?.length) {
      const count = kind => lit.filter(light => light.kind === kind).length;
      lights.textContent = ['Sun' + (lit[0].shadows ? ' with shadows' : ''), count('lamp') && `${count('lamp')} lamps`, count('spot') && `${count('spot')} spots`]
        .filter(Boolean).join(' · ');
    }
  };
  placeScene(Number(frame.value));
  const again = nodes.find(node => node.id === chosenNodes.get(target));
  if (again) chooseNode(again);
  return section;
}

const cameraState = { open: false, track: 'Lens' };
let placeCamera;
function clipDetails(time) {
  const { segments, overlays = [] } = targetInfo;
  const segment = segments.find(segment => time < number(segment.end)) ?? segments.at(-1);
  const overlayCount = overlays.filter(layer => time >= number(layer.start) && time < number(layer.end)).length;
  const masks = [...new Set(masksAt(overlays, time))];
  return { segment, overlayCount, masks, key: [segment?.start, overlayCount, ...masks].join('/') };
}

function showInspector(clip) {
  placeCamera = undefined;
  hierarchyRequest++;
  placeScene = () => {};
  detailsFrameKey = undefined;
  const panel = get('target-inspector');
  get('target-kind').textContent = selected?.type ?? '';
  if (!selected) {
    panel.replaceChildren(make('p', 'Select a target to inspect its output and inputs.', 'muted'));
    return;
  }
  const { type, path, fps, frames, duration, segments, inputs, stage, grid, asset } = targetInfo ?? selected;
  const values = [['Output', path]];
  if (frames !== undefined) values.push(['Frames', frames], ['Rate', `${fps} fps`], ['Duration', durationLabel(duration)]);
  if (stage || grid) values.push(['Tick rate', `${(stage ?? grid).tickRate} Hz`]);
  if (grid) values.push(['Board', `${grid.width} × ${grid.height}`]);
  if (asset) values.push(['Mesh pieces', asset.pieces], ['Size', asset.bounds.map(([min, max]) => Number((max - min).toFixed(3))).join(' × ') + ' m']);
  if (asset?.textures) values.push(['Textures', asset.textures.map(({ width, height }) => `${width} × ${height}`).join(' · ')]);
  panel.replaceChildren(make('h3', type === 'Video' ? 'Composition' : 'Target properties'), propertyList(values));
  if (asset?.parts.length) {
    const section = detailsHeading('Named parts');
    const list = make('ul', undefined, 'inspect-list');
    for (const { key, colors } of asset.parts) list.append(make('li', key + ' · ' + colors.join(' / ')));
    section.append(list);
    panel.append(section);
  }
  if (segments) {
    // The first preview may arrive after a user already selected a node.
    // Record the clip at installation time so the picture keeps that DOM.
    const { segment, overlayCount, masks, key } = clip ?? clipDetails(Number(frame.value) / number(fps));
    detailsFrameKey = key;
    if (segment?.projection || segment?.cameraSocket || segment?.caption || segment?.sourceRate ||
        segment?.appearance || segment?.outline || overlayCount || masks.length) {
      const summary = detailsHeading('Current clip');
      const properties = [];
      if (segment.projection) properties.push(['Camera', segment.projection]);
      if (segment.cameraSocket) properties.push(['Camera socket', segment.cameraSocket]);
      if (segment.caption) properties.push(['Caption', segment.caption]);
      if (segment.sourceRate) properties.push(['Source rate', `${segment.sourceRate} fps`], ['Source images', segment.sourceFrames]);
      if (segment.appearance) properties.push(['Appearance', segment.appearance.map(binding => binding.name + ' · ' + binding.rig).join(', ')]);
      if (overlayCount) properties.push(['Overlays', overlayCount]);
      if (segment?.outline) properties.push(['Outline', maskNames[segment.outline.kind]]);
      if (masks.length) properties.push(['Masks', masks.join(', ')]);
      summary.append(propertyList(properties));
      panel.append(summary);
    }
    if (segment?.kind === 'scene3d' || segment?.media === 'stage') {
      const { target, fingerprint } = targetInfo;
      const camera = cameraPanel({
        state: cameraState, frame: Number(frame.value),
        read: (frame, currentOnly) => api('camera', { target, fingerprint, frame, currentOnly }),
        jump: index => { stop(); void showFrame(index); },
      });
      panel.append(camera.section);
      placeCamera = camera.place;
    }
    if (segment?.nodes?.length) panel.append(sceneTree(segment.nodes));
  }
  if (inputs && Object.keys(inputs).length) {
    const linked = detailsHeading('Pinned inputs');
    const rows = make('ul', undefined, 'inspect-list');
    for (const path of Object.keys(inputs)) rows.append(make('li', path));
    linked.append(rows);
    panel.append(linked);
  }
  // A trace only reads, so its button and the script it plays stay when jobs are off.
  get('job-actions').hidden = !project.capabilities.runJobs && type !== 'Game';
  get('job-primary').hidden = !project.capabilities.runJobs;
  get('job-trace').hidden = type !== 'Game';
  // The script default depends on the checked game. A pending selection
  // must never trace or capture with the previous game's input.
  get('job-trace').disabled = !targetInfo;
  get('job-capture').disabled = !targetInfo;
  get('job-primary').textContent = type === 'Video' ? 'Render' : 'Build';
  get('job-primary').disabled = type === 'Video' && !targetInfo;
  get('job-capture').hidden = type !== 'Game' || !project.capabilities.runJobs;
  // A rally game drives straight with no script; a grid or stage game always plays one.
  const rally = type === 'Game' && Boolean(targetInfo) && !(stage || grid);
  get('script-field').hidden = !(stage || grid || rally);
  get('capture-field').hidden = !stage || !project.capabilities.runJobs;
  const script = get('script');
  // The project's scripts are offered under the field; a path can still be typed.
  if (!get('script-field').hidden) {
    const active = targetInfo;
    void api('scripts', { target: selected.name }).then(({ scripts }) => {
      if (targetInfo === active) get('scripts').replaceChildren(...scripts.map(({ path, ticks }) =>
        Object.assign(document.createElement('option'), { value: path, label: `${ticks} ticks` })));
    }, () => {});
  }
  if (!get('script-field').hidden && script.dataset.rally !== String(rally)) {
    script.dataset.rally = String(rally);
    script.value = rally ? '' : 'solve.json';
    script.placeholder = rally ? 'none: drive straight' : '';
  }
  get('render-field').hidden = type !== 'Video';
  const stems = Boolean(targetInfo?.audioBuses?.length);
  get('stems-option').hidden = !stems;
  if (!stems && targetInfo && get('render-profile').value === 'stems') get('render-profile').value = 'audio';
}

function deliveryChoices(info) {
  const list = get('render-shot');
  const saved = list.dataset.target === info.target ? list.value : '';
  list.dataset.target = info.target;
  list.replaceChildren(new Option('Whole film', ''));
  for (const { name, range: [first, end] } of info.shots ?? []) {
    if (end > first) list.add(new Option(name + ' · ' + first + '–' + (end - 1), name));
  }
  if ([...list.options].some(option => option.value === saved)) list.value = saved;
  get('shot-field').hidden = list.options.length < 2;
  const traced = info.segments?.some(part => part.tracing);
  get('plate-profiles').hidden = !traced;
  const profile = get('render-profile');
  if (!traced && profile.value.endsWith('-exr')) profile.value = 'landscape';
}

function deliverySettings() {
  const profile = get('render-profile').value;
  const shot = get('render-shot').value;
  const range = shot ? { shot } : {};
  if (profile === 'audio' || profile === 'stems') return { ...range, audioOnly: true, ...(profile === 'stems' && { stems: true }) };
  const sampling = get('sampling').value;
  const [name] = profile.split('-');
  return {
    ...range,
    ...(profile.endsWith('-exr') && { exr: true, passes: get('render-passes').value === 'passes' }),
    ...(['webgl', 'webgpu'].includes(profile) && { renderer: profile }),
    ...(sampling === 'eight' && { temporal: 8 }),
    ...(sampling === 'sixteen' && { temporal: 16 }),
    ...(sampling === 'thirty-two' && { temporal: 32 }),
    ...(['proxy', '1080p', '4k'].includes(name) && { preset: name }),
    ...((profile === 'portrait' || profile.endsWith('-portrait')) && { portrait: true }),
    ...(profile === 'frames' && { pngOnly: true }),
    ...((sampling === 'spatial' || sampling === 'both') && { spatial: 2 }),
    ...((sampling === 'motion' || sampling === 'both') && { temporal: 4 }),
  };
}

async function updateDelivery() {
  renderEstimateRequest?.abort();
  const output = get('render-estimate');
  output.textContent = '';
  if (!project?.capabilities.runJobs || selected?.type !== 'Video') return;
  const profile = get('render-profile').value;
  get('passes-field').hidden = !profile.endsWith('-exr');
  get('loudness-field').hidden = profile.endsWith('-exr');
  get('sampling-field').hidden = ['audio', 'stems'].includes(profile);
  const sampling = get('sampling');
  const supportsSpatial = !profile.startsWith('4k');
  for (const option of sampling.options) {
    option.disabled = !supportsSpatial && ['spatial', 'both'].includes(option.value);
  }
  if (sampling.selectedOptions[0]?.disabled) sampling.value = sampling.value === 'both' ? 'motion' : 'single';
  if (!targetInfo) return;
  const controller = new AbortController();
  renderEstimateRequest = controller;
  try {
    const estimate = await api('render_estimate', { target: selected.name, fingerprint: targetInfo.fingerprint, ...deliverySettings() }, controller.signal);
    if (controller.signal.aborted) return;
    const n = value => value.toLocaleString('en-US');
    if (estimate.work) {
      const { spatial, temporal } = estimate.quality;
      const parts = [`${estimate.width} × ${estimate.height}`, `${n(estimate.work.frames)} fr`];
      if (temporal > 1) parts.push(`${n(estimate.work.subframes)} samples`);
      if (estimate.quality.shutterTrack) parts.push('Shutter from clip');
      output.append(make('span', parts.join(' · ')));
      if (estimate.work.primaryRays) {
        const paths = [n(estimate.work.primaryRays) + ' primary rays'];
        if (estimate.work.causticPhotons) paths.push(n(estimate.work.causticPhotons) + ' photons');
        output.append(make('span', paths.join(' · ')));
      }
      if (estimate.work.channelBytes) {
        const mb = estimate.work.channelBytes / 1e6;
        const amount = mb >= 1000 ? (mb / 1000).toFixed(2) + ' GB' : mb.toFixed(1) + ' MB';
        output.append(make('span', estimate.plate.channels + ' channels · ' + amount + ' before ZIP'));
      }
      if (!estimate.work.primaryRays && (spatial > 1 || temporal > 1)) output.append(make('span', `${spatial * spatial * temporal}× raster work`));
    } else output.textContent = `${estimate.tracks} WAV ${estimate.tracks === 1 ? 'track' : 'tracks'} · 48 kHz`;
  } catch (problem) {
    if (!controller.signal.aborted) output.textContent = problem.message;
  }
}

function showBindings() {
  const panel = get('source-bindings');
  const declarations = targetInfo?.declarations?.filter(declaration => declaration.location?.file) ?? [];
  if (!declarations.length) {
    panel.replaceChildren(make('p', 'Choose a checked target to follow its source bindings.', 'muted'));
    return;
  }
  const list = make('ul', undefined, 'source-list');
  for (const { name, kind, location } of declarations) {
    const row = make('li');
    const button = make('button', undefined, 'inspect-link');
    button.type = 'button';
    button.title = `${location.file}:${location.line}`;
    button.append(make('span', name), make('span', kind, 'inspect-link-label'));
    button.addEventListener('click', () => void openSource(location.file, location));
    row.append(button);
    list.append(row);
  }
  panel.replaceChildren(make('h3', 'Source bindings'), list);
}

function syncControlHistory() {
  get('control-history').hidden = !project.capabilities.applySource;
  get('control-undo').disabled = controlWriting || !undoControls.length;
  get('control-redo').disabled = controlWriting || !redoControls.length;
}

// A value typed into a control and not applied, kept with the source value it was typed over. Once the source holds
// another value the kept one is dropped: it was an edit of a value that is gone.
const controlDrafts = new Map();
const controlKey = (target, id) => target + '\n' + id;
function keepControlDraft(target, control, value) {
  const key = controlKey(target, control.id);
  const changed = value !== undefined && value !== control.value && !(typeof value === 'number' && !Number.isFinite(value));
  if (changed) controlDrafts.set(key, { value, from: control.value });
  else if (!controlDrafts.delete(key)) return false;
  queueDraft(controlDraftTimers, key, 'control_draft_keep',
    { target, id: control.id, ...(changed ? { value, from: control.value } : {}) });
  return changed;
}

// A kept value whose target or control the project no longer has can never be shown again, so it is not kept.
function dropControlDrafts(gone) {
  for (const key of [...controlDrafts.keys()]) {
    const [target, id] = key.split('\n');
    if (!gone(target, id)) continue;
    controlDrafts.delete(key);
    clearTimeout(controlDraftTimers.get(key)?.timer);
    controlDraftTimers.delete(key);
    api('control_draft_keep', { target, id }).catch(() => { /* It is asked again on the next Studio. */ });
  }
}

async function recoverControlDrafts() {
  try {
    for (const { target, id, value, from } of (await api('control_draft_list')).controls) controlDrafts.set(controlKey(target, id), { value, from });
  } catch { /* Controls then show their source values. */ }
}

// Only the explicit preview button (or Enter) sends a direction. Keep
// the typed request separate from persisted source and manual controls.
const direction = get('direction-text');
const directionButton = get('direction-review');
let directionRead;

function directionStatus(message = '', failed = false) {
  const status = get('direction-status');
  status.textContent = message;
  status.classList.toggle('error', failed);
  direction.setAttribute('aria-invalid', String(failed));
  if (failed) status.scrollIntoView({ block: 'nearest' });
}

function resetDirection(clear = false) {
  directionRead?.abort();
  directionRead = undefined;
  if (clear) direction.value = '';
  get('direction-count').textContent = direction.value.length + '/512';
  directionButton.disabled = !direction.value.trim() || direction.value.length > 512;
  directionStatus();
}

function directionExample(control) {
  const { kind, value, unit, min, max, step, choices } = control;
  const option = choices?.find(item => item.value !== value);
  if (option && !/[\r\n"'!?;,]/.test(option.label)) return option.label;
  if (kind === 'boolean') return value ? 'off' : 'on';
  if (kind === 'number') {
    const next = value + step <= max ? value + step : value - step >= min ? value - step : min;
    const literal = Number(next.toPrecision(12));
    if (value === literal || literal < min || literal > max || /e/i.test(String(literal))) return;
    return literal + unit;
  }
  if (control.format === 'hex6' || /^#[\da-f]{6}$/i.test(value)) {
    return value.toLowerCase() === '#157566' ? '#aa5536' : '#157566';
  }
  return value === 'Summer' ? '"Winter"' : '"Summer"';
}

function showDirections(controls) {
  resetDirection(true);
  get('direction').hidden = !controls.length;
  const examples = get('direction-examples');
  examples.replaceChildren();
  const available = controls.filter(item => !item.readOnly);
  const presets = available.filter(item => item.choices?.some(choice => choice.value !== item.value));
  const preset = presets.find(item => item.format === 'hex6') ?? presets[0];
  const second = available.find(item => item !== preset && item.kind === 'number' && item.unit) ??
    available.find(item => item !== preset && item.kind === 'number');
  for (const control of new Set([preset, second, ...available])) {
    if (examples.childElementCount === 2) break;
    if (!control) continue;
    const value = directionExample(control);
    const name = [control.label, ...(control.aliases ?? []), control.id.split('#').at(-1)]
      .find(label => label.length <= 28 && /^[\p{L}\p{M}\d_ -]+$/u.test(label));
    if (!value || !name || name.length + value.length > 40) continue;
    const text = 'Set ' + name + ' to ' + value;
    const button = make('button', text);
    button.type = 'button';
    button.addEventListener('click', () => {
      direction.value = text;
      resetDirection();
      direction.focus();
    });
    examples.append(button);
  }
  direction.placeholder = examples.childElementCount ? 'Type a change or pick an example' : 'Set a control to a value';
}

function controlConflict(input, path) {
  if (readDraft(path)) return 'Apply or discard the open source draft for this file first.';
  if (input.revision && [...controlDrafts.keys()].some(key => key.endsWith('\n' + input.id))) {
    return 'Apply or reset the pending value for this control before saving a direction.';
  }
}

async function previewDirection() {
  if (directionButton.disabled || !targetInfo || controlWriting) return;
  stop();
  const info = targetInfo;
  const text = direction.value;
  const index = ++controlRequest;
  const controller = directionRead = new AbortController();
  directionButton.disabled = true;
  const busy = 'Checking the saved control and drawing a preview…';
  directionStatus(busy);
  const current = () => directionRead === controller && text === direction.value &&
    index === controlRequest && info === targetInfo && !get('controls-panel').hidden;
  try {
    const answer = await api('direction_preview', {
      target: info.target, fingerprint: info.fingerprint, request: text,
      frame: info.frames ? Number(frame.value) : 0, ...sampleOptions(),
    }, controller.signal);
    if (!current() || document.querySelector('dialog[open]')) return;
    if (answer.status === 'declined') {
      const hints = new Set(answer.candidates.map(id => info.controls.find(control => control.id === id)?.label)
        .filter(label => label && !answer.reason.includes(label)));
      directionStatus(answer.reason + (hints.size ? ' Check ' + [...hints].join(', ') + '.' : ''), true);
      return;
    }
    const { apply, png, ...details } = answer;
    const control = info.controls.find(item => item.id === apply?.id);
    if (details.status !== 'proposed' || !control || apply.target !== info.target || apply.fingerprint !== info.fingerprint ||
        apply.expectedSha256 !== control.sha256 || details.previousSha256 !== control.sha256 ||
        apply.previewFingerprint !== details.fingerprint || details.id !== apply.id ||
        details.value !== apply.value || details.path !== control.path || details.target !== info.target ||
        !apply.revision || apply.revision !== details.revision || !details.affectedTargets?.includes(info.target) || !png) {
      directionStatus('The project changed. Reload it and review the edit again.', true);
      return;
    }
    directionStatus();
    showControlReview({ input: apply, details, request: text }, control, png);
  } catch (problem) {
    if (current()) directionStatus([problem.code, problem.message].filter(Boolean).join(' · '), true);
  } finally {
    if (directionRead === controller) {
      directionRead = undefined;
      directionButton.disabled = false;
      if (get('direction-status').textContent === busy) directionStatus();
    }
  }
}

// Never let native maxlength silently accept a truncated paste as an edit.
direction.addEventListener('paste', event => {
  const pasted = event.clipboardData?.getData('text/plain');
  if (!pasted || direction.value.length - (direction.selectionEnd - direction.selectionStart) + pasted.length <= 512) return;
  event.preventDefault();
  resetDirection();
  directionButton.disabled = true;
  directionStatus('Use at most 512 characters. The pasted text was left out.', true);
});
direction.addEventListener('input', () => {
  if (controlProposal?.request && controlReview.open && !controlWriting) controlReview.close();
  resetDirection();
});
direction.addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (event.key === 'Escape' && directionRead) resetDirection();
  if (event.key !== 'Enter') return;
  event.preventDefault();
  if (!event.repeat) void previewDirection();
});
get('direction').addEventListener('submit', event => {
  event.preventDefault();
  void previewDirection();
});

function showControls() {
  const container = get('control-fields');
  const controls = targetInfo?.controls ?? [];
  showDirections(controls);
  if (selected && targetInfo) dropControlDrafts((target, id) => target === selected.name && !controls.some(control => control.id === id));
  const fields = controls.map((control, index) => {
    const form = make('form', undefined, 'control-form');
    form.noValidate = true;
    const header = make('div', undefined, 'control-label');
    const input = document.createElement(control.kind === 'string' ? 'textarea' : 'input');
    const label = make('label', control.label);
    input.id = 'control-value-' + index;
    label.htmlFor = input.id;
    header.append(label, make('span', control.unit || control.type, 'path'));
    form.append(header);
    if (control.description) {
      const description = make('p', control.description, 'control-description');
      description.id = 'control-description-' + index;
      input.setAttribute('aria-describedby', description.id);
      form.append(description);
    }
    const row = make('div', undefined, 'control-value');
    row.append(input);
    form.append(row);
    if (control.kind === 'number') {
      input.type = 'number';
      const slider = make('input');
      slider.type = 'range';
      slider.setAttribute('aria-label', `${control.label} slider`);
      for (const field of [input, slider]) {
        Object.assign(field, { min: control.min, max: control.max, step: control.step, value: control.value, disabled: control.readOnly });
      }
      input.addEventListener('input', () => { if (Number.isFinite(input.valueAsNumber)) slider.value = input.value; });
      slider.addEventListener('input', () => { input.value = slider.value; });
      const limits = make('div', undefined, 'control-limits path');
      limits.setAttribute('aria-hidden', 'true');
      limits.append(make('span', control.min + control.unit), make('span', control.max + control.unit));
      form.append(slider, limits);
    } else if (control.kind === 'boolean') {
      input.type = 'checkbox';
      input.checked = control.value;
    } else {
      input.maxLength = 4096;
      input.value = control.value;
    }
    // Keep the string authoritative. A native picker coerces incomplete
    // strings to black, so never pass it a partial or unrelated value.
    const color = /^#[a-f0-9]{6}$/i;
    const picker = control.kind === 'string' && color.test(control.value) ? make('input') : undefined;
    function syncPicker() {
      if (!picker) return;
      picker.hidden = !color.test(input.value);
      if (!picker.hidden) picker.value = input.value;
    }
    if (picker) {
      input.rows = 1;
      row.classList.add('color-control');
      picker.type = 'color';
      picker.disabled = control.readOnly;
      picker.setAttribute('aria-label', 'Pick a color for ' + control.label);
      picker.addEventListener('input', () => { if (color.test(input.value)) input.value = picker.value; });
      input.addEventListener('input', syncPicker);
      row.append(picker);
    }
    // A textarea converts CRLF to LF. Keep the exact preset until the next manual edit.
    let literal = control.value;
    const syncPreset = controlPresets(form, control, value => {
      setValue(value);
      mark(keepControlDraft(selected.name, control, value));
    });
    const setValue = value => {
      literal = value;
      if (control.kind === 'boolean') input.checked = value;
      else for (const field of form.querySelectorAll('input:not([type="color"]), textarea')) field.value = value;
      syncPicker();
      syncPreset?.(value);
    };
    input.disabled = control.readOnly;
    const note = make('p', undefined, 'control-description control-unapplied');
    note.setAttribute('role', 'status');
    const read = () => control.kind === 'number' ? input.valueAsNumber : control.kind === 'boolean' ? input.checked : input.value;
    const reset = make('button', 'Reset', 'plain-button');
    reset.type = 'button';
    reset.setAttribute('aria-label', `Reset ${control.label} to the source value`);
    // Reset sits beside the note it answers; in the row of actions it pushed their names onto two lines.
    const unapplied = make('div', undefined, 'control-unapplied-row');
    unapplied.append(note, reset);
    const mark = kept => {
      unapplied.hidden = !kept;
      reset.hidden = !kept;
      note.textContent = kept ? `Not applied. The source has ${control.kind === 'string' ? JSON.stringify(control.value) : control.value}${control.kind === 'number' ? control.unit : ''}.` : '';
      note.hidden = !kept;
    };
    const kept = selected && !control.readOnly ? controlDrafts.get(controlKey(selected.name, control.id)) : undefined;
    if (kept && kept.from === control.value && typeof kept.value === typeof control.value) {
      setValue(kept.value);
      mark(true);
    } else {
      if (kept) keepControlDraft(selected.name, control);
      syncPicker();
      syncPreset?.(control.value);
      mark(false);
    }
    form.addEventListener('input', event => {
      if (event.target.tagName === 'SELECT') return;
      literal = read();
      syncPreset?.(literal);
      mark(keepControlDraft(selected.name, control, literal));
    });
    form.append(unapplied);
    reset.addEventListener('click', () => {
      setValue(control.value);
      mark(keepControlDraft(selected.name, control));
      input.focus();
    });
    const actions = make('div', undefined, 'control-actions');
    const link = make('button', 'Source ↗', 'plain-button');
    link.type = 'button';
    link.setAttribute('aria-label', 'Go to ' + control.label + ' source');
    link.addEventListener('click', () => void openSource(control.path, control.location));
    const preview = make('button', 'Preview change');
    preview.type = 'submit';
    preview.disabled = control.readOnly;
    actions.append(link, preview);
    form.append(actions);
    form.addEventListener('submit', event => {
      event.preventDefault();
      void previewControl(control, syncPreset ? literal : read(), preview);
    });
    return form;
  });
  container.replaceChildren(...(fields.length ? fields : [make('p', 'This target exposes no controls.', 'muted')]));
  syncControlHistory();
}

function pendingDraft() {
  return controlDrafts.size > 0 || project.files.some(({ path }) => readDraft(path));
}

const openModelDraft = modelDraft({
  api,
  blocked({ path, expectedSha256 }) {
    if (!project.capabilities.applySource) return 'Read-only preview. Start Studio with --allow-write to replace the entry file.';
    if (project.diagnostic) return 'Resolve the project error before replacing the entry file.';
    if (pendingDraft()) return 'Apply or discard pending source and control edits before replacing the entry.';
    if (controlWriting) return 'Finish the pending edit before replacing the entry.';
    if (project.entry !== path || (currentFile?.path === path && currentFile.sha256 !== expectedSha256)) {
      return 'Reload the project and reopen the entry file before replacing it.';
    }
  },
  async saved(change, index) {
    undoControls.push({ ...change, model: true });
    redoControls.length = 0;
    ++lastSourceRequest;
    currentFile = { path: change.path, text: change.patch.after, sha256: change.sha256, base: change.sha256 };
    editor.value = currentFile.text;
    editor.scrollTop = 0;
    sourceControls();
    useTab('split', true);
    useInspector('controls');
    get('open-model-draft').disabled = true;
    await refresh(false, index);
    announce('Model saved. Review the source or make another edit in Controls.');
  },
});

get('open-model-draft').addEventListener('click', () => {
  if (directionRead) resetDirection();
  stop();
  const path = project.entry;
  const expectedSha256 = project.files.find(file => file.path === path)?.sha256 ?? (currentFile?.path === path && currentFile.sha256);
  if (expectedSha256) openModelDraft({ path, expectedSha256 });
});

const openSheet = contactSheet({
  api,
  seek: index => {
    if (activeTab === 'source') {
      useTab('view');
      nav();
    }
    get('viewport').focus();
    void showFrame(index);
  },
  reveal: location => void openSource(location.file, location),
});

function sheetButtons() {
  const supported = targetInfo?.type === 'Video' || targetInfo?.type === 'Mesh';
  get('open-sheet').hidden = !supported;
  get('draft-sheet').hidden = !supported || !currentFile || editor.readOnly || editorMatchesSource();
  get('control-sheet').hidden = !supported;
}

function reviewTarget(mode) {
  if (directionRead) resetDirection();
  if (!targetInfo || get('open-sheet').hidden) return;
  stop();
  controlRequest++;
  let draft;
  const proposal = mode === 'control';
  if (proposal) {
    if (!controlProposal || controlWriting) return;
    const { details, input } = controlProposal;
    draft = {
      label: `Proposed control · ${details.path}:${details.location.line}`,
      fingerprint: details.fingerprint,
      async read(signal) {
        const { text, sha256 } = await api('source', { path: details.path }, signal);
        if (sha256 !== input.expectedSha256) throw { code: 'RG411', message: 'The source changed. Reopen the control preview.' };
        return { mode: 'file', path: details.path, expectedSha256: sha256, text: patchedText(text, details.patch) };
      },
    };
  } else if (!get('draft-sheet').hidden) {
    const file = currentFile;
    const text = editor.value;
    const info = targetInfo;
    draft = {
      label: `Draft · ${file.path}`,
      read: () => ({ mode: 'file', path: file.path, text, expectedSha256: file.base }),
    };
    if (project.capabilities.applySource) draft.apply = previewFingerprint => {
      if (currentFile !== file || editor.value !== text || targetInfo !== info) {
        announce('The selection changed. Review the current draft again.', { code: 'RG411' });
        return;
      }
      void applySource(true, { target: info.target, previewFingerprint });
    };
  }
  openSheet({ info: targetInfo, currentFrame: Number(frame.value), subject: chosenNodes.get(targetInfo.target),
    draft, proposal, startOnDraft: mode !== 'saved' });
}

async function previewControl(control, value, button) {
  if (directionRead) resetDirection();
  if (typeof value === 'number' && !Number.isFinite(value)) {
    announce('Enter a number before previewing.', { code: 'RG429', location: control.location });
    return;
  }
  const request = ++controlRequest;
  const input = { target: selected.name, id: control.id, value, expectedSha256: control.sha256, fingerprint: targetInfo.fingerprint };
  stop();
  button.disabled = true;
  try {
    const { png, ...details } = await api('control_preview', { ...input, ...sampleOptions(), frame: targetInfo.frames ? Number(frame.value) : 0 });
    if (get('model-draft').open || request !== controlRequest || selected?.name !== input.target || targetInfo?.fingerprint !== input.fingerprint) return;
    showControlReview({ input, details }, control, png);
  } catch (problem) {
    if (request === controlRequest) error(problem);
  } finally {
    button.disabled = false;
  }
}

function showControlReview(proposal, control, png) {
  const { input, details, request } = proposal;
  controlProposal = proposal;
  get('direction-proposal').hidden = !request;
  get('direction-request').textContent = request ?? '';
  get('direction-targets').replaceChildren(...(request ? details.affectedTargets.map(name => make('li', name)) : []));
  if (request) controlReview.setAttribute('aria-describedby', 'direction-proposal');
  else controlReview.removeAttribute('aria-describedby');
  get('control-review-title').textContent = control.label;
  get('control-review-location').textContent = `${details.path}:${details.location.line}`;
  const column = details.location.column - 1;
  for (const [id, sign, text, literal] of [
    ['control-before', '−', details.patch.previousLine, details.patch.before],
    ['control-after', '+', details.patch.nextLine, details.patch.after],
  ]) get(id).replaceChildren(`${sign} ${text.slice(0, column)}`,
    make('mark', literal), text.slice(column + literal.length));
  get('control-review-figure').hidden = !png;
  if (png) {
    const image = get('control-review-picture');
    const bytes = Uint8Array.from(atob(png), character => character.charCodeAt(0));
    controlPicture = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    image.src = controlPicture;
    image.alt = `Proposed ${title(input.target)} preview`;
    const caption = targetInfo.frames ? `Frame ${details.picture.frame} · ${formatTimecode(details.picture.time)}` : 'Initial view';
    get('control-review-caption').textContent = request ? input.target + ' · ' + caption : caption;
  }
  const conflict = request && project.capabilities.applySource && controlConflict(input, details.path);
  const unchanged = details.patch.before === details.patch.after;
  const apply = get('control-apply');
  const canSave = project.capabilities.applySource && !conflict && !unchanged;
  reviewStatus(conflict || (unchanged ? 'Value is unchanged.' :
    project.capabilities.applySource ? 'Ready to apply' : 'Read-only preview'), Boolean(conflict));
  apply.hidden = !project.capabilities.applySource;
  apply.disabled = !canSave || Boolean(request);
  controlReview.showModal();
  controlReview.scrollTop = 0;
  if (request) {
    get('control-review-picture').decode().then(() => {
      if (proposal === controlProposal && controlReview.open) apply.disabled = !canSave;
    }, () => {
      if (proposal === controlProposal) reviewStatus('Could not show the preview. Close it and try again.', true);
    });
  }
}

function reviewStatus(message, failed = false) {
  const status = get('control-review-status');
  status.textContent = message;
  status.classList.toggle('error', failed);
}

function patchedText(text, { offset, before, after }, reverse = false) {
  const from = reverse ? after : before;
  const to = reverse ? before : after;
  if (text.slice(offset, offset + from.length) !== from) {
    throw { code: 'RG411', message: 'The source changed since this control edit.' };
  }
  return text.slice(0, offset) + to + text.slice(offset + from.length);
}

function updateSourceAfterControl(change, reverse = false) {
  const expected = reverse ? change.sha256 : change.previousSha256;
  const revision = reverse ? change.previousSha256 : change.sha256;
  if (currentFile?.path !== change.path || currentFile.sha256 !== expected || readDraft(change.path)) return;
  const text = patchedText(currentFile.text, change.patch, reverse);
  currentFile = { ...currentFile, text, sha256: revision, base: revision, stale: false };
  editor.value = text;
  sourceControls();
}

async function applyControl() {
  if (!controlProposal || controlWriting || !controlReview.open || get('control-apply').disabled) return;
  const { input, details, request } = controlProposal;
  const conflict = controlConflict(input, details.path);
  if (conflict || (request && (direction.value !== request || input.target !== selected?.name ||
      input.fingerprint !== targetInfo?.fingerprint))) {
    reviewStatus(conflict || 'The direction changed. Review the current edit again.', true);
    if (request) get('control-apply').disabled = true;
    return;
  }
  controlWriting = true;
  get('control-apply').disabled = true;
  get('control-close').disabled = true;
  try {
    const change = await api('control_apply', input);
    if (change.applied) {
      undoControls.push(change);
      redoControls.length = 0;
      updateSourceAfterControl(change);
      // A saved value ceases to be a draft even if a slow or failed
      // reinspection prevents the new control panel from opening.
      const kept = controlDrafts.get(controlKey(input.target, input.id));
      if (kept?.value === input.value) keepControlDraft(input.target, input);
    }
    controlReview.close();
    await refresh(false);
    announce('Control edit applied');
  } catch (problem) {
    reviewStatus([problem.code, problem.message].filter(Boolean).join(' · '), true);
    get('control-apply').disabled = Boolean(request);
  } finally {
    get('control-close').disabled = false;
    controlWriting = false;
    syncControlHistory();
  }
}

async function controlHistory(reverse) {
  const history = reverse ? undoControls : redoControls;
  const change = history.at(-1);
  if (!change || controlWriting) return;
  resetDirection();
  controlWriting = true;
  syncControlHistory();
  try {
    if (change.model && (pendingDraft() || change.path !== project.entry)) {
      throw { code: 'RG411', message: 'Undo or redo a model in its original project with no pending edits.' };
    }
    if (readDraft(change.path)) throw { code: 'RG411', message: 'Apply or discard the open source draft for this file first.' };
    const { text, sha256 } = await api('source', { path: change.path });
    if (sha256 !== (reverse ? change.sha256 : change.previousSha256)) throw { code: 'RG411', message: 'The source changed since this edit.' };
    const input = { path: change.path, text: patchedText(text, change.patch, reverse), expectedSha256: sha256 };
    if (change.model) await api('brief_history', { ...input, historyToken: change.historyToken });
    else await api('edit_apply', input);
    history.pop();
    (reverse ? redoControls : undoControls).push(change);
    updateSourceAfterControl(change, reverse);
    await refresh(false);
    announce((change.model ? 'Model edit' : 'Control edit') + (reverse ? ' undone' : ' redone'));
  } catch (problem) {
    error(problem);
  } finally {
    controlWriting = false;
    syncControlHistory();
  }
}

function drawRuler() {
  const scale = get('track-scale');
  scale.replaceChildren();
  const duration = number(targetInfo?.duration);
  const content = get('timeline-content');
  if (!Number.isFinite(duration) || duration <= 0) {
    content.style.removeProperty('--time-grid-step');
    return;
  }
  const zoom = Number(get('timeline-zoom').value);
  const width = Math.max(180, get('timeline-scroll').clientWidth * zoom);
  const minimum = duration / Math.max(2, Math.floor(width / 88));
  const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find(value => value >= minimum) ?? Math.ceil(minimum);
  content.style.setProperty('--time-grid-step', (100 * step / duration) + '%');
  const mark = (time, minor, last = false) => {
    const node = make('span', minor ? '' : `${Number(time.toFixed(3))} s`, 'ruler-mark');
    if (minor) node.classList.add('minor');
    if (last) node.classList.add('last');
    node.style.left = (100 * time / duration) + '%';
    node.setAttribute('aria-hidden', 'true');
    scale.append(node);
    return node;
  };
  let lastMajor;
  for (let index = 0; index * step / 4 < duration; index++) {
    const time = index * step / 4;
    const minor = index % 4 !== 0;
    const tick = mark(time, minor);
    if (!minor && index !== 0) lastMajor = tick;
  }
  const end = mark(duration, false, true);
  if (lastMajor && lastMajor.getBoundingClientRect().right + 6 > end.getBoundingClientRect().left) {
    lastMajor.classList.add('minor');
    lastMajor.textContent = '';
  }
}

function timeline() {
  const enabled = Boolean(targetInfo?.frames);
  for (const id of ['frame', 'scrub', 'play', 'previous', 'next', 'timeline-zoom']) get(id).disabled = !enabled;
  for (const control of [frame, scrub]) control.max = enabled ? targetInfo.frames - 1 : 0;
  get('frame-total').textContent = enabled ? `/ ${targetInfo.frames - 1}` : '';
  get('timeline-meta').textContent = enabled ? `${targetInfo.frames} frames · ${targetInfo.fps} fps` : '';
  get('playhead').hidden = !enabled;
  get('waveform').hidden = true;
  get('audio-label').hidden = true;
  audioMute.hidden = !targetInfo?.playbackAudio?.samples;
  audioMute.disabled = !AudioContext;
  const track = get('track');
  const scroller = get('timeline-scroll');
  const overlayTracks = get('overlay-tracks');
  const overlayLabels = get('overlay-labels');
  overlayTracks.replaceChildren();
  overlayLabels.replaceChildren();
  overlayTracks.hidden = !targetInfo?.overlays?.length;
  get('timeline-content').style.width = (enabled ? Number(get('timeline-zoom').value) * 100 : 100) + '%';
  scroller.scrollLeft = 0;
  drawRuler();
  pictureClips = [];
  activeClip = -1;
  get('cut-nav').hidden = !enabled;
  if (!enabled) {
    track.replaceChildren(make('span', selected?.type === 'Video' ? 'Waiting for inputs' : 'Select a video target', 'muted'));
    return;
  }
  const duration = number(targetInfo.duration);
  pictureClips = targetInfo.segments.map(segment => {
    const button = make('button');
    button.type = 'button';
    const camera = { perspective: 'Perspective', orthographic: 'Orthographic' }[segment.projection];
    const strip = make('span', undefined, 'clip-strip');
    strip.setAttribute('aria-hidden', 'true');
    const name = segment.caption || camera || segmentNames[segment.kind] || segment.kind;
    const start = firstFrameAt(segment.start, targetInfo.fps);
    const end = firstFrameAt(segment.end, targetInfo.fps);
    button.append(strip, make('span', name, 'clip-title'));
    button.setAttribute('aria-current', 'false');
    button.dataset.kind = segment.kind;
    button.title = `${segmentNames[segment.kind] || segment.kind} · ${segment.start}–${segment.end} s`;
    button.style.left = (100 * number(segment.start) / duration) + '%';
    button.style.width = (100 * (number(segment.end) - number(segment.start)) / duration) + '%';
    button.addEventListener('click', () => {
      stop();
      void showFrame(start);
    });
    return { button, name, start, end };
  });
  track.replaceChildren(...pictureClips.map(clip => clip.button));
  const lanes = [];
  for (const layer of (targetInfo.overlays ?? []).toSorted((a, b) => number(a.start) - number(b.start))) {
    const start = number(layer.start);
    const end = number(layer.end);
    const fade = number(layer.fade) > 0;
    const kind = fade ? 'fade' : layer.kinds[0];
    const label = fade ? 'Mix' : kind === 'label' ? 'Text' : kind === 'scene3d' ? 'Scene' : 'Overlay';
    let lane = lanes.find(row => row.end <= start);
    if (!lane) {
      lane = { element: make('div', undefined, 'overlay-lane'), label: make('span', label) };
      lanes.push(lane);
      overlayTracks.append(lane.element);
      overlayLabels.append(lane.label);
    } else if (lane.label.textContent !== label) {
      lane.label.textContent = 'Overlay';
    }
    lane.end = end;
    const base = fade ? 'Dissolve' : layer.kinds.map(kind => segmentNames[kind] ?? kind).join(', ');
    const text = layer.mask ? base + ' · ' + maskNames[layer.mask.kind] : base;
    const clip = make('button', text);
    clip.type = 'button';
    clip.dataset.kind = kind ?? '';
    clip.style.left = (start / duration * 100) + '%';
    clip.style.width = ((end - start) / duration * 100) + '%';
    clip.title = `${text} · ${layer.start}–${layer.end} s`;
    clip.addEventListener('click', () => {
      stop();
      void showFrame(firstFrameAt(layer.start, targetInfo.fps));
    });
    lane.element.append(clip);
  }
}

function releaseFilmstrip() {
  filmstripRequest?.abort();
  filmstripRequest = undefined;
  for (const url of filmstripUrls.splice(0)) URL.revokeObjectURL(url);
}

async function filmstrip(sequence, info) {
  const controller = new AbortController();
  filmstripRequest = controller;
  const clips = Array.from(get('track').children).slice(0, 10);
  const trackWidth = get('timeline-scroll').clientWidth;
  const duration = number(info.duration);
  const fps = number(info.fps);
  let extra = 16 - clips.length;
  await Promise.all(clips.map(async (clip, index) => {
    const segment = info.segments[index];
    const start = number(segment.start);
    const length = number(segment.end) - start;
    const slots = Math.min(extra + 1, 4, Math.max(1, Math.floor(trackWidth * length / duration / 95)));
    const frames = new Set(Array.from({ length: slots }, (_, slot) =>
      Math.min(info.frames - 1, Math.floor((start + length * (slot + 0.5) / slots) * fps))));
    extra -= frames.size - 1;
    const images = await Promise.all(Array.from(frames, async index => {
      try {
        const response = await api('preview', {
          target: info.target, frame: index, quality: 'layout', width: 144, height: 81, fingerprint: info.fingerprint,
        }, controller.signal);
        if (sequence !== lastTargetRequest || controller.signal.aborted) return;
        const image = make('img', undefined, 'clip-thumb');
        image.alt = '';
        image.decoding = 'async';
        image.src = URL.createObjectURL(response.image);
        filmstripUrls.push(image.src);
        return image;
      } catch { /* Keep the clip label usable when a thumbnail is unavailable. */ }
    }));
    if (!controller.signal.aborted) clip.querySelector('.clip-strip').replaceChildren(...images.filter(Boolean));
  }));
}

async function waveform(sequence, info) {
  try {
    const data = await api('waveform', { target: info.target, fingerprint: info.fingerprint });
    if (sequence !== lastTargetRequest || !data.peaks.some(pair => pair.some(peak => peak > 0))) return;
    const canvas = get('audio-peaks');
    const context = canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = getComputedStyle(canvas).getPropertyValue('--audio').trim();
    const step = canvas.width / data.peaks.length * number(data.duration) / number(targetInfo.duration);
    for (const [index, [left, right]] of data.peaks.entries()) {
      const x = index * step;
      context.fillRect(x, 15 - left * 14, Math.max(1, step - 1), left * 14);
      context.fillRect(x, 16, Math.max(1, step - 1), right * 14);
    }
    get('waveform-label').textContent = number(data.duration) < number(targetInfo.duration) ?
      'Stereo mix · first 30 s' : 'Stereo mix';
    get('waveform').hidden = false;
    get('audio-label').hidden = false;
  } catch { /* Picture preview and jobs remain available when the waveform request fails. */ }
}

function transport(index) {
  const time = number(targetInfo.fps) > 0 ? index / number(targetInfo.fps) : 0;
  const timecode = frameTimecode(index, targetInfo.fps);
  for (const control of [frame, scrub]) control.value = index;
  get('preview-time').textContent = timecode;
  scrub.setAttribute('aria-valuetext', `Frame ${index}, ${timecode}`);
  const position = time / number(targetInfo.duration);
  get('playhead').style.left = (100 * position) + '%';
  const active = pictureClips.findIndex(clip => index >= clip.start && index < clip.end);
  if (active !== activeClip) {
    pictureClips[activeClip]?.button.setAttribute('aria-current', 'false');
    activeClip = active;
    const clip = pictureClips[activeClip];
    clip?.button.setAttribute('aria-current', 'true');
    get('cut-index').textContent = clip ? `Clip ${activeClip + 1} / ${pictureClips.length}` : '';
    get('cut-name').textContent = get('cut-name').title = clip?.name ?? '';
  }
  get('previous-cut').disabled = !pictureClips.some(clip => clip.start < index);
  get('next-cut').disabled = !pictureClips.some(clip => clip.start > index && clip.start < targetInfo.frames);
  const scroller = get('timeline-scroll');
  const marker = position * scroller.scrollWidth;
  if (scroller.clientWidth && (marker < scroller.scrollLeft || marker >= scroller.scrollLeft + scroller.clientWidth)) {
    scroller.scrollLeft = marker - scroller.clientWidth / 2;
  }
}

function jumpCut(direction) {
  if (!targetInfo?.frames) return;
  const index = Number(frame.value);
  const cut = direction < 0 ? pictureClips.findLast(clip => clip.start < index) :
    pictureClips.find(clip => clip.start > index && clip.start < targetInfo.frames);
  if (!cut) return;
  stop();
  void showFrame(cut.start);
}

function cutShortcut(event) {
  if (!targetInfo?.frames || event.ctrlKey || event.metaKey || event.altKey ||
      (event.key !== '[' && event.key !== ']') || event.target.closest('select, input')) return;
  event.preventDefault();
  jumpCut(event.key === '[' ? -1 : 1);
}

function setMonitorPicture(response, alt, width = 768, height = 432) {
  const picture = get('picture');
  if (pictureUrl) URL.revokeObjectURL(pictureUrl);
  pictureUrl = URL.createObjectURL(response.image);
  picture.src = pictureUrl;
  picture.alt = alt;
  picture.hidden = false;
  get('view-empty').hidden = true;
  get('preview-time').textContent = formatTimecode(response.time);
  get('monitor-size').textContent = `${width} × ${height}`;
  get('monitor-size').hidden = false;
  get('guides').disabled = false;
  get('guides-layer').hidden = get('guides').getAttribute('aria-pressed') !== 'true';
}

// Keep failures visible in the monitor. Background previews must also
// leave the editor's recovery actions and any newer messages in place.
function previewError(problem, quiet) {
  if (problem.name === 'AbortError') return;
  // A rejected seek must not leave a picture from another frame under the new timecode.
  get('picture').hidden = get('guides-layer').hidden = get('monitor-size').hidden = true;
  get('guides').disabled = true;
  get('monitor-mode').textContent = '';
  get('view-empty').hidden = false;
  get('view-empty').querySelector('p').textContent = problem.code ? problem.code + ' · ' + problem.message : problem.message;
  if (!quiet) error(problem);
}

async function showFrame(requested, quiet = false) {
  if (directionRead) resetDirection();
  const checking = statusVersion;
  if (!targetInfo?.frames) return;
  const index = Math.min(targetInfo.frames - 1, Math.max(0, Math.trunc(Number(requested) || 0)));
  const selectedName = selected.name;
  transport(index);
  frameRequest?.abort();
  const controller = new AbortController();
  frameRequest = controller;
  try {
    const { quality } = sampleOptions();
    const width = quality === 'draft' ? 256 : quality === 'authored' ? 320 : quality === 'layout' ? 480 : 768;
    const height = width * 9 / 16;
    const response = await api('preview', {
      target: selectedName, frame: index, width, height, quality, fingerprint: targetInfo.fingerprint,
    }, controller.signal);
    if (frameRequest !== controller || selected?.name !== selectedName) return;
    setMonitorPicture(response, `${selectedName}, frame ${index}`, width, height);
    const clip = clipDetails(number(response.time));
    const { segment } = clip;
    const projection = response.sourceImage === null ?
      (segment?.projection ? title(segment.projection) : segmentNames[segment?.kind] ?? 'Timeline') :
      `Image sequence · #${response.sourceImage}`;
    get('monitor-mode').textContent = response.quality ? `${previewQuality.selectedOptions[0].textContent} · ${projection}` : projection;
    if (detailsFrameKey !== clip.key) {
      showInspector(clip);
    } else {
      placeScene(Number(frame.value));
      void placeCamera?.(Number(frame.value));
    }
  } catch (problem) {
    if (frameRequest !== controller || selected?.name !== selectedName) return;
    if (problem.name !== 'AbortError') stop();
    previewError(problem, quiet || checking !== statusVersion);
  }
}

function clearFrame() {
  get('sheet').close();
  sheetButtons();
  frameRequest?.abort();
  frameRequest = undefined;
  releaseFilmstrip();
  const picture = get('picture');
  picture.hidden = true;
  picture.removeAttribute('src');
  if (pictureUrl) URL.revokeObjectURL(pictureUrl);
  pictureUrl = undefined;
  get('view-empty').hidden = false;
  get('view-empty').querySelector('p').textContent = selected?.type === 'Video' ?
    'Checking the selected video…' : selected ? 'Preparing a target preview…' : 'Choose a target to preview its output.';
  get('guides').disabled = true;
  get('guides-layer').hidden = true;
  previewQuality.hidden = true;
  get('monitor-size').hidden = true;
  get('monitor-mode').textContent = '';
  get('monitor-title').textContent = selected ? title(selected.name) : 'Preview';
  const kind = get('monitor-kind');
  kind.textContent = kinds[selected?.type] ?? selected?.type ?? '';
  kind.hidden = !selected;
  kind.dataset.kind = selected?.type ?? '';
  if (!selected) get('active-path').textContent = get('active-path').title = '';
  get('preview-time').textContent = '00:00.000';
}

async function selectTarget(target, { view = false, preserve = false, quiet = false } = {}) {
  const sequence = ++lastTargetRequest;
  const checking = statusVersion;
  const index = preserve && selected?.name === target.name ? Number(frame.value) : 0;
  selected = target;
  targetInfo = undefined;
  detailsFrameKey = undefined;
  stop();
  clearFrame();
  const path = get('active-path');
  path.textContent = target.path;
  path.title = target.path;
  if (view) {
    if (activeTab !== 'split') useTab('view');
    useInspector('details');
  }
  nav();
  timeline();
  showInspector();
  void updateDelivery();
  showBindings();
  showControls();
  try {
    const info = await api('inspect', { target: target.name });
    if (sequence !== lastTargetRequest) return;
    targetInfo = info;
    sheetButtons();
    if (info.type === 'Video') {
      frame.value = Math.min(info.frames - 1, Math.max(0, Math.trunc(index) || 0));
      if (!preserve) previewQuality.value = 'layout';
      previewQuality.hidden = !sampledFilm(info);
      deliveryChoices(info);
    }
    showInspector();
    void updateDelivery();
    showBindings();
    showControls();
    timeline();
    // A slow preview can finish after an edit, a discard or a queued job.
    const background = quiet || checking !== statusVersion;
    if (!background) announce(info.type === 'Video' ? 'Timeline checked' : `${info.type} target checked`);
    if (info.frames) {
      await showFrame(index, background);
      if (sequence === lastTargetRequest) {
        if (info.playbackAudio?.samples) void waveform(sequence, info);
        void filmstrip(sequence, info);
      }
    } else {
      const controller = new AbortController();
      frameRequest = controller;
      const response = await api('picture', { target: target.name, width: 768, height: 432 }, controller.signal);
      if (sequence !== lastTargetRequest || controller.signal.aborted) return;
      setMonitorPicture(response, `${target.name}, initial view`);
      get('monitor-mode').textContent = info.type === 'Game' ? 'Initial state' : 'Asset view';
    }
  } catch (problem) {
    if (sequence !== lastTargetRequest) return;
    previewError(problem, quiet || checking !== statusVersion);
  }
}

function stop() {
  playing = false;
  reachedPlaybackEnd = false;
  playGeneration++;
  playingAudio?.stop();
  playingAudio = undefined;
  get('play').dataset.playing = 'false';
  get('play').setAttribute('aria-label', 'Play');
  get('play-label').textContent = 'Play';
}

async function play() {
  if (playing) { stop(); return; }
  if (!targetInfo?.frames) return;
  playing = true;
  get('play').dataset.playing = 'true';
  get('play').setAttribute('aria-label', 'Pause');
  get('play-label').textContent = 'Pause';
  const generation = ++playGeneration;
  const { target, fingerprint, fps: rate, frames, duration, playbackAudio } = targetInfo;
  const fps = number(rate);
  const last = frames - 1;
  const initial = reachedPlaybackEnd ? 0 : Number(frame.value);
  reachedPlaybackEnd = false;
  if (AudioContext && playbackAudio?.samples) {
    const { rate: sampleRate, samples } = playbackAudio;
    const first = samplesAtFrame(initial, rate, sampleRate);
    if (first < samples) {
      try {
        get('play-label').textContent = 'Buffering';
        audioContext ??= new AudioContext();
        const audio = previewAudio(audioContext, {
          first, total: samples, rate: sampleRate,
          read: (range, signal) => api('audio_preview', { target, fingerprint, ...range }, signal),
          onError(problem) {
            if (playGeneration !== generation) return;
            stop();
            error(problem);
          },
        });
        playingAudio = audio;
        audio.mute(audioMute.getAttribute('aria-pressed') === 'true');
        if (!await audio.start() || playGeneration !== generation) return;
        get('play-label').textContent = 'Pause';
      } catch (problem) {
        if (playGeneration !== generation) return;
        stop();
        error(problem);
        return;
      }
    }
  }
  const origin = performance.now();
  let previous = -1;
  while (playing && playGeneration === generation) {
    const sample = playingAudio?.sample();
    const elapsed = (performance.now() - origin) / 1000;
    const index = sample === undefined ? Math.min(last, initial + Math.floor(elapsed * fps)) :
      Math.min(last, Math.max(initial, frameAtSample(sample, rate, playbackAudio.rate)));
    const playingLabel = playingAudio?.buffering() ? 'Buffering' : 'Pause';
    if (get('play-label').textContent !== playingLabel) get('play-label').textContent = playingLabel;
    const ended = sample === undefined ? initial / fps + elapsed >= number(duration) : sample >= playbackAudio.samples;
    if (index !== previous) {
      previous = index;
      await showFrame(index);
    }
    if (ended && playGeneration === generation) {
      stop();
      reachedPlaybackEnd = true;
    }
    await new Promise(resolve => setTimeout(resolve, 32));
  }
}

async function refreshJobs() {
  if (!project?.capabilities.runJobs) return;
  clearTimeout(jobsTimer);
  try {
    const { jobs } = await api('job_list', { limit: 8 });
    const active = jobs.filter(job => activeJobs.has(job.status)).length;
    get('job-count').hidden = active === 0;
    get('job-count').textContent = active;
    const details = await Promise.all(jobs.filter(job => !activeJobs.has(job.status) &&
      !jobDetails.has(job.id)).map(job => api('job_status', { id: job.id })));
    for (const job of details) jobDetails.set(job.id, job);
    jobDetails = new Map(jobs.filter(job => jobDetails.has(job.id)).map(job => [job.id, jobDetails.get(job.id)]));
    const focused = document.activeElement?.dataset.jobAction;
    let jobFocus;
    get('jobs').replaceChildren(...(jobs.length ? jobs.map(job => {
      const li = make('li');
      const row = make('div', undefined, 'job-row');
      const badge = make('span', job.status, 'job-state');
      badge.dataset.status = job.status;
      row.append(make('strong', job.target ? job.kind + ' · ' + job.target : job.kind), badge);
      li.append(row);
      if (job.diagnostic) li.append(make('span', job.diagnostic.message, 'job-file'));
      const detail = jobDetails.get(job.id);
      const files = detail?.files ?? [];
      const heard = detail?.result?.meters?.master;
      if (heard?.loudnessLufs != null) {
        const set = detail.result.meters.loudness;
        const change = !set || set.measuredLufs === null ? '' : ' (' + (set.gainDb >= 0 ? 'raised ' : 'lowered ') + Math.abs(set.gainDb).toFixed(1) + ' dB'
          + (set.limiterDb ? ', peaks limited by up to ' + set.limiterDb.toFixed(1) + ' dB' : '')
          + (set.limited ? ', short of ' + set.targetLufs + ' LUFS' : '') + ')';
        li.append(make('span', 'Sound ' + heard.loudnessLufs.toFixed(1) + ' LUFS, peak '
          + Math.max(...heard.peakDbfs.filter(value => value !== null)).toFixed(1) + ' dBFS' + change, 'job-file'));
      }
      const stems = new Set(Object.values(detail?.result?.stems ?? {}));
      for (const [index, file] of files.entries()) {
        if (index < 3 || stems.has(file.path)) li.append(make('code', file.path, 'job-file'));
      }
      const action = job.resumable ? 'resume' : activeJobs.has(job.status) && job.status !== 'cancelling' ? 'cancel' : undefined;
      if (action) {
        const label = action === 'cancel' ? 'Cancel' : job.status === 'interrupted' ? 'Resume' : 'Retry';
        const button = make('button', label);
        button.type = 'button';
        button.dataset.jobAction = action + ':' + job.id;
        if (button.dataset.jobAction === focused) jobFocus = button;
        button.addEventListener('click', async () => {
          button.disabled = true;
          try {
            await api('job_' + action, { id: job.id });
            if (action === 'resume') announce('New attempt queued');
            void refreshJobs();
          } catch (problem) {
            button.disabled = false;
            error(problem);
          }
        });
        li.append(button);
      }
      return li;
    }) : [make('li', 'No jobs yet.', 'muted')]));
    jobFocus?.focus({ preventScroll: true });
    jobsTimer = setTimeout(refreshJobs, jobs.some(job => activeJobs.has(job.status)) ? 400 : 2500);
  } catch (problem) { error(problem); }
}

async function launchJob(kind) {
  if (!selected || actionPending) return;
  actionPending = true;
  const operation = { kind, target: selected.name };
  if (kind === 'capture' && targetInfo?.stage && get('capture-profile').value === 'compact') operation.compact = true;
  if (kind === 'capture' && !get('script-field').hidden && (targetInfo?.grid || targetInfo?.stage || get('script').value.trim())) operation.input = get('script').value.trim();
  if (kind === 'render') Object.assign(operation, deliverySettings(), !get('loudness-field').hidden && get('loudness').value && { loudness: Number(get('loudness').value) });
  try {
    await api('job_start', operation);
    announce(`${kind[0].toUpperCase()}${kind.slice(1)} queued`);
    useInspector('jobs', true);
    void refreshJobs();
  } catch (problem) {
    error(problem);
  } finally {
    actionPending = false;
  }
}

const traceWindow = 256;
const traced = value => value === undefined ? '(absent)' : JSON.stringify(value);
let tracePicture;
let tracePictureRequest = 0;
// The tick the picture shows, the last tick of the script and the script itself, for stepping from the keyboard.
let traceAt = { tick: 0, total: 0, input: {} };
// The tick last asked for, which a held arrow key moves on from before its picture has come.
let traceWanted = 0;
// The ticks the list shows now.
let tracePage = { first: 1, last: 0, failed: false };
// Draws the game, with its HUD over it, as it stands once `tick` ticks of the script have been played.
async function showTracePicture(tick, input, follow = false) {
  const version = ++tracePictureRequest;
  traceWanted = tick;
  const caption = get('trace-picture-caption');
  try {
    const { png, hud, readout, total, width, height } = await api('trace_picture', { target: selected.name, ...input, tick, width: 640, height: 360 });
    if (version !== tracePictureRequest) return;
    if (tracePicture) URL.revokeObjectURL(tracePicture);
    tracePicture = URL.createObjectURL(new Blob([Uint8Array.from(atob(png), letter => letter.charCodeAt(0))], { type: 'image/png' }));
    traceAt = { tick, total, input };
    const picture = get('trace-picture');
    picture.src = tracePicture;
    picture.alt = tick ? `${selected.name} after tick ${tick}` : `${selected.name} at the start`;
    picture.dataset.tick = String(tick);
    get('trace-frame').style.aspectRatio = `${width} / ${height}`;
    // HUD places and sizes are fractions of the view, and a text size is in pixels of a 360-pixel-high view, as the built game draws it.
    get('trace-hud').replaceChildren(...hud.map(item => {
      const part = make('span', item.kind === 'text' ? item.text : undefined, `hud-${item.kind}`);
      part.style.left = `${item.x * 100}%`;
      part.style.top = `${item.y * 100}%`;
      if (item.kind === 'text') {
        part.style.color = item.color;
        part.style.fontSize = `${item.size / 3.6}cqh`;
        part.style.translate = { left: '0', center: '-50%', right: '-100%' }[item.align];
      } else {
        part.style.width = `${item.width * 100}%`;
        part.style.height = `${item.height * 100}%`;
        part.style.background = `linear-gradient(to right, ${item.color} ${item.fill * 100}%, ${item.back} 0)`;
      }
      return part;
    }));
    caption.textContent = (tick ? `After tick ${tick} of ${total}` : `At the start, before tick 1 of ${total}`) + (readout
      ? ` · ${readout.finished ? 'finished in ' : ''}${readout.seconds.toFixed(2)} s · gate ${readout.gate} of ${readout.gates} · ${readout.metersPerSecond.toFixed(1)} m/s` : '');
    get('trace-back').disabled = tick <= 0;
    get('trace-forward').disabled = tick >= total;
    // Stepping past the listed ticks turns the list to the page that tells the shown one.
    const { first, last, failed } = tracePage;
    if (follow && tick > 0 && !failed && (tick < first || tick > last)) void showTrace(Math.floor((tick - 1) / traceWindow) * traceWindow + 1, tick);
    else markTraceTick(tick);
  } catch (problem) {
    if (version !== tracePictureRequest) return;
    traceWanted = traceAt.tick;
    caption.textContent = `No picture for tick ${tick}: ${problem.message}`;
  }
}
// The entry that tells this tick is marked, when this page lists it.
function markTraceTick(tick) {
  for (const button of get('trace-ticks').querySelectorAll('.tick-look')) {
    const here = Number(button.dataset.first) <= tick && tick <= Number(button.dataset.last);
    button.setAttribute('aria-pressed', String(here));
    if (here) button.closest('li').scrollIntoView({ block: 'nearest' });
  }
}
function stepTracePicture(by) {
  const tick = Math.min(traceAt.total, Math.max(0, traceWanted + by));
  if (tick !== traceWanted) void showTracePicture(tick, traceAt.input, true);
}

// Lists the ticks from `first`. `shown` is the tick the picture already shows, when stepping brought the list here.
async function showTrace(first = 1, shown) {
  if (!selected || actionPending) return;
  actionPending = true;
  try {
    const input = { ...(!get('script-field').hidden && (get('script').dataset.rally !== 'true' || get('script').value.trim()) && { input: get('script').value.trim() }) };
    const { target, total, last, ticks, failed, timing } = await api('trace', { target: selected.name, ...input, first });
    const rows = [];
    let quiet = [];
    const flush = () => {
      if (quiet.length) {
        const row = make('li', undefined, 'quiet');
        row.append(look(quiet[0], quiet.at(-1), quiet.length === 1 ? `Tick ${quiet[0]}` : `Ticks ${quiet[0]} to ${quiet.at(-1)}`), ': no change');
        rows.push(row);
      }
      quiet = [];
    };
    // A tick's name is a button that shows the game after it; a run of ticks shows the game after its last.
    function look(from, tick, label) {
      const button = make('button', label, 'tick-look');
      button.type = 'button';
      button.title = `Show the game after tick ${tick}`;
      button.dataset.first = String(from);
      button.dataset.last = String(tick);
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => void showTracePicture(tick, input));
      return button;
    }
    const held = (keys, axes) => (keys.length ? 'keys ' + keys.join(' ') : 'no keys') + (axes ? ' · axes ' + axes.join(' ') : '');
    const head = (tick, keys, through, axes) => {
      const row = make('li');
      row.append(look(tick, through ?? tick, through ? `Ticks ${tick} to ${through}` : `Tick ${tick}`), make('span', held(keys, axes), 'keys'));
      return row;
    };
    for (const { tick, through, keys, axes, changes, events } of ticks) {
      if (!changes.length && !events.length && !axes) { quiet.push(tick); continue; }
      flush();
      const row = head(tick, keys, through, axes);
      const list = make('dl');
      for (const { field, before, after } of changes) list.append(make('dt', field), make('dd', `${traced(before)} → ${traced(after)}`));
      for (const { id, fields } of events) list.append(make('dt', 'event'), make('dd', `${id} ${JSON.stringify(fields)}`));
      row.append(list);
      rows.push(row);
    }
    flush();
    if (failed) {
      const row = make('li');
      row.append(make('strong', `Tick ${failed.tick}`), make('span', held(failed.keys, failed.axes), 'keys'));
      const stopped = make('p', `Stopped: ${failed.code}: ${failed.message}`, 'stopped');
      if (failed.location?.file) {
        const jump = make('button', `Go to ${failed.location.file}:${failed.location.line}`, 'plain-button');
        jump.type = 'button';
        jump.addEventListener('click', () => { get('trace').close(); void openSource(failed.location.file, failed.location); });
        stopped.append(jump);
      }
      const list = make('dl');
      list.append(make('dt', 'state given'), make('dd', JSON.stringify(failed.state)));
      row.append(stopped, list);
      rows.push(row);
    }
    get('trace-title').textContent = `Trace of ${target}`;
    get('trace-range').textContent = `ticks ${first} to ${failed ? failed.tick : last} of ${total}`;
    get('trace-ticks').replaceChildren(...rows);
    const ms = value => `${value.toFixed(3)} ms`;
    get('trace-timing').textContent = timing ? `Step time here, not in a browser: median ${ms(timing.median)}, 95% within ${ms(timing.p95)}, slowest ${ms(timing.slowest)} at tick ${timing.slowestTick}; a tick has ${ms(timing.allowance)}.` : '';
    const [earlier, later] = [get('trace-earlier'), get('trace-later')];
    earlier.hidden = first <= 1;
    later.hidden = Boolean(failed) || last >= total;
    earlier.onclick = () => void showTrace(Math.max(1, first - traceWindow));
    later.onclick = () => void showTrace(last + 1);
    if (!get('trace').open) get('trace').showModal();
    get('trace-ticks').scrollTop = 0;
    tracePage = { first, last, failed: Boolean(failed) };
    if (shown === undefined) void showTracePicture(first - 1, input);
    else {
      markTraceTick(shown);
      // The entry that had the keyboard went with the old page; the one telling the shown tick takes it.
      if (!get('trace').contains(document.activeElement)) (get('trace-ticks').querySelector('.tick-look[aria-pressed="true"]') ?? get('close-trace')).focus();
    }
  } catch (problem) {
    get('trace').close();
    error(problem);
  } finally {
    actionPending = false;
  }
}

async function refresh(first = false, modelFrame = projectRequest?.modelFrame) {
  // A reload during a save inherits the reviewed frame until a snapshot claims it.
  const request = projectRequest = { modelFrame };
  if (directionRead) resetDirection();
  try {
    const snapshot = await api('project');
    if (request !== projectRequest) return;
    first ||= !project;
    project = snapshot;
    request.modelFrame = undefined;
    get('open-switcher').disabled = false;
    get('open-library').disabled = false;
    clearLibraryPictures();
    if (library.open) void showLibrary();
    get('workspace-name').textContent = project.name;
    access.textContent = project.capabilities.applySource ? 'Edit access' : 'Read-only source';
    access.dataset.readonly = String(!project.capabilities.applySource);
    get('webgl-option').hidden = get('webgpu-option').hidden = !project.capabilities.webglJobs;
    if (modelFrame !== undefined) {
      selected = project.targets.find(target => target.name === 'Film');
      frame.value = modelFrame;
      previewQuality.value = 'layout';
    }
    const target = (selected && project.targets.find(target => target.name === selected.name)) ??
      project.targets.find(target => target.type === 'Video') ?? project.targets[0];
    const recovered = first ? await recoverDrafts() : [];
    if (first) await recoverControlDrafts();
    if (!project.diagnostic) dropControlDrafts(target => !project.targets.some(({ name }) => name === target));
    if (!currentFile && project.entry) {
      // A recovered draft is opened for you: the entry file's when it has one, else the first other file's.
      const drafted = recovered.includes(project.entry) ? project.entry : recovered.find(path => project.files.some(file => file.path === path));
      await openSource(drafted ?? project.entry);
      if (first && !project.diagnostic) useTab(drafted ? 'source' : 'view');
    }
    get('open-model-draft').disabled = !project.files.some(file => file.path === project.entry &&
      (file.sha256 || (currentFile?.path === file.path && currentFile.sha256)));
    nav();
    // Report the drafts as soon as the editor holds them. Waiting for the
    // monitor could report a draft that the user has already discarded.
    const recovering = recovered.length > 0 && !project.diagnostic;
    if (recovering) {
      const names = recovered.join(', ');
      // One file is open already; each other file with a draft gets a button that opens it.
      const others = recovered.filter(path => path !== currentFile?.path && project.files.some(file => file.path === path)).slice(0, 4)
        .map(path => ({ title: `Open ${path}`, run: async () => { await openSource(path); useTab('source'); } }));
      if (currentFile?.stale) announce(`Recovered unsaved edits in ${names}. This file has since changed on disk. Discard the draft or copy its changes before saving.`, { code: 'RG411' }, others);
      else announce(`Recovered unsaved edits in ${names}. They stay drafts until you save or discard them.`, undefined, others);
    }
    if (target) await selectTarget(target, { preserve: true, quiet: recovering });
    else {
      selected = undefined;
      targetInfo = undefined;
      get('job-actions').hidden = true;
      stop();
      clearFrame();
      showInspector();
      showBindings();
      showControls();
      timeline();
    }
    if (request !== projectRequest) return;
    if (project.diagnostic) error(project.diagnostic);
    else if (!target && !recovering) announce('Project checked');
    void refreshJobs();
  } catch (problem) {
    if (request === projectRequest) error(problem);
  } finally {
    if (request === projectRequest) projectRequest = undefined;
  }
}

function connectTabs(prefix, names, select) {
  for (const name of names) {
    const button = get(prefix + name);
    button.addEventListener('click', () => select(name));
    button.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const enabled = names.filter(id => !get(prefix + id).disabled);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? enabled.length - 1 :
        (enabled.indexOf(name) + (event.key === 'ArrowLeft' ? -1 : 1) + enabled.length) % enabled.length;
      select(enabled[next], true);
    });
  }
}
connectTabs('tab-', tabs, (name, focus) => { useTab(name, focus); if (project) nav(); });
connectTabs('inspect-', inspectorTabs, useInspector);
divider.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  divider.setPointerCapture(event.pointerId);
});
divider.addEventListener('pointermove', event => {
  if (!divider.hasPointerCapture(event.pointerId)) return;
  const bounds = split.getBoundingClientRect();
  resizeSplit(100 * (event.clientX - bounds.left) / bounds.width);
});
divider.addEventListener('keydown', event => {
  const current = Number(divider.getAttribute('aria-valuenow'));
  const next = { ArrowLeft: current - 5, ArrowRight: current + 5, Home: 30, End: 70 }[event.key];
  if (typeof next !== 'number') return;
  event.preventDefault();
  resizeSplit(next);
});
get('open-sheet').addEventListener('click', () => reviewTarget('saved'));
get('draft-sheet').addEventListener('click', () => reviewTarget('draft'));
get('control-sheet').addEventListener('click', () => reviewTarget('control'));
get('control-fields').addEventListener('input', () => { if (directionRead) resetDirection(); });
get('control-fields').addEventListener('click', () => { if (directionRead) resetDirection(); });
get('control-undo').addEventListener('click', () => void controlHistory(true));
get('control-redo').addEventListener('click', () => void controlHistory(false));
get('control-apply').addEventListener('click', () => void applyControl());
get('control-close').addEventListener('click', () => controlReview.close());
controlReview.addEventListener('cancel', event => { if (controlWriting) event.preventDefault(); });
controlReview.addEventListener('close', () => {
  if (controlReview.open) return;
  if (controlProposal?.request && !controlWriting) direction.focus({ preventScroll: true });
  if (controlPicture) URL.revokeObjectURL(controlPicture);
  controlPicture = undefined;
  get('control-review-picture').removeAttribute('src');
  controlProposal = undefined;
});

editor.addEventListener('input', () => {
  if (directionRead) resetDirection();
  if (!currentFile) return;
  const value = editor.value;
  writeDraft(currentFile.path, editorMatchesSource() && !currentFile.stale ? null : { text: value, base: currentFile.base });
  sourceControls();
});
editor.addEventListener('scroll', syncEditorScroll);
editor.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    void applySource(project.capabilities.applySource);
  }
});
get('discard').addEventListener('click', () => {
  if (currentFile && confirm('Discard this local draft and reload the source from disk?')) void openSource(currentFile.path, undefined, true);
});
get('check').addEventListener('click', () => void applySource(false));
get('save').addEventListener('click', () => void applySource(true));
get('refresh').addEventListener('click', () => void refresh(false));
get('open-library').addEventListener('click', openLibrary);
get('close-library').addEventListener('click', () => library.close());
get('open-switcher').addEventListener('click', openSwitcher);
get('close-switcher').addEventListener('click', () => switcher.close());
get('switcher-shortcut').textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
switcherInput.addEventListener('input', findMatches);
switcherInput.addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    openMatch(switcherIndex);
  } else if (['ArrowDown', 'ArrowUp'].includes(event.key) && switcherMatches.length) {
    event.preventDefault();
    const distance = event.key === 'ArrowDown' ? 1 : -1;
    chooseMatch((switcherIndex + distance + switcherMatches.length) % switcherMatches.length, true);
  }
});
document.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k' || !project) return;
  event.preventDefault();
  if (!event.repeat && !controlReview.open && !get('sheet').open && !get('model-draft').open) {
    if (switcher.open) switcher.close();
    else openSwitcher();
  }
});
get('focus-monitor').addEventListener('click', () => focusMonitor(workspace.dataset.focus !== 'true'));
get('jump-diagnostic').addEventListener('click', () => {
  const locationToVisit = statusDiagnostic?.location;
  if (locationToVisit) void openSource(locationToVisit.file, locationToVisit);
});
for (const id of ['previous', 'next']) get(id).addEventListener('click', () => {
  stop();
  void showFrame(Number(frame.value) + (id === 'next' ? 1 : -1));
});
get('play').addEventListener('click', () => void play());
get('previous-cut').addEventListener('click', () => jumpCut(-1));
get('next-cut').addEventListener('click', () => jumpCut(1));
get('timeline').addEventListener('keydown', cutShortcut);
get('viewport').addEventListener('keydown', cutShortcut);
get('timeline-toggle').addEventListener('click', () => {
  const button = get('timeline-toggle');
  const body = get('timeline-body');
  body.hidden = !body.hidden;
  const label = body.hidden ? 'Expand timeline' : 'Collapse timeline';
  button.setAttribute('aria-expanded', String(!body.hidden));
  button.setAttribute('aria-label', label);
  button.title = label;
  get('timeline-zoom').hidden = body.hidden;
  if (!body.hidden) {
    drawRuler();
    if (targetInfo?.frames) transport(Number(frame.value));
  }
});
get('guides').addEventListener('click', () => {
  const button = get('guides');
  const shown = button.getAttribute('aria-pressed') !== 'true';
  button.setAttribute('aria-pressed', String(shown));
  get('guides-layer').hidden = !shown;
});
get('viewport').addEventListener('keydown', event => {
  if (event.key.toLowerCase() === 'f' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat) {
    focusMonitor(workspace.dataset.focus !== 'true');
    return;
  }
  if (!targetInfo?.frames || ![' ', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === ' ') { void play(); return; }
  stop();
  const distance = event.shiftKey ? 10 : 1;
  void showFrame(Number(frame.value) + (event.key === 'ArrowLeft' ? -distance : distance));
});
get('timeline-zoom').addEventListener('change', () => {
  if (!targetInfo?.frames) return;
  const scroller = get('timeline-scroll');
  get('timeline-content').style.width = (Number(get('timeline-zoom').value) * 100) + '%';
  drawRuler();
  const duration = number(targetInfo.duration);
  const time = Number(frame.value) / number(targetInfo.fps);
  scroller.scrollLeft = Math.max(0, scroller.scrollWidth * time / duration - scroller.clientWidth / 2);
});
window.addEventListener('resize', drawRuler);
// Playback writes each frame number into the field, which would drop a selection about to be typed over.
frame.addEventListener('focus', () => { if (playing) stop(); });
frame.addEventListener('input', () => { if (playing) stop(); });
previewQuality.addEventListener('change', () => { stop(); void showFrame(frame.value); });
frame.addEventListener('change', () => { stop(); void showFrame(frame.value); });
scrub.addEventListener('input', () => { stop(); void showFrame(scrub.value); });
audioMute.addEventListener('click', () => {
  const muted = audioMute.getAttribute('aria-pressed') !== 'true';
  audioMute.setAttribute('aria-pressed', String(muted));
  playingAudio?.mute(muted);
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (playing) stop();
  flushDrafts();
});
window.addEventListener('pagehide', flushDrafts);
get('job-primary').addEventListener('click', () => void launchJob(selected.type === 'Video' ? 'render' : 'build'));
get('job-capture').addEventListener('click', () => void launchJob('capture'));
get('job-trace').addEventListener('click', () => void showTrace());
get('close-trace').addEventListener('click', () => get('trace').close());
get('trace-back').addEventListener('click', () => stepTracePicture(-1));
get('trace-forward').addEventListener('click', () => stepTracePicture(1));
get('trace').addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  stepTracePicture((event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 10 : 1));
});
get('render-profile').addEventListener('change', () => void updateDelivery());
for (const name of ['sampling', 'render-shot', 'render-passes']) {
  get(name).addEventListener('change', () => void updateDelivery());
}

if (token) void refresh(true);
else announce('Open the Studio link printed by Riffglass.', { code: 'RG420' });
