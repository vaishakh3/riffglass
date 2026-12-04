import { compile, reachable } from '../src/compiler.mjs';
import { createCore } from '../src/core.mjs';
import { createGraphics } from '../src/graphics.mjs';
import { createStageRenderer } from '../src/stage-gl.mjs';
import { bakeGameSounds } from '../src/game-audio.mjs';
import { createWebPackage, webFiles } from '../src/web-package.mjs';
import { examples } from './examples.mjs';

// Baking a game's tones writes samples through Node's Buffer; this is the little of it that needs.
globalThis.Buffer ??= {
  alloc(size) {
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    return {
      writeInt16LE: (value, at) => view.setInt16(at, value, true),
      toString() {
        let text = '';
        for (let at = 0; at < size; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
        return btoa(text);
      },
    };
  },
};

const core = createCore();
const graphics = createGraphics();
const $ = id => document.getElementById(id);
const [source, problem, target, example, stageCanvas, flatCanvas, play, time, clock, note, gameFrame, transport] =
  ['source', 'problem', 'target', 'example', 'stage', 'flat', 'play', 'time', 'clock', 'note', 'game'].map($).concat(document.querySelector('.transport'));
const stage = createStageRenderer(stageCanvas, graphics, { preserveDrawingBuffer: true });
const flat = flatCanvas.getContext('2d');
// The pages a game is packaged from, read once so packaging here is the same code as in the installed command.
const engineFolder = new URL('../src/', import.meta.url);
const pageFiles = new Map(await Promise.all(webFiles.map(async file => [file, await (await fetch(new URL(file, engineFolder))).text()])));
const webPackage = createWebPackage(file => pageFiles.get(file), core);
const compilerMetadata = new Set(['loc', 'nameLoc', 'genericLoc', 'bindingLocations', 'annotationNames', 'resultNames', 'refs', 'typeRefs', 'effects', 'control']);

// What is on screen: a film with a clock, or a mesh the pointer turns.
let shown;
let playing = false;
let started = 0;
let orbit = { turn: 0.6, lift: 0.35 };

const nothing = what => (path, location) => {
  throw Object.assign(new Error(`The playground has no project files, so it cannot read ${what}. Install Riffglass to use ${path ? JSON.stringify(path) : 'it'}.`), { code: 'RG401', location });
};

function evaluate(text, wanted) {
  const program = compile('main.rg', file => {
    if (file !== 'main.rg') nothing('another source file')(file);
    return text;
  });
  const names = [...program.exports.keys()];
  if (!names.length) return { names, note: 'Add a line such as  export Thing to "thing.glb"  to see something.' };
  const item = program.exports.get(names.includes(wanted) ? wanted : names[0]);
  const declarations = [...reachable(program, item.id, item.settings)];
  const baked = new Map();
  const evaluator = core.createEvaluator(declarations, {
    readTake: nothing('a take'), readMedia: nothing('media'), readSubtitles: nothing('subtitles'), readFont: nothing('a font'),
    readMesh: nothing('a model file'), readTexture: nothing('an image'),
    bakeTexture(key, size, make) {
      if (!baked.has(key)) {
        const pixels = Uint8Array.from(make());
        for (let at = 3; at < pixels.length; at += 4) pixels[at] = 255;
        let rgba = '';
        for (let at = 0; at < pixels.length; at += 0x8000) rgba += String.fromCharCode(...pixels.subarray(at, at + 0x8000));
        baked.set(key, { id: key, width: size, height: size, rgba: btoa(rgba) });
      }
      return baked.get(key);
    },
  });
  if (item.type === 'Game') {
    for (const [id, declaration] of declarations) if (declaration.kind === 'input' && ['Texture', 'Mesh'].includes(declaration.type)) evaluator.evaluate(id);
  }
  const value = evaluator.evaluate(item.id);
  if (item.type === 'Game') {
    const authored = ['grid', 'stage'].includes(value.kind);
    if (authored) core.makeAuthoredGame(value, evaluator);
    const page = webPackage({
      value: { ...value, id: item.id, version: 'playground' }, language: JSON.stringify(declarations, (key, entry) => compilerMetadata.has(key) ? undefined : entry),
      sounds: authored ? bakeGameSounds(declarations, evaluator, core) : undefined, textures: baked, meshes: new Map(),
    });
    return { names, name: item.name, page };
  }
  if (item.type === 'Mesh') return { names, name: item.name, mesh: value };
  if (item.type === 'Video') {
    const edit = core.timeline(value);
    return { names, name: item.name, edit, duration: Number(edit.duration.n) / Number(edit.duration.d) };
  }
  return { names, name: item.name, note: `${item.name} is a ${item.type.toLowerCase()}. The playground shows models, films and games; build this one with the installed riffglass command.` };
}

// A mesh is shown from a camera that circles its middle at a distance that fits it.
function meshScene(mesh) {
  const box = graphics.bounds(mesh);
  const middle = box.map(([low, high]) => (low + high) / 2);
  const reach = Math.max(0.05, Math.hypot(...box.map(([low, high]) => high - low)) / 2);
  const far = reach / Math.sin(15 * Math.PI / 180) * 1.1;
  const eye = [middle[0] + far * Math.cos(orbit.lift) * Math.sin(orbit.turn), middle[1] + far * Math.sin(orbit.lift), middle[2] + far * Math.cos(orbit.lift) * Math.cos(orbit.turn)];
  const length = Math.hypot(1, 2, 1.5);
  return {
    kind: 'scene3d', view: { mode: 'perspective', eye, target: middle, size: 30 }, background: '#161a22',
    light: { toSun: [1 / length, 2 / length, 1.5 / length], sun: '#ffffff', sunStrength: 2, sky: '#cfe0ff', skyStrength: 0.6 },
    objects: [{ id: 'model', mesh, position: [0, 0, 0], yaw: 0, scale: 1 }],
  };
}

function paint(sample) {
  const lit = sample.kind === 'scene3d' && stage;
  stageCanvas.hidden = !lit;
  flatCanvas.hidden = Boolean(lit);
  if (lit) return stage.render(sample);
  const surface = graphics.raster(flatCanvas.width / 2, flatCanvas.height / 2);
  graphics.draw(surface, sample);
  const small = new OffscreenCanvas(surface.width, surface.height);
  small.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(surface.pixels.buffer, surface.pixels.byteOffset, surface.pixels.length), surface.width, surface.height), 0, 0);
  flat.drawImage(small, 0, 0, flatCanvas.width, flatCanvas.height);
}

