import { examples } from './examples.mjs';
import { liveControls } from './controls.mjs';

const $ = id => document.getElementById(id);
const [source, problem, target, example, firstCanvas, flatCanvas, play, time, clock, note, gameFrame, transport] =
  ['source', 'problem', 'target', 'example', 'stage', 'flat', 'play', 'time', 'clock', 'note', 'game'].map($).concat(document.querySelector('.transport'));
const flat = flatCanvas.getContext('2d');
const draftCanvas = $('draft');

// The compiler, evaluator and renderers run in a worker, so a heavy recipe never stops typing.
// The worker takes one request at a time; while it works, only the newest request waits.
// Direct code edits replace a running compiler worker, the only way to stop it.
let engine;
let stageCanvas = firstCanvas;
let handed = false;
let compiling = false;
let busy = true;
let queued;
let began = 0;
const ask = message => {
  // Short, consecutive slider changes can share a worker. Only restart
  // a slow compile or one superseded by a direct code edit.
  if (busy && compiling && message.text !== undefined && !message.draft &&
      (!message.controlEdit || performance.now() - began > 1000)) {
    engine.terminate();
    clearTimeout(working);
    queued = message;
    return start();
  }
  if (busy) {
    // A frame request must not replace a waiting compile.
    queued = queued?.text !== undefined && message.text === undefined ? { ...queued, ...message } : message;
    return;
  }
  busy = true;
  compiling = message.text !== undefined;
  // A copy of the picture shows during a compile: the worker may be stopped, taking the WebGL canvas with it,
  // and Firefox blanks that canvas while its worker is busy.
  if (compiling && handed && !stageCanvas.hidden) {
    flat.drawImage(stageCanvas, 0, 0, flatCanvas.width, flatCanvas.height);
    [flatCanvas.hidden, stageCanvas.hidden] = [false, true];
  }
  began = performance.now();
  if (message.text !== undefined) working = setTimeout(() => {
    problem.className = '';
    problem.removeAttribute('tabindex');
    problem.dataset.line = '';
    problem.textContent = 'Working…';
  }, 300);
  engine.postMessage(message);
};
let working;
let webgl = false;

// What is on screen: a film with a clock, or a mesh the pointer turns.
let shown;
let playing = false;
let started = 0;
let orbit = { turn: 0.6, lift: 0.35 };

function fail(error) {
  $('download').disabled = true;
  problem.className = 'bad';
  const elsewhere = error.file && error.file !== 'main.rg' && files.has(error.file) ? error.file : '';
  problem.textContent = `${error.code ? error.code + ' ' : ''}${error.line ? `${elsewhere && elsewhere + ' '}line ${error.line}: ` : ''}${error.message}${error.notes.map(line => '\n' + line).join('')}`;
  problem.dataset.line = error.line ?? '';
  if (error.line) problem.tabIndex = 0;
  else problem.removeAttribute('tabindex');
  problem.dataset.file = elsewhere;
  problem.dataset.column = error.column ?? '';
  // With no picture yet there is nothing to play or download, and the dark box needs a word.
  if (!shown) {
    transport.hidden = $('download').hidden = true;
    note.textContent = fileNote ?? 'Nothing is drawn yet: the code has a problem, shown under it.';
  }
}

const frame = () => {
  if (!drag?.pending && (shown?.kind === 'mesh' || shown?.kind === 'film')) ask({ time: Number(time.value), orbit });
};
// The page says when the newest code has been answered, for anything that waits on it.
let latest = 0;
const stale = (change) => {
  if (change !== 'control') {
    stopDrag();
    hideDraft();
  }
  document.body.dataset.compiling = ++latest;
  $('download').disabled = true;
  if (change === 'source') controls.suspend();
  else if (change !== 'control') controls.reset();
};
const run = (controlEdit = false) => {
  // A compile started any other way takes the place of one still waiting on typing.
  clearTimeout(waiting);
  waiting = undefined;
  if (!latest) stale();
  keep('text', mainSource());
  if (editing !== 'main.rg') keep(`file:${editing}`, files.get(editing));
  const draft = controlEdit && drag?.pending ? drag.id : undefined;
  ask({ id: latest, controlEdit, draft, text: mainSource(), wanted: target.value, files, time: Number(time.value), orbit });
};

