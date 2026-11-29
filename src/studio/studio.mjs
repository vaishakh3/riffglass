const get = id => document.getElementById(id);
const editor = get('editor');
const frame = get('frame');
const scrub = get('scrub');
const tabs = ['view', 'source'];
const status = get('status');
const access = get('access');
const activeJobs = new Set(['queued', 'running', 'cancelling']);
const kinds = { Mesh: 'GLB', Game: 'GAME', Video: 'FILM' };
const segmentNames = { scene3d: '3D scene', take: 'Recorded take', showcase: 'Mesh turntable', still: 'Still', card: 'Title', footage: 'Footage', label: 'Text' };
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
let playing = false;
let playGeneration = 0;
let jobsTimer;
let lastSourceRequest = 0;
let lastTargetRequest = 0;
let actionPending = false;
let activeTab = 'view';
let jobDetails = new Map();
let statusDiagnostic;
const drafts = new Map();
const draftKey = path => `riffglass:draft:${project.workspaceId}:${path}`;

function make(tag, value, className) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
}

async function api(action, input = {}, signal) {
  const response = await fetch('/api', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ action, input }),
  });
  if (response.ok && action === 'preview') return { image: await response.blob(), time: response.headers.get('X-Riffglass-Time') };
  const payload = await response.json();
  if (!payload.ok) {
    throw payload.diagnostic ?? { message: response.status === 403 ? 'Reopen the Studio link printed by Riffglass.' : 'Studio could not complete that request.' };
  }
  return payload.data;
}

function announce(message, problem) {
  statusDiagnostic = problem;
  status.textContent = problem?.code ? `${problem.code} · ${message}` : message;
  status.classList.toggle('error', Boolean(problem));
  get('jump-diagnostic').hidden = !problem?.location;
}

function error(problem) {
  if (problem.name !== 'AbortError') announce(problem.message, problem);
}

function number(value) {
  const [n, d = '1'] = String(value).split('/');
  return Number(n) / Number(d);
}

function timeText(seconds) {
  const milliseconds = Math.max(0, Math.round(seconds * 1000));
  const minutes = Math.floor(milliseconds / 60_000);
  const rest = milliseconds % 60_000;
  return `${String(minutes).padStart(2, '0')}:${(rest / 1000).toFixed(3).padStart(6, '0')}`;
}

function useTab(name, focus = false) {
  activeTab = name;
  for (const id of tabs) {
    const active = id === name;
    get(id).hidden = !active;
    const tab = get('tab-' + id);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    if (active && focus) tab.focus();
  }
  if (name === 'source') stop();
}

function nav() {
  get('sources').replaceChildren(...project.files.map(({ path }) => {
    const li = make('li');
    const button = make('button', path);
    button.type = 'button';
    button.setAttribute('aria-current', String(activeTab === 'source' && currentFile?.path === path));
    button.addEventListener('click', () => void openSource(path));
    li.append(button);
    return li;
  }));
  get('targets').replaceChildren(...project.targets.map(target => {
    const li = make('li');
    const button = make('button');
    button.type = 'button';
    button.setAttribute('aria-current', String(selected?.name === target.name));
    button.append(make('span', kinds[target.type] ?? target.type, 'kind'), make('span', target.name));
    button.addEventListener('click', () => void selectTarget(target, { view: true }));
    li.append(button);
    return li;
  }));
}

function readDraft(path) {
  if (drafts.has(path)) return drafts.get(path);
  try {
    const draft = JSON.parse(sessionStorage.getItem(draftKey(path)));
    if (draft && typeof draft.text === 'string' && typeof draft.base === 'string') return draft;
  } catch { /* Browser storage can be unavailable or contain an old draft format. */ }
}

function writeDraft(path, draft) {
  if (draft) drafts.set(path, draft);
  else drafts.delete(path);
  try {
    if (draft) sessionStorage.setItem(draftKey(path), JSON.stringify(draft));
    else sessionStorage.removeItem(draftKey(path));
  } catch { /* The current tab still retains the draft in memory. */ }
}

function sourceControls() {
  const active = currentFile && editor.value !== currentFile.text;
  editor.readOnly = Boolean(currentFile?.readOnly);
  get('check').disabled = !currentFile || editor.readOnly;
  get('save').disabled = !active || editor.readOnly || !project.capabilities.applySource;
  get('discard').hidden = !active && !currentFile?.stale;
  get('source-name').textContent = currentFile ? currentFile.path +
    (editor.readOnly ? ' · locked package' : active ? ' · draft' : '') : '';
  get('line-numbers').textContent = Array.from({ length: editor.value.split('\n').length }, (_, index) => index + 1).join('\n');
  get('line-numbers').scrollTop = editor.scrollTop;
}

