import { examples } from './examples.mjs';

const $ = id => document.getElementById(id);
const [source, problem, target, example, firstCanvas, flatCanvas, play, time, clock, note, gameFrame, transport] =
  ['source', 'problem', 'target', 'example', 'stage', 'flat', 'play', 'time', 'clock', 'note', 'game'].map($).concat(document.querySelector('.transport'));
const flat = flatCanvas.getContext('2d');

// The compiler, evaluator and renderers run in a worker, so a heavy recipe never stops typing.
// The worker takes one request at a time; while it works, only the newest request waits.
// A new compile does not wait behind a running one: the worker is replaced, which is the only way to stop it.
let engine;
let stageCanvas = firstCanvas;
let handed = false;
let compiling = false;
let busy = true;
let queued;
let began = 0;
const ask = message => {
  if (busy && compiling && message.text !== undefined) {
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
  began = performance.now();
  if (message.text !== undefined) working = setTimeout(() => {
    problem.className = '';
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
  problem.className = 'bad';
  problem.textContent = `${error.code ? error.code + ' ' : ''}${error.line ? `line ${error.line}: ` : ''}${error.message}${error.notes.map(line => '\n' + line).join('')}`;
  problem.dataset.line = error.line ?? '';
  problem.dataset.column = error.column ?? '';
}

const frame = () => { if (shown?.kind === 'mesh' || shown?.kind === 'film') ask({ time: Number(time.value), orbit }); };
// The page says when the newest code has been answered, for anything that waits on it.
let latest = 0;
const stale = () => { document.body.dataset.compiling = ++latest; };
const run = () => {
  if (!latest) stale();
  ask({ id: latest, text: source.value, wanted: target.value, time: Number(time.value), orbit });
};

function tick(now) {
  if (playing && shown?.kind === 'film' && !busy) {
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

function show(result) {
  target.replaceChildren(...result.names.map(name => Object.assign(document.createElement('option'), { textContent: name, selected: name === result.name })));
  shown = result;
  transport.hidden = result.kind !== 'film';
  // A game is the page the installed command would package, run in a frame that cannot reach this page.
  gameFrame.hidden = result.kind !== 'game';
  if (result.page) {
    stageCanvas.hidden = flatCanvas.hidden = true;
    gameFrame.srcdoc = result.page;
  } else if (gameFrame.srcdoc) gameFrame.removeAttribute('srcdoc');
  stageCanvas.classList.toggle('orbit', result.kind === 'mesh');
  note.textContent = result.note ?? (result.kind === 'mesh' ? 'Drag the picture to look around the model.' :
    result.kind === 'game' ? 'Select the game, then play with the keys it names. Editing the code starts it again.' :
    webgl ? '' : 'WebGL2 is not available here, so pictures are drawn in software and are slower.');
  problem.className = '';
  problem.dataset.line = '';
  problem.textContent = `No problems. Compiled and drawn in ${Math.round(performance.now() - began)} ms.`;
  if (result.kind === 'film' && !playing && time.value === '0') setPlaying(true);
}

const answered = ({ data }) => {
  if (data.loaded) {
    if (handed) {
      // The stopped worker took its canvas with it. Its last picture moves to the flat canvas until a new one is drawn.
      const fresh = stageCanvas.cloneNode();
      if (!stageCanvas.hidden) {
        flat.drawImage(stageCanvas, 0, 0, flatCanvas.width, flatCanvas.height);
        flatCanvas.hidden = false;
      }
      fresh.hidden = true;
      stageCanvas.replaceWith(fresh);
      stageCanvas = fresh;
      wire();
    }
    handed = true;
    const offscreen = stageCanvas.transferControlToOffscreen();
    return engine.postMessage({ canvas: offscreen }, [offscreen]);
  }
  clearTimeout(working);
  if (data.ready) webgl = data.webgl;
  if (data.error) {
    playing = false;
    fail(data.error);
  }
  // The picture is on screen before the status says so.
  const { drawn } = data;
  if (drawn?.lit !== undefined && (data.result ?? shown)?.kind !== 'game') {
    stageCanvas.hidden = !drawn.lit;
    flatCanvas.hidden = drawn.lit;
    if (drawn.pixels) {
      const small = new OffscreenCanvas(drawn.width, drawn.height);
      small.getContext('2d').putImageData(new ImageData(drawn.pixels, drawn.width, drawn.height), 0, 0);
      flat.drawImage(small, 0, 0, flatCanvas.width, flatCanvas.height);
    }
  }
  if (data.result) show(data.result);
  if (drawn?.at !== undefined && shown?.duration) clock.textContent = `${drawn.at.toFixed(2)} / ${shown.duration.toFixed(2)} s`;
  if (data.id === latest) delete document.body.dataset.compiling;
  if (drawn) document.body.dataset.frames = Number(document.body.dataset.frames ?? 0) + 1;
  busy = compiling = false;
  if (queued) {
    const next = queued;
    queued = undefined;
    ask(next);
  }
};
function start() {
  busy = true;
  compiling = false;
  engine = new Worker(new URL('./engine.mjs', import.meta.url), { type: 'module' });
  engine.onmessage = answered;
  engine.onerror = event => fail({ message: `The playground could not start its engine: ${event.message ?? 'the worker failed to load'}.`, notes: [] });
}

let waiting;
source.addEventListener('input', () => {
  clearTimeout(waiting);
  stale();
  waiting = setTimeout(run, 250);
  history.replaceState(null, '', location.pathname);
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
problem.addEventListener('click', () => {
  const line = Number(problem.dataset.line);
  if (!line) return;
  const lines = source.value.split('\n');
  const start = lines.slice(0, line - 1).reduce((sum, text) => sum + text.length + 1, 0) + Math.max(0, Number(problem.dataset.column) - 1);
  source.focus();
  source.setSelectionRange(start, start);
});
target.addEventListener('change', () => { time.value = 0; stale(); run(); });
play.addEventListener('click', () => setPlaying(!playing));
time.addEventListener('input', () => { setPlaying(false); frame(); });

function wire() {
  stageCanvas.addEventListener('pointerdown', event => {
    if (shown?.kind !== 'mesh') return;
    stageCanvas.setPointerCapture(event.pointerId);
    let [x, y] = [event.clientX, event.clientY];
    const move = moved => {
      orbit = { turn: orbit.turn - (moved.clientX - x) * 0.01, lift: Math.min(1.5, Math.max(-1.5, orbit.lift + (moved.clientY - y) * 0.01)) };
      [x, y] = [moved.clientX, moved.clientY];
      frame();
    };
    stageCanvas.addEventListener('pointermove', move);
    stageCanvas.addEventListener('pointerup', () => stageCanvas.removeEventListener('pointermove', move), { once: true });
  });
  stageCanvas.tabIndex = 0;
  stageCanvas.addEventListener('keydown', event => {
    const step = { ArrowLeft: [0.1, 0], ArrowRight: [-0.1, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[event.key];
    if (!step || shown?.kind !== 'mesh') return;
    event.preventDefault();
    orbit = { turn: orbit.turn + step[0], lift: Math.min(1.5, Math.max(-1.5, orbit.lift + step[1])) };
    frame();
  });
}
wire();
start();

// A link carries the source, deflated, after the #.
async function pack(text) {
  const bytes = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
async function unpack(code) {
  const bytes = Uint8Array.from(atob(code.replaceAll('-', '+').replaceAll('_', '/')), letter => letter.charCodeAt(0));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
}
$('share').addEventListener('click', async () => {
  history.replaceState(null, '', `#code=${await pack(source.value)}`);
  try {
    await navigator.clipboard.writeText(location.href);
    $('share').textContent = 'Link copied';
  } catch {
    $('share').textContent = 'Link is in the address bar';
  }
  setTimeout(() => { $('share').textContent = 'Copy link'; }, 2000);
});

example.replaceChildren(...examples.map(([name], index) => Object.assign(document.createElement('option'), { textContent: name, value: index })));
example.addEventListener('change', () => {
  source.value = examples[example.value][1];
  history.replaceState(null, '', location.pathname);
  time.value = 0;
  target.replaceChildren();
  stale();
  run();
});

source.value = examples[0][1];
const code = new URLSearchParams(location.hash.slice(1)).get('code');
if (code) {
  try {
    source.value = await unpack(code);
    example.selectedIndex = -1;
  } catch {
    note.textContent = 'This link could not be read, so the first example is shown.';
  }
}
run();
requestAnimationFrame(tick);
window.riffglassPlayground = { ready: true };