function tick(now) {
  if (playing && shown?.kind === 'film' && !busy && !document.body.dataset.compiling) {
    time.value = ((now - started) / 1000 / shown.duration) % 1;
    frame();
  }
  requestAnimationFrame(tick);
}

function setPlaying(next) {
  playing = next;
  started = performance.now() - Number(time.value) * (shown?.duration ?? 0) * 1000;
  play.textContent = playing ? 'Pause' : 'Play';
  play.setAttribute('aria-pressed', String(playing));
}

function inspect(geometry, entering) {
  const details = $('inspector');
  details.hidden = !geometry;
  if (entering) details.open = false;
  if (!geometry) return;
  const { parts, count } = geometry;
  $('parts').replaceChildren(...parts.map((part, i) => {
    const row = document.createElement('li');
    const name = document.createElement('strong');
    name.textContent = part.key ?? 'Part ' + (i + 1);
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.backgroundColor = part.color;
    swatch.setAttribute('aria-hidden', 'true');
    name.prepend(swatch);
    const base = part.texture ? 'Texture' : part.color;
    const info = document.createElement('span');
    info.textContent = [base, 'Metallic ' + part.metallic, 'Roughness ' + part.roughness,
      part.triangles.toLocaleString() + ' triangles'].join(' · ');
    row.append(name, info);
    return row;
  }));
  $('part-note').textContent = count > parts.length ? `Showing the first ${parts.length} of ${count} parts.` : '';
}

function show(result) {
  const kinds = { Mesh: 'Model', Video: 'Film', Game: 'Game' };
  target.replaceChildren(...result.names.map((name, i) => Object.assign(document.createElement('option'), {
    value: name, textContent: name + ' · ' + kinds[result.types[i]], selected: name === result.name,
  })));
  const entering = shown?.kind !== result.kind || shown.name !== result.name;
  shown = result;
  controls.show(result);
  inspect(result.geometry, entering);
  $('download').disabled = false;
  transport.hidden = result.kind !== 'film';
  // A game is the page the installed command would package, run in a frame that cannot reach this page.
  gameFrame.hidden = result.kind !== 'game';
  $('download').hidden = !['mesh', 'film'].includes(result.kind);
  $('download').textContent = result.kind === 'film' ? 'Download picture' : 'Download GLB';
  if (result.kind === 'note') stageCanvas.hidden = flatCanvas.hidden = true;
  if (result.page) {
    stageCanvas.hidden = flatCanvas.hidden = true;
    gameFrame.srcdoc = result.page;
  } else if (gameFrame.srcdoc) gameFrame.removeAttribute('srcdoc');
  for (const canvas of [stageCanvas, flatCanvas]) canvas.classList.toggle('orbit', result.kind === 'mesh');
  const dimensions = result.geometry?.bounds.map(([lo, hi]) => Number((hi - lo).toPrecision(3))).join(' × ');
  const model = result.geometry && `${dimensions} m · ${result.geometry.count} part${result.geometry.count === 1 ? '' : 's'} · ${result.geometry.triangles.toLocaleString()} triangles. Drag or use arrow keys to orbit.`;
  note.textContent = fileNote ?? result.note ?? (result.kind === 'mesh' ? model :
    result.kind === 'game' ? 'Start the game and use the keys it names. Changing the controls or source restarts it.' :
    webgl ? '' : 'WebGL2 is not available here, so pictures are drawn in software and are slower.');
  problem.className = '';
  problem.removeAttribute('tabindex');
  problem.dataset.line = '';
  problem.textContent = `No problems. Compiled and drawn in ${Math.round(performance.now() - began)} ms.`;
  if (result.kind !== 'film') setPlaying(false);
  else if (entering && time.value === '0') setPlaying(!matchMedia('(prefers-reduced-motion: reduce)').matches);
  else if (playing) setPlaying(true);
}

function drawPixels(context, drawn) {
  const small = new OffscreenCanvas(drawn.width, drawn.height);
  small.getContext('2d').putImageData(new ImageData(drawn.pixels, drawn.width, drawn.height), 0, 0);
  context.drawImage(small, 0, 0, flatCanvas.width, flatCanvas.height);
}

function hideDraft() {
  if (draftCanvas.hidden) return;
  draftCanvas.hidden = true;
  flatCanvas.hidden = false;
}