function fail(error) {
  const at = error.location ?? error.loc;
  problem.className = 'bad';
  problem.textContent = `${error.code ? error.code + ' ' : ''}${at?.line ? `line ${at.line}: ` : ''}${error.message}${(error.notes ?? []).map(line => '\n' + line).join('')}`;
  problem.dataset.line = at?.line ?? '';
  problem.dataset.column = at?.column ?? '';
  if (!error.code) console.error(error);
}

function frame() {
  if (!shown) return;
  try {
    if (shown.mesh) paint(meshScene(shown.mesh));
    else if (shown.edit) {
      const at = Math.min(Number(time.value) * shown.duration, shown.duration - 1e-6);
      paint(shown.edit.sample(core.decimal(Math.max(0, Math.round(at * 1000) / 1000))));
      clock.textContent = `${at.toFixed(2)} / ${shown.duration.toFixed(2)} s`;
    }
  } catch (error) {
    playing = false;
    fail(error);
  }
}

function tick(now) {
  if (playing && shown?.edit) {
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

function run() {
  const began = performance.now();
  let result;
  try {
    result = evaluate(source.value, target.value);
  } catch (error) {
    return fail(error);
  }
  target.replaceChildren(...result.names.map(name => Object.assign(document.createElement('option'), { textContent: name, selected: name === result.name })));
  shown = result;
  transport.hidden = !result.edit;
  // A game is the page the installed command would package, run in a frame that cannot reach this page.
  gameFrame.hidden = !result.page;
  if (result.page) {
    stageCanvas.hidden = flatCanvas.hidden = true;
    gameFrame.srcdoc = result.page;
  } else if (gameFrame.srcdoc) gameFrame.removeAttribute('srcdoc');
  stageCanvas.classList.toggle('orbit', Boolean(result.mesh));
  note.textContent = result.note ?? (result.mesh ? 'Drag the picture to look around the model.' : result.page ? 'Select the game, then play with the keys it names. Editing the code starts it again.' : '');
  problem.className = '';
  problem.dataset.line = '';
  frame();
  if (problem.className !== 'bad') problem.textContent = `No problems. Compiled and drawn in ${Math.round(performance.now() - began)} ms.`;
  if (result.edit && !playing && time.value === '0') setPlaying(true);
}

let waiting;
source.addEventListener('input', () => {
  clearTimeout(waiting);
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
target.addEventListener('change', () => { time.value = 0; run(); });
play.addEventListener('click', () => setPlaying(!playing));
time.addEventListener('input', () => { setPlaying(false); frame(); });

stageCanvas.addEventListener('pointerdown', event => {
  if (!shown?.mesh) return;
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
  if (!step || !shown?.mesh) return;
  event.preventDefault();
  orbit = { turn: orbit.turn + step[0], lift: Math.min(1.5, Math.max(-1.5, orbit.lift + step[1])) };
  frame();
});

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
if (!stage) note.textContent = 'WebGL2 is not available here, so pictures are drawn in software and are slower.';
run();
requestAnimationFrame(tick);
window.riffglassPlayground = { ready: true };