async function openSource(path, location, discard = false) {
  const version = ++lastSourceRequest;
  try {
    const file = await api('source', { path });
    if (version !== lastSourceRequest) return;
    if (discard) writeDraft(path, null);
    const draft = readDraft(path);
    currentFile = { ...file, base: draft?.base ?? file.sha256, stale: Boolean(draft && draft.base !== file.sha256) };
    editor.value = draft?.text ?? file.text;
    editor.scrollTop = 0;
    sourceControls();
    useTab('source');
    nav();
    if (location) {
      const lines = editor.value.split('\n');
      const index = Math.max(0, location.line - 1);
      const start = lines.slice(0, index).reduce((offset, line) => offset + line.length + 1, 0) + Math.max(0, location.column - 1);
      editor.focus();
      editor.setSelectionRange(start, start + (location.length || 1));
      editor.scrollTop = Math.max(0, (index - 3) * 21);
    }
    if (currentFile.stale) announce('This draft is based on an earlier revision. Discard it or copy its changes before applying.', { code: 'RG411' });
    else if (discard) announce('Reloaded source from disk');
  } catch (problem) {
    error(problem);
  }
}

async function applySource(apply) {
  if (!currentFile || currentFile.readOnly || (apply && !project.capabilities.applySource)) return;
  try {
    const file = currentFile;
    const text = editor.value;
    const edited = await api(apply ? 'edit_apply' : 'edit_preview', { path: file.path, text, expectedSha256: file.base });
    if (apply) {
      if (currentFile === file) {
        currentFile = { ...file, text, sha256: edited.sha256, base: edited.sha256, stale: false };
        writeDraft(file.path, editor.value === text ? null : { text: editor.value, base: edited.sha256 });
        sourceControls();
      } else if (readDraft(file.path)?.text === text) writeDraft(file.path, null);
      await refresh(false);
    }
    announce(apply ? 'Source applied' : 'Draft passed compilation');
  } catch (problem) {
    error(problem);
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

function showInspector() {
  const panel = get('target-inspector');
  get('target-kind').textContent = selected?.type ?? '';
  if (!selected) {
    panel.replaceChildren(make('p', 'Select a target to inspect its output and inputs.', 'muted'));
    return;
  }
  const { target, type, path, fps, frames, duration, segments, declarations, inputs, stage, grid } = targetInfo ?? selected;
  const values = [['Output', path]];
  if (frames !== undefined) values.push(['Frames', frames], ['Rate', `${fps} fps`], ['Duration', `${duration} s`]);
  if (stage || grid) values.push(['Tick rate', `${(stage ?? grid).tickRate} Hz`]);
  if (grid) values.push(['Board', `${grid.width} × ${grid.height}`]);
  panel.replaceChildren(make('strong', target ?? selected.name), propertyList(values));
  if (segments) {
    const time = Number(frame.value) / number(fps);
    const segment = segments.find(segment => time < number(segment.end)) ?? segments.at(-1);
    const overlayCount = (targetInfo.overlays ?? []).filter(layer => time >= number(layer.start) && time < number(layer.end)).length;
    if (segment?.projection || segment?.caption || overlayCount) {
      const summary = detailsHeading('Current clip');
      const properties = [];
      if (segment.projection) properties.push(['Camera', segment.projection]);
      if (segment.caption) properties.push(['Caption', segment.caption]);
      if (overlayCount) properties.push(['Overlays', overlayCount]);
      summary.append(propertyList(properties));
      panel.append(summary);
    }
    if (segment?.nodes?.length) {
      const hierarchy = detailsHeading('Scene nodes');
      const list = make('ul', undefined, 'inspect-list');
      const depths = new Map();
      for (const node of segment.nodes) {
        const depth = node.parent ? (depths.get(node.parent) ?? 0) + 1 : 0;
        depths.set(node.id, depth);
        const li = make('li', node.id + (node.keys ? ` · ${node.keys} keys` : ''));
        li.style.paddingInlineStart = Math.min(depth, 8) * 9 + 'px';
        list.append(li);
      }
      hierarchy.append(list);
      panel.append(hierarchy);
    }
  }
  if (inputs && Object.keys(inputs).length) {
    const linked = detailsHeading('Pinned inputs');
    const rows = make('ul', undefined, 'inspect-list');
    for (const path of Object.keys(inputs)) rows.append(make('li', path));
    linked.append(rows);
    panel.append(linked);
  }
  if (declarations?.length) {
    const references = detailsHeading('Source bindings');
    for (const declaration of declarations.slice(0, 16)) {
      if (!declaration.location?.file) continue;
      const button = make('button', declaration.name, 'inspect-link');
      button.type = 'button';
      button.title = `${declaration.kind} · ${declaration.location.file}:${declaration.location.line}`;
      button.addEventListener('click', () => void openSource(declaration.location.file, declaration.location));
      references.append(button, ' ');
    }
    panel.append(references);
  }
  get('job-actions').hidden = !project.capabilities.runJobs;
  get('job-primary').textContent = type === 'Video' ? 'Render' : 'Build';
  get('job-primary').disabled = type === 'Video' && !targetInfo;
  get('job-capture').hidden = type !== 'Game';
  get('script-field').hidden = !(stage || grid);
  get('render-field').hidden = type !== 'Video';
}

function timeline() {
  const enabled = Boolean(targetInfo?.frames);
  for (const id of ['frame', 'scrub', 'play', 'previous', 'next']) get(id).disabled = !enabled;
  for (const control of [frame, scrub]) control.max = enabled ? targetInfo.frames - 1 : 0;
  get('frame-total').textContent = enabled ? `/ ${targetInfo.frames - 1}` : '';
  get('timeline-meta').textContent = enabled ? `${targetInfo.frames} frames · ${targetInfo.fps} fps` : '';
  get('timeline-end').textContent = enabled ? `${number(targetInfo.duration).toFixed(3)} s` : '';
  get('playhead').hidden = !enabled;
  get('waveform').hidden = true;
  const track = get('track');
  const overlayTracks = get('overlay-tracks');
  overlayTracks.replaceChildren();
  overlayTracks.hidden = !targetInfo?.overlays?.length;
  if (!enabled) {
    track.replaceChildren(make('span', selected?.type === 'Video' ? 'Waiting for inputs' : 'Select a video target', 'muted'));
    return;
  }
  track.replaceChildren(...targetInfo.segments.map(segment => {
    const button = make('button', segment.caption || segmentNames[segment.kind] || segment.kind);
    button.type = 'button';
    button.dataset.kind = segment.kind;
    button.title = `${segmentNames[segment.kind] || segment.kind} · ${segment.start}–${segment.end} s`;
    button.style.flexGrow = Math.max(0.0001, number(segment.end) - number(segment.start));
    button.addEventListener('click', () => {
      stop();
      void showFrame(Math.ceil(number(segment.start) * number(targetInfo.fps) - 0.00001));
    });
    return button;
  }));
  const lanes = [];
  const duration = number(targetInfo.duration);
  for (const layer of (targetInfo.overlays ?? []).toSorted((a, b) => number(a.start) - number(b.start))) {
    const start = number(layer.start);
    const end = number(layer.end);
    let lane = lanes.find(row => row.end <= start);
    if (!lane) {
      lane = { element: make('div', undefined, 'overlay-lane') };
      lanes.push(lane);
      overlayTracks.append(lane.element);
    }
    lane.end = end;
    const text = number(layer.fade) > 0 ? 'Dissolve' : layer.kinds.map(kind => segmentNames[kind] ?? kind).join(', ');
    const clip = make('button', text);
    clip.type = 'button';
    clip.style.left = (start / duration * 100) + '%';
    clip.style.width = ((end - start) / duration * 100) + '%';
    clip.title = `${text} · ${layer.start}–${layer.end} s`;
    clip.addEventListener('click', () => {
      stop();
      void showFrame(Math.ceil(start * number(targetInfo.fps) - 0.00001));
    });
    lane.element.append(clip);
  }
}

async function waveform(sequence, target) {
  try {
    const data = await api('waveform', { target });
    if (sequence !== lastTargetRequest || !data.peaks.some(pair => pair.some(peak => peak > 0))) return;
    const canvas = get('audio-peaks');
    const context = canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#b797db';
    const step = canvas.width / data.peaks.length * number(data.duration) / number(targetInfo.duration);
    for (const [index, [left, right]] of data.peaks.entries()) {
      const x = index * step;
      context.fillRect(x, 20 - left * 16, Math.max(1, step - 1), left * 16);
      context.fillRect(x, 21, Math.max(1, step - 1), right * 16);
    }
    get('waveform-label').textContent = number(data.duration) < number(targetInfo.duration) ?
      'Stereo mix · first 30 s' : 'Stereo mix';
    get('waveform').hidden = false;
  } catch { /* Picture preview and jobs remain available when the waveform request fails. */ }
}

function transport(index) {
  const time = number(targetInfo.fps) > 0 ? index / number(targetInfo.fps) : 0;
  for (const control of [frame, scrub]) control.value = index;
  get('preview-time').textContent = timeText(time);
  get('playhead').style.left = (100 * time / number(targetInfo.duration)) + '%';
  Array.from(get('track').children).forEach((button, index) => {
    const segment = targetInfo.segments[index];
    button.setAttribute('aria-current', String(time >= number(segment.start) && time < number(segment.end)));
  });
}

async function showFrame(requested) {
  if (!targetInfo?.frames) return;
  const index = Math.min(targetInfo.frames - 1, Math.max(0, Math.trunc(Number(requested) || 0)));
  const selectedName = selected.name;
  transport(index);
  frameRequest?.abort();
  const controller = new AbortController();
  frameRequest = controller;
  try {
    const response = await api('preview', { target: selectedName, frame: index, width: 768, height: 432 }, controller.signal);
    if (frameRequest !== controller || selected?.name !== selectedName) return;
    const picture = get('picture');
    if (pictureUrl) URL.revokeObjectURL(pictureUrl);
    pictureUrl = URL.createObjectURL(response.image);
    picture.src = pictureUrl;
    picture.alt = `${selectedName}, frame ${index}`;
    picture.hidden = false;
    get('view-empty').hidden = true;
    get('preview-time').textContent = timeText(number(response.time));
    showInspector();
  } catch (problem) {
    if (problem.name !== 'AbortError') stop();
    error(problem);
  }
}

function clearFrame() {
  frameRequest?.abort();
  frameRequest = undefined;
  const picture = get('picture');
  picture.hidden = true;
  picture.removeAttribute('src');
  if (pictureUrl) URL.revokeObjectURL(pictureUrl);
  pictureUrl = undefined;
  get('view-empty').hidden = false;
  get('view-empty').querySelector('p').textContent = selected?.type === 'Video' ?
    'Checking the selected video…' : 'Choose a video target to preview its frames.';
  get('preview-time').textContent = '00:00.000';
}

async function selectTarget(target, { view = false, preserve = false } = {}) {
  const sequence = ++lastTargetRequest;
  const index = preserve && selected?.name === target.name ? Number(frame.value) : 0;
  selected = target;
  targetInfo = undefined;
  stop();
  clearFrame();
  const path = get('active-path');
  path.textContent = target.path;
  path.title = target.path;
  if (view) useTab('view');
  nav();
  timeline();
  showInspector();
  try {
    const info = await api('inspect', { target: target.name });
    if (sequence !== lastTargetRequest) return;
    targetInfo = info;
    showInspector();
    timeline();
    announce(info.type === 'Video' ? 'Timeline checked' : `${info.type} target checked`);
    if (info.frames) {
      await showFrame(index);
      if (sequence === lastTargetRequest) void waveform(sequence, target.name);
    }
  } catch (problem) {
    if (sequence !== lastTargetRequest) return;
    get('view-empty').querySelector('p').textContent = 'Preview is waiting for a checked target.';
    error(problem);
  }
}

function stop() {
  playing = false;
  playGeneration++;
  get('play').textContent = 'Play';
}

async function play() {
  if (playing) { stop(); return; }
  if (!targetInfo?.frames) return;
  playing = true;
  get('play').textContent = 'Pause';
  const generation = ++playGeneration;
  const fps = number(targetInfo.fps);
  const last = targetInfo.frames - 1;
  const origin = performance.now();
  const initial = Number(frame.value) >= last ? 0 : Number(frame.value);
  let previous = -1;
  while (playing && playGeneration === generation) {
    const index = Math.min(last, initial + Math.floor((performance.now() - origin) * fps / 1000));
    if (index !== previous) {
      previous = index;
      await showFrame(index);
      if (index === last && playGeneration === generation) stop();
    }
    await new Promise(resolve => setTimeout(resolve, 32));
  }
}

async function refreshJobs() {
  if (!project?.capabilities.runJobs) return;
  clearTimeout(jobsTimer);
  try {
    const { jobs } = await api('job_list', { limit: 8 });
    const details = await Promise.all(jobs.filter(job => !activeJobs.has(job.status) &&
      !jobDetails.has(job.id)).map(job => api('job_status', { id: job.id })));
    for (const job of details) jobDetails.set(job.id, job);
    jobDetails = new Map(jobs.filter(job => jobDetails.has(job.id)).map(job => [job.id, jobDetails.get(job.id)]));
    get('jobs').replaceChildren(...jobs.map(job => {
      const li = make('li');
      const row = make('div', undefined, 'job-row');
      const badge = make('span', job.status, 'job-state');
      badge.dataset.status = job.status;
      row.append(make('strong', job.target ? job.kind + ' · ' + job.target : job.kind), badge);
      li.append(row);
      if (job.diagnostic) li.append(make('span', job.diagnostic.message, 'job-file'));
      for (const file of (jobDetails.get(job.id)?.files ?? []).slice(0, 3)) li.append(make('code', file.path, 'job-file'));
      if (activeJobs.has(job.status) && job.status !== 'cancelling') {
        const cancel = make('button', 'Cancel');
        cancel.type = 'button';
        cancel.addEventListener('click', async () => {
          try {
            await api('job_cancel', { id: job.id });
            void refreshJobs();
          } catch (problem) { error(problem); }
        });
        li.append(cancel);
      }
      return li;
    }));
    jobsTimer = setTimeout(refreshJobs, jobs.some(job => activeJobs.has(job.status)) ? 400 : 2500);
  } catch (problem) { error(problem); }
}

async function launchJob(kind) {
  if (!selected || actionPending) return;
  actionPending = true;
  const operation = { kind, target: selected.name };
  if (kind === 'capture' && (targetInfo?.grid || targetInfo?.stage)) operation.input = get('script').value;
  if (kind === 'render') {
    if (get('render-profile').value === 'portrait') operation.portrait = true;
    if (get('render-profile').value === 'frames') operation.pngOnly = true;
    if (get('render-profile').value === 'webgl') operation.renderer = 'webgl';
  }
  try {
    await api('job_start', operation);
    announce(`${kind[0].toUpperCase()}${kind.slice(1)} queued`);
    void refreshJobs();
  } catch (problem) {
    error(problem);
  } finally {
    actionPending = false;
  }
}

async function refresh(first = false) {
  try {
    project = await api('project');
    get('workspace-name').textContent = project.name;
    access.textContent = project.capabilities.applySource ? 'Edit access' : 'Read-only source';
    get('webgl-option').hidden = !project.capabilities.webglJobs;
    const target = (selected && project.targets.find(target => target.name === selected.name)) ??
      project.targets.find(target => target.type === 'Video') ?? project.targets[0];
    if (!currentFile && project.entry) {
      await openSource(project.entry);
      if (first && !project.diagnostic) useTab('view');
    }
    nav();
    if (target) await selectTarget(target, { preserve: true });
    else {
      selected = undefined;
      targetInfo = undefined;
      get('job-actions').hidden = true;
      stop();
      clearFrame();
      showInspector();
      timeline();
    }
    if (project.diagnostic) error(project.diagnostic);
    else if (!target) announce('Project checked');
    void refreshJobs();
  } catch (problem) { error(problem); }
}

for (const [index, tab] of tabs.entries()) {
  get('tab-' + tab).addEventListener('click', () => { useTab(tab); if (project) nav(); });
  get('tab-' + tab).addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    useTab(tabs[event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + 1) % tabs.length], true);
    if (project) nav();
  });
}

editor.addEventListener('input', () => {
  if (!currentFile) return;
  const value = editor.value;
  writeDraft(currentFile.path, value === currentFile.text && !currentFile.stale ? null : { text: value, base: currentFile.base });
  sourceControls();
});
editor.addEventListener('scroll', () => { get('line-numbers').scrollTop = editor.scrollTop; });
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
get('jump-diagnostic').addEventListener('click', () => {
  const locationToVisit = statusDiagnostic?.location;
  if (locationToVisit) void openSource(locationToVisit.file, locationToVisit);
});
for (const id of ['previous', 'next']) get(id).addEventListener('click', () => {
  stop();
  void showFrame(Number(frame.value) + (id === 'next' ? 1 : -1));
});
get('play').addEventListener('click', () => void play());
frame.addEventListener('change', () => { stop(); void showFrame(frame.value); });
scrub.addEventListener('input', () => { stop(); void showFrame(scrub.value); });
get('job-primary').addEventListener('click', () => void launchJob(selected.type === 'Video' ? 'render' : 'build'));
get('job-capture').addEventListener('click', () => void launchJob('capture'));

if (token) void refresh(true);
else announce('Open the Studio link printed by Riffglass.', { code: 'RG420' });