const answered = ({ data }) => {
  if (data.loaded) {
    if (handed) {
      // The stopped worker took its canvas with it.
      const fresh = stageCanvas.cloneNode();
      fresh.hidden = true;
      stageCanvas.replaceWith(fresh);
      stageCanvas = fresh;
      wire(stageCanvas);
    }
    handed = true;
    const offscreen = stageCanvas.transferControlToOffscreen();
    return engine.postMessage({ canvas: offscreen }, [offscreen]);
  }
  clearTimeout(working);
  if (data.file) save(new Blob([data.file], { type: 'model/gltf-binary' }), data.name);
  if (data.ready) webgl = data.webgl;
  const current = !data.draft && (data.id === undefined || data.id === latest);
  if (data.error && current) {
    hideDraft();
    setPlaying(false);
    fail(data.error);
  }
  // The picture is on screen before the status says so.
  const { drawn } = data;
  // A draft may lag by a few events during a gesture. It is never
  // authoritative for controls, source, timing, storage or downloads.
  if (data.draft && data.draft === drag?.id && drag.pending && drawn?.pixels) {
    drawPixels(draftCanvas.getContext('2d'), drawn);
    $('draft-note').textContent = 'Draft · Release for full quality';
    flatCanvas.hidden = true;
    draftCanvas.hidden = false;
  }
  if (current && drawn?.lit !== undefined && (data.result ?? shown)?.kind !== 'game') {
    hideDraft();
    stageCanvas.hidden = !drawn.lit;
    flatCanvas.hidden = drawn.lit;
    if (drawn.pixels) drawPixels(flat, drawn);
  }
  if (data.result && current) show(data.result);
  if (current && drawn?.at !== undefined && shown?.duration) clock.textContent = `${drawn.at.toFixed(2)} / ${shown.duration.toFixed(2)} s`;
  // A game counts as answered once its frame holds the new page, not the one from the compile before.
  const answered = () => { if (current && data.id === latest) delete document.body.dataset.compiling; };
  if (current && data.result?.page) gameFrame.addEventListener('load', answered, { once: true });
  else answered();
  if (drawn) document.body.dataset.frames = Number(document.body.dataset.frames ?? 0) + 1;
  busy = compiling = false;
  if (queued) {
    const next = queued;
    queued = undefined;
    ask(next);
  }
};
function save(blob, name) {
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
// A model downloads as the GLB the engine writes; a film downloads the picture on screen.
$('download').addEventListener('click', () => {
  const requested = latest;
  // Freeze the film while the most recently requested frame finishes.
  if (shown?.kind === 'film') setPlaying(false);
  wanted();
  function wanted() {
    if ($('download').disabled || requested !== latest) return;
    if (busy) return setTimeout(wanted, 50);
    if (shown?.kind === 'mesh') return ask({ download: true });
    if (shown?.kind !== 'film') return;
    const seen = stageCanvas.hidden ? flatCanvas : stageCanvas;
    const copy = Object.assign(document.createElement('canvas'), { width: seen.width, height: seen.height });
    copy.getContext('2d').drawImage(seen, 0, 0);
    const name = shown.name;
    copy.toBlob(blob => save(blob, `${name}.png`), 'image/png');
  }
});
function start() {
  busy = true;
  compiling = false;
  engine = new Worker(new URL('./engine.mjs', import.meta.url), { type: 'module' });
  engine.onmessage = answered;
  engine.onerror = event => fail({ message: `The playground could not start its engine: ${event.message ?? 'the worker failed to load'}.`, notes: [] });
}

// Files beside the code: other source files for `use`, images for textureFile() and models for meshFile().
const files = new Map();
// The editor shows main.rg or one added source file. While it shows another file, main.rg's text waits here.
let [editing, mainText] = ['main.rg', ''];
const mainSource = () => editing === 'main.rg' ? source.value : mainText;
function openFile(name) {
  if (name === editing) return;
  if (editing === 'main.rg') mainText = source.value;
  // A switch can beat the pending compilation that persists this file.
  else if (waiting) keep('file:' + editing, files.get(editing));
  source.value = name === 'main.rg' ? mainText : files.get(name).text;
  editing = name;
  showLines();
  source.setAttribute('aria-label', `Riffglass source, ${name}`);
  listFiles();
}
// The code and its files are kept in this browser, so a reload brings them back. A browser that refuses storage keeps nothing.
const store = new Promise(done => {
  try {
    const opening = indexedDB.open('riffglass-playground', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('work');
    opening.onsuccess = () => done(opening.result);
    opening.onerror = opening.onblocked = () => done();
  } catch {
    done();
  }
});
// Everything kept: the main code under "text" and each file under "file:" and its name.
const kept = async () => {
  const base = await store;
  return base && new Promise(done => {
    const all = base.transaction('work').objectStore('work');
    const [keys, values] = [all.getAllKeys(), all.getAll()];
    all.transaction.oncomplete = () => done(new Map(keys.result.map((key, at) => [key, values.result[at]])));
    all.transaction.onerror = all.transaction.onabort = () => done();
  });
};
let restored = false;
// A page opened from someone's link shows that work and leaves what this browser kept alone, until the work is changed.
let linked = false;
// Keeps one entry, or forgets it when there is no value.
async function keep(key, value) {
  const base = await store;
  if (!base || !restored || linked) return;
  try {
    const work = base.transaction('work', 'readwrite').objectStore('work');
    if (value === undefined) work.delete(key);
    else work.put(value, key);
  } catch {}
}
// Why a file was not taken; shown until the next file is added.
let fileNote;
const [fileLimit, sourceLimit, imageSide, modelLimit] = [16, 200_000, 512, 4_000_000];
// An image as pixels. One larger than a texture may be is scaled down to fit; transparency is dropped, as textures are opaque.
async function pixelsOf(blob) {
  const image = await createImageBitmap(blob);
  const scale = Math.min(1, imageSide / Math.max(image.width, image.height));
  const [width, height] = [Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale))];
  const pen = new OffscreenCanvas(width, height).getContext('2d');
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, width, height);
  pen.drawImage(image, 0, 0, width, height);
  return { width, height, pixels: new Uint8Array(pen.getImageData(0, 0, width, height).data.buffer) };
}
// The images stored inside a GLB, decoded here because the engine cannot wait for a browser decoder. Keyed by where each sits in the file.
// A file this cannot make sense of gets no pictures; the engine then says what is wrong with it.
async function picturesIn(glb) {
  const pictures = new Map();
  try {
    const view = new DataView(glb);
    const jsonLength = view.getUint32(12, true);
    const document = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLength)));
    for (const image of document.images ?? []) {
      const at = document.bufferViews?.[image.bufferView];
      if (!at || pictures.size === 32) continue;
      const start = 20 + jsonLength + 8 + (at.byteOffset ?? 0);
      try {
        pictures.set(`${start}:${at.byteLength}`, await pixelsOf(new Blob([new Uint8Array(glb, start, at.byteLength)], { type: image.mimeType })));
      } catch {}
    }
  } catch {}
  return pictures;
}
function listFiles() {
  const sources = [...files].some(([, file]) => file.text !== undefined);
  // A source file's name is a button that puts it in the editor; main.rg is listed once there is another to switch to.
  const opener = name => {
    const open = Object.assign(document.createElement('button'), { type: 'button', textContent: name, className: 'open', title: `Edit ${name}` });
    open.setAttribute('aria-pressed', String(name === editing));
    open.addEventListener('click', () => openFile(name));
    return open;
  };
  const main = document.createElement('li');
  if (sources) main.append(opener('main.rg'));
  $('files').replaceChildren(...(sources ? [main] : []), ...[...files].map(([name, file]) => {
    const item = document.createElement('li');
    const remove = Object.assign(document.createElement('button'), { type: 'button', textContent: '×', title: `Remove ${name}` });
    remove.setAttribute('aria-label', `Remove ${name}`);
    remove.addEventListener('click', () => {
      if (name === editing) openFile('main.rg');
      files.delete(name);
      unlink();
      keep(`file:${name}`);
      listFiles();
      stale();
      run();
    });
    item.append(file.text !== undefined ? opener(name) : file.pixels ? `${name} (${file.width}×${file.height})` : name, remove);
    return item;
  }));
}
async function addFiles(list) {
  const refused = [];
  for (const file of list) {
    const name = file.name;
    if (!files.has(name) && files.size === fileLimit) refused.push(`${name}: the playground holds up to ${fileLimit} files.`);
    else if (/\.rg$/i.test(name)) {
      if (name === 'main.rg') refused.push('main.rg is the code in the editor; give the file another name.');
      else if (file.size > sourceLimit) refused.push(`${name}: a source file is up to ${sourceLimit / 1000} kB here.`);
      else {
        files.set(name, { text: await file.text() });
        if (name === editing) {
          source.value = files.get(name).text;
          showLines();
        }
      }
    } else if (/\.glb$/i.test(name)) {
      if (file.size > modelLimit) refused.push(`${name}: a model file is up to ${modelLimit / 1_000_000} MB here.`);
      else {
        const glb = await file.arrayBuffer();
        files.set(name, { glb, pictures: await picturesIn(glb) });
      }
    } else {
      try {
        files.set(name, await pixelsOf(file));
      } catch {
        refused.push(`${name}: not a .rg file, a .glb model or an image this browser can read.`);
      }
    }
  }
  unlink();
  for (const file of list) keep(`file:${file.name}`, files.get(file.name));
  listFiles();
  note.textContent = fileNote = refused.length ? refused.join(' ') : undefined;
  stale();
  run();
}
$('add').addEventListener('click', () => $('picked').click());
$('new').addEventListener('click', () => {
  if (files.size === fileLimit) return void (note.textContent = fileNote = `The playground holds up to ${fileLimit} files.`);
  const asked = prompt('Name of the new source file, ending in .rg', 'parts.rg')?.trim();
  if (!asked) return;
  const name = /\.rg$/i.test(asked) ? asked : `${asked}.rg`;
  if (!/^[A-Za-z0-9_-]+\.rg$/.test(name) || name === 'main.rg' || files.has(name)) {
    return void (note.textContent = fileNote = `${name}: a new file needs a name of letters, digits, - and _ that is not taken.`);
  }
  files.set(name, { text: '' });
  note.textContent = fileNote = undefined;
  unlink();
  keep(`file:${name}`, files.get(name));
  openFile(name);
  source.focus();
});
$('picked').addEventListener('change', () => {
  addFiles([...$('picked').files]);
  $('picked').value = '';
});
const codePane = document.querySelector('.code');
codePane.addEventListener('dragover', event => {
  if (![...event.dataTransfer.types].includes('Files')) return;
  event.preventDefault();
  codePane.classList.add('dropping');
});
codePane.addEventListener('dragleave', () => codePane.classList.remove('dropping'));
codePane.addEventListener('drop', event => {
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  codePane.classList.remove('dropping');
  addFiles([...event.dataTransfer.files]);
});

let waiting;
// Keep the gutter bounded even for long pasted programs.
let lineCount = 1;
function positionLines() {
  const height = parseFloat(getComputedStyle(source).lineHeight);
  const first = Math.floor(source.scrollTop / height);
  const count = Math.max(0, Math.min(lineCount - first, Math.ceil(source.clientHeight / height) + 2));
  $('lines').textContent = Array.from({ length: count }, (_, i) => first + i + 1).join('\n');
  $('lines').style.transform = 'translateY(' + (first * height - source.scrollTop) + 'px)';
}
function showLines() {
  $('source-name').textContent = editing;
  lineCount = 1;
  for (const _ of source.value.matchAll(/\n/g)) lineCount++;
  positionLines();
}
source.addEventListener('scroll', positionLines);
new ResizeObserver(positionLines).observe(source);
$('source-download').addEventListener('click', () => {
  const text = editing === 'main.rg' ? mainSource() : files.get(editing).text;
  save(new Blob([text], { type: 'text/plain;charset=utf-8' }), editing);
});

function reveal(file, offset, length) {
  openFile(file);
  source.focus();
  // Browser textareas normalize CRLF, added source files can retain it.
  if (length && file !== 'main.rg') offset = files.get(file).text.slice(0, offset).replace(/\r\n/g, '\n').length;
  source.setSelectionRange(offset, offset + length);
  const line = source.value.slice(0, offset).split('\n').length - 1;
  source.scrollTop = Math.max(0, (line - 2) * parseFloat(getComputedStyle(source).lineHeight));
}
// Only a physical slider gesture on the software fallback uses drafts.
// A pause, release or interruption asks for full quality immediately.
let drag, gesture = 0;
function fullQuality() {
  if (!drag?.pending) return;
  drag.pending = false;
  $('draft-note').textContent = 'Draft · Restoring full quality';
  stale('control');
  run(true);
}
function stopDrag() {
  clearTimeout(drag?.timer);
  drag = undefined;
}
function release(event) {
  if (!drag || (event.pointerId !== undefined && event.pointerId !== drag.pointer)) return;
  fullQuality();
  stopDrag();
}
$('fields').addEventListener('pointerdown', event => {
  if (webgl || !event.isPrimary || event.button !== 0 || event.target.type !== 'range' ||
      !['film', 'mesh'].includes(shown?.kind)) return;
  if (drag) return;
  drag = { id: ++gesture, pointer: event.pointerId };
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture', 'keydown']) {
  window.addEventListener(name, release, true);
}
window.addEventListener('blur', release);

const controls = liveControls({
  read: file => file === 'main.rg' ? mainSource() : files.get(file)?.text,
  write(file, text) {
    if (file === editing) {
      const { scrollTop, scrollLeft } = source;
      source.value = text;
      source.scrollTop = scrollTop;
      source.scrollLeft = scrollLeft;
      showLines();
    } else if (file === 'main.rg') mainText = text;
    if (file !== 'main.rg') files.get(file).text = text;
    unlink();
    if (file !== 'main.rg') keep('file:' + file, files.get(file));
    if (drag) {
      drag.pending = true;
      clearTimeout(drag.timer);
      drag.timer = setTimeout(fullQuality, 250);
    }
    stale('control');
    // Sample a continuous drag. Debouncing every input until release
    // would leave the old picture on screen for the entire gesture.
    waiting ??= setTimeout(() => run(true), 90);
  },
  reveal,
});

// Edited code no longer matches a link in the address. Safari refuses more than 100 address changes in 10 seconds.
let shareRevision = 0;
const unlink = () => {
  shareRevision++;
  if (location.hash) history.replaceState(null, '', location.pathname);
  if (!linked) return;
  // The linked work is now this browser's work: it takes the place of what was kept.
  linked = false;
  store.then(base => {
    try {
      base?.transaction('work', 'readwrite').objectStore('work').clear();
    } catch {}
    keep('text', mainSource());
    for (const [name, file] of files) keep(`file:${name}`, file);
  });
};
source.addEventListener('input', () => {
  showLines();
  if (editing !== 'main.rg') files.get(editing).text = source.value;
  clearTimeout(waiting);
  stale('source');
  waiting = setTimeout(run, 250);
  unlink();
});
// Tab indents instead of leaving the editor; Escape then Tab leaves it.
let leaving = false;
source.addEventListener('keydown', event => {
  if (event.key === 'Escape') leaving = true;
  else if (event.key === 'Tab' && !leaving && !event.shiftKey) {
    event.preventDefault();
    source.setRangeText('    ', source.selectionStart, source.selectionEnd, 'end');
    source.dispatchEvent(new Event('input'));
  } else leaving = false;
});
problem.addEventListener('keydown', event => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    problem.click();
  }
});
problem.addEventListener('click', () => {
  const line = Number(problem.dataset.line);
  if (!line) return;
  openFile(problem.dataset.file || 'main.rg');
  const lines = source.value.split('\n');
  const start = lines.slice(0, line - 1).reduce((sum, text) => sum + text.length + 1, 0) + Math.max(0, Number(problem.dataset.column) - 1);
  reveal(editing, start, 0);
});
target.addEventListener('change', () => { time.value = 0; stale(); run(); });
play.addEventListener('click', () => setPlaying(!playing));
time.addEventListener('input', () => { setPlaying(false); frame(); });

// Both canvases turn a model: the flat one shows software pictures and the copy kept during a compile.
function wire(canvas) {
  canvas.addEventListener('pointerdown', event => {
    if (shown?.kind !== 'mesh') return;
    canvas.setPointerCapture(event.pointerId);
    let [x, y] = [event.clientX, event.clientY];
    const move = moved => {
      orbit = { turn: orbit.turn - (moved.clientX - x) * 0.01, lift: Math.min(1.5, Math.max(-1.5, orbit.lift + (moved.clientY - y) * 0.01)) };
      [x, y] = [moved.clientX, moved.clientY];
      frame();
    };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('lostpointercapture', () => canvas.removeEventListener('pointermove', move), { once: true });
  });
  canvas.tabIndex = 0;
  canvas.addEventListener('keydown', event => {
    const step = { ArrowLeft: [0.1, 0], ArrowRight: [-0.1, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[event.key];
    if (!step || shown?.kind !== 'mesh') return;
    event.preventDefault();
    orbit = { turn: orbit.turn + step[0], lift: Math.min(1.5, Math.max(-1.5, orbit.lift + step[1])) };
    frame();
  });
}
wire(stageCanvas);
wire(flatCanvas);
start();

// A link carries the source, deflated, after the #.
async function pack(text) {
  const bytes = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  // Even a valid 200 kB source may exceed a browser's argument limit.
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
async function unpack(code) {
  const bytes = Uint8Array.from(atob(code.replaceAll('-', '+').replaceAll('_', '/')), letter => letter.charCodeAt(0));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
}
let shared;
$('share').addEventListener('click', async () => {
  const revision = ++shareRevision;
  // Added source files travel in the link with the code. Images and models stay local.
  const sources = [...files].filter(([, file]) => file.text !== undefined).map(([name, file]) => [name, file.text]);
  const left = files.size - sources.length;
  const without = left ? `, without ${left} image or model file${left > 1 ? 's' : ''}` : '';
  const feedback = (text, ms) => {
    if (revision !== shareRevision) return;
    clearTimeout(shared);
    $('share').textContent = text;
    shared = setTimeout(() => { $('share').textContent = 'Copy link'; }, ms);
  };
  try {
    if (sources.some(([, source]) => source.length > sourceLimit)) {
      return feedback('Source too long. Save the file.', 4000);
    }
    const hash = sources.length ? `#work=${await pack(JSON.stringify({ text: mainSource(), files: sources }))}`
      : `#code=${await pack(mainSource())}`;
    if (revision !== shareRevision) return;
    history.replaceState(null, '', hash);
    if (location.hash !== hash) throw Error();
  } catch {
    return feedback('Link unavailable. Save source.', 4000);
  }
  try {
    await navigator.clipboard.writeText(location.href);
    feedback('Link copied' + without, left ? 4000 : 2000);
  } catch {
    feedback('Link is in the address bar' + without, left ? 4000 : 2000);
  }
});

example.replaceChildren(...examples.map(([name], index) => Object.assign(document.createElement('option'), { textContent: name, value: index })));
example.addEventListener('change', () => {
  openFile('main.rg');
  source.value = examples[example.value][1];
  showLines();
  unlink();
  time.value = 0;
  target.replaceChildren();
  stale();
  run();
});

source.value = examples[0][1];
const work = await kept();
const keptFiles = new Map([...work ?? []].filter(([key]) => key.startsWith('file:')).map(([key, file]) => [key.slice(5), file]));
const address = new URLSearchParams(location.hash.slice(1));
let link;
try {
  if (address.has('work')) {
    const { text, files: sources } = JSON.parse(await unpack(address.get('work')));
    if (typeof text !== 'string' || !Array.isArray(sources) || sources.length > fileLimit ||
        !sources.every(entry => Array.isArray(entry) && typeof entry[0] === 'string' && /\.rg$/i.test(entry[0]) && entry[0] !== 'main.rg' && typeof entry[1] === 'string' && entry[1].length <= sourceLimit)) throw new Error('shape');
    link = { text, sources };
  } else if (address.has('code')) link = { text: await unpack(address.get('code')), sources: [] };
} catch {
  note.textContent = 'This link could not be read, so it was left out.';
}
// A link to the very work kept here, as after Copy link and a reload, is that work: its images and models stay.
linked = Boolean(link) && !(work?.get('text') === link.text && link.sources.every(([name, text]) => keptFiles.get(name)?.text === text));
if (linked) for (const [name, text] of link.sources) files.set(name, { text });
else for (const [name, file] of keptFiles) if (files.size < fileLimit) files.set(name, file);
listFiles();
restored = true;
const first = link?.text ?? work?.get('text');
if (typeof first === 'string') {
  source.value = first;
  example.selectedIndex = examples.findIndex(([, text]) => text === first);
}
showLines();
run();
requestAnimationFrame(tick);
window.riffglassPlayground = { ready: true };
