import { compile, encodeProgram, reachable } from '../src/compiler.mjs';
import { createCore } from '../src/core.mjs';
import { createGraphics } from '../src/graphics.mjs';
import { createAnisotropy } from '../src/anisotropy.mjs';
import { createSphereShadows } from '../src/sphere-shadows.mjs';
import { thinFilm } from '../src/thin-film.mjs';
import { panelTools } from '../src/panels.mjs';
import { createUnderwater } from '../src/underwater.mjs';
import { createMist } from '../src/mist.mjs';
import { traceScene } from '../src/path-tracer.mjs';
import { freezeSurfaces } from '../src/freeze-surface.mjs';
import { createGlb } from '../src/glb.mjs';
import { importGlb, importGlbLights, importGlbViews } from '../src/gltf-import.mjs';
import { rotationTracks, weights } from '../src/skeleton.mjs';
import { createStageRenderer } from '../src/stage-gl.mjs';
import { bakeGameSounds } from '../src/game-audio.mjs';
import { createWebPackage, webFiles } from '../src/web-package.mjs';

// The engine writes files through a few of Node's Buffer functions; this is those, over a Uint8Array.
class Bytes extends Uint8Array {
  static alloc(size, fill = 0) { return new Bytes(size).fill(fill); }
  static allocUnsafe(size) { return new Bytes(size); }
  static from(value, offset, length) {
    if (typeof value === 'string') return Bytes.from(new TextEncoder().encode(value));
    if (value instanceof ArrayBuffer) return new Bytes(value, offset, length);
    const copy = new Bytes(value.length);
    copy.set(value);
    return copy;
  }
  static concat(list) {
    const joined = new Bytes(list.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of list) {
      joined.set(part, at);
      at += part.length;
    }
    return joined;
  }
  get view() { return new DataView(this.buffer, this.byteOffset, this.byteLength); }
  write(text, at = 0) { for (let index = 0; index < text.length; index++) this[at + index] = text.charCodeAt(index); }
  readUInt32LE(at = 0) { return this.view.getUint32(at, true); }
  writeUInt32BE(value, at = 0) { this.view.setUint32(at, value); }
  writeUInt32LE(value, at = 0) { this.view.setUint32(at, value, true); }
  writeInt16LE(value, at = 0) { this.view.setInt16(at, value, true); }
  copy(target, targetStart = 0, start = 0, end = this.length) { target.set(this.subarray(start, end), targetStart); }
  // Only ever asked for base64 here.
  toString() {
    let text = '';
    for (let at = 0; at < this.length; at += 0x8000) text += String.fromCharCode(...this.subarray(at, at + 0x8000));
    return btoa(text);
  }
}
globalThis.Buffer ??= Bytes;

// A zlib stream that stores its bytes without packing them: valid for any reader, and needs no compressor here.
function stored(bytes) {
  const blocks = Math.max(1, Math.ceil(bytes.length / 0xffff));
  const out = new Bytes(2 + bytes.length + blocks * 5 + 4);
  out.set([0x78, 0x01]);
  let [at, a, b] = [2, 1, 0];
  for (let block = 0; block < blocks; block++) {
    const part = bytes.subarray(block * 0xffff, (block + 1) * 0xffff);
    out.set([block === blocks - 1 ? 1 : 0, part.length & 255, part.length >> 8, ~part.length & 255, (~part.length >> 8) & 255], at);
    out.set(part, at + 5);
    at += 5 + part.length;
    for (const value of part) {
      a = (a + value) % 65521;
      b = (b + a) % 65521;
    }
  }
  out.writeUInt32BE(((b << 16) | a) >>> 0, at);
  return out;
}

const core = createCore();
const graphics = createGraphics(undefined, undefined, traceScene, core.fieldTools, createUnderwater(), panelTools, thinFilm, createMist(), createAnisotropy(), createSphereShadows());
const glb = createGlb({ Buffer: Bytes, deflate: stored, graphics, core, weights, rotationTracks, version: 'playground' });
// The page hands over its WebGL canvas once; software pictures go back to it as pixels.
let stage;
// The pages a game is packaged from, read once so packaging here is the same code as in the installed command.
const engineFolder = new URL('../src/', import.meta.url);
const pageFiles = new Map(await Promise.all(webFiles.map(async file => [file, await (await fetch(new URL(file, engineFolder))).text()])));
const webPackage = createWebPackage(file => pageFiles.get(file), core);

// What is on screen: a film with a clock, or a mesh the pointer turns.
let shown;
let orbit = { turn: 0.6, lift: 0.35 };

const nothing = what => (path, location) => {
  throw Object.assign(new Error(`The playground cannot read ${what}. Install Riffglass to use ${path ? JSON.stringify(path) : 'it'}.`), { code: 'RG401', location });
};

const missing = (path, what, location) => {
  throw Object.assign(new Error(`${JSON.stringify(path)} is not among the playground's files. Add ${what} with "Add files" and use the name it is listed under.`), { code: 'RG401', location });
};

// An id for an added image: the same pixels under the same name give the same id.
function imageId(name, { width, height, pixels }) {
  let mixed = 0x811c9dc5;
  for (let at = 0; at < pixels.length; at++) mixed = Math.imul(mixed ^ pixels[at], 0x01000193);
  return `file/${name}/${width}x${height}/${(mixed >>> 0).toString(16)}`;
}

// `files` are what the visitor added beside the code: other source files as text, images as pixels.
function evaluate(text, wanted, files = new Map()) {
  const program = compile('main.rg', (file, via) => {
    if (file === 'main.rg') return text;
    if (files.get(file)?.text === undefined) missing(file, 'the source file', via?.loc);
    return files.get(file).text;
  });
  const names = [...program.exports.keys()];
  if (!names.length) return { names, note: 'Add a line such as  export Thing to "thing.glb"  to see something.' };
  const item = program.exports.get(names.includes(wanted) ? wanted : names[0]);
  const declarations = [...reachable(program, item.id, item.settings)];
  // Use the compiler's type information and exact literal spans. Only
  // declarations referenced by the selected target can affect its preview.
  const active = declarations.filter(([, d]) => d.control).map(([id, d]) =>
    ({ id, type: d.type, control: d.control }));
  active.sort((a, b) => {
    const p = a.control.location, q = b.control.location;
    if (p.file !== q.file) return p.file === 'main.rg' ? -1 : q.file === 'main.rg' ? 1 : p.file.localeCompare(q.file);
    return p.line - q.line || p.column - q.column;
  });
  const preview = { names, name: item.name, controls: active.slice(0, 24), controlCount: active.length,
    types: names.map(name => program.exports.get(name).type) };
  const baked = new Map();
  const models = new Map();
  const evaluator = core.createEvaluator(declarations, {
    readTake: nothing('a take'), readMedia: nothing('media'), readSubtitles: nothing('subtitles'), readFont: nothing('a font'),
    readLights(path, name, location) {
      const model = files.get(path);
      if (!model?.glb) missing(path, 'the model (.glb)', location);
      return importGlbLights(Bytes.from(model.glb), location, name);
    },
    readView(path, name, location) {
      const model = files.get(path);
      if (!model?.glb) missing(path, 'the model (.glb)', location);
      const views = importGlbViews(Bytes.from(model.glb), location);
      const view = name === '' ? views[0] : views.find(item => item.name === name);
      if (!view) {
        throw Object.assign(new Error(views.length ? `No camera in ${path} is named ${JSON.stringify(name)}. It has: ${views.map(item => JSON.stringify(item.name)).join(', ').slice(0, 300)}.` : `${path} stores no camera.`), { code: 'RG443', location });
      }
      return view;
    },
    readMesh(path, location) {
      const model = files.get(path);
      if (!model?.glb) missing(path, 'the model (.glb)', location);
      if (!models.has(path)) {
        const bytes = Bytes.from(model.glb);
        // The page decoded the images inside the file when it was added; each is found again by where it sits in the file.
        models.set(path, importGlb(bytes, location, image => model.pictures.get(`${image.byteOffset - bytes.byteOffset}:${image.length}`), (width, height, pixels) => {
          const solid = Uint8Array.from(pixels);
          for (let at = 3; at < solid.length; at += 4) solid[at] = 255;
          let rgba = '';
          for (let at = 0; at < solid.length; at += 0x8000) rgba += String.fromCharCode(...solid.subarray(at, at + 0x8000));
          return { id: imageId(path, { width, height, pixels: solid }), width, height, rgba: btoa(rgba) };
        }));
      }
      return models.get(path);
    },
    readTexture(path, location) {
      const image = files.get(path);
      if (!image?.pixels) missing(path, 'the image', location);
      if (!baked.has(path)) {
        let rgba = '';
        for (let at = 0; at < image.pixels.length; at += 0x8000) rgba += String.fromCharCode(...image.pixels.subarray(at, at + 0x8000));
        baked.set(path, { id: imageId(path, image), width: image.width, height: image.height, rgba: btoa(rgba) });
      }
      return baked.get(path);
    },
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
    const soundRecipes = new Map();
    const page = webPackage({
      value: { ...value, id: item.id, version: 'playground' }, ...encodeProgram(declarations, evaluator),
      sounds: authored ? bakeGameSounds(declarations, evaluator, core, soundRecipes) : undefined, soundRecipes, textures: baked, meshes: models,
    });
    return { ...preview, page };
  }
  if (item.type === 'Mesh') {
    const frozen = freezeSurfaces([{ mesh: value }], core, (width, height, pixels) => {
      let rgba = '';
      for (let at = 0; at < pixels.length; at += 0x8000) rgba += String.fromCharCode(...pixels.subarray(at, at + 0x8000));
      return { id: imageId('field', { width, height, pixels }), width, height, rgba: btoa(rgba) };
    });
    const mesh = frozen.models[0].mesh;
    // Keep the main thread's inspector bounded. Only metadata crosses
    // the worker boundary, even for a model with hundreds of parts.
    const parts = mesh.slice(0, 24).map(part => ({
      key: part.key, color: part.color, texture: Boolean(part.texture),
      triangles: core.triangleCount([part]), metallic: part.material?.metallic ?? 0,
      roughness: part.material?.roughness ?? 0.8,
    }));
    const geometry = { parts, count: mesh.length, triangles: core.triangleCount(mesh), bounds: graphics.bounds(mesh) };
    return { ...preview, mesh, geometry };
  }
  if (item.type === 'Video') {
    const edit = core.timeline(value);
    return { ...preview, edit, duration: Number(edit.duration.n) / Number(edit.duration.d) };
  }
  return { ...preview, note: `${item.name} is a ${item.type.toLowerCase()}. The playground shows models, films and games; build this one with the installed riffglass command.` };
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

const [flatWidth, flatHeight] = [480, 270];
function paint(sample, draft) {
  if (sample.kind === 'scene3d' && !sample.tracing && stage) {
    stage.render(sample);
    return { lit: true };
  }
  const surface = draft ? graphics.raster(flatWidth / 3, flatHeight / 3) : graphics.raster(flatWidth, flatHeight);
  graphics.draw(surface, sample);
  return { lit: false, width: surface.width, height: surface.height, pixels: new Uint8ClampedArray(surface.pixels) };
}

const told = error => {
  const at = error.location ?? error.loc;
  if (!error.code) console.error(error);
  return { code: error.code, message: error.message, notes: error.notes ?? [], file: at?.file, line: at?.line, column: at?.column };
};

function frame(time, subject = shown, draft = false) {
  if (subject?.mesh) return paint(meshScene(subject.mesh), draft);
  if (!subject?.edit) return {};
  // The timeline is half-open. Rounding a scrub at 100% to milliseconds
  // would sample the exclusive end, including on very short clips.
  const at = core.mul(subject.edit.duration, core.decimal(Math.min(time, 0.999999999)));
  return { ...paint(subject.edit.sample(at), draft), at: core.asNumber(at) };
}

self.onmessage = ({ data }) => {
  const reply = (message, transfer = []) => self.postMessage({ id: data.id, draft: data.draft, ...message }, transfer);
  if (data.canvas) {
    try {
      stage = createStageRenderer(data.canvas, graphics);
    } catch (error) {
      console.warn(error);
    }
    return reply({ ready: true, webgl: Boolean(stage) });
  }
  if (data.download) {
    // The same GLB the installed command writes for this mesh, apart from how tightly its images are packed.
    try {
      const bytes = glb.encodeGlb(glb.meshBuffers(shown.mesh), shown.name);
      const file = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      return reply({ file, name: `${shown.name}.glb` }, [file]);
    } catch (error) {
      return reply({ error: told(error) });
    }
  }
  try {
    if (data.picture) {
      // Capture on the owning thread in the same task as the draw. The
      // compositor can lag and WebGL may discard a presented buffer.
      frame(data.time);
      const name = `${shown.name}.png`;
      return stage.canvas.convertToBlob({ type: 'image/png' }).then(
        picture => reply({ picture, name }), error => reply({ error: told(error) }));
    }
    let result;
    if (data.text !== undefined) {
      const { mesh, edit, ...rest } = evaluate(data.text, data.wanted, data.files);
      if (data.draft) {
        // A drag must never replace the scene used for downloads and playback.
        const drawn = frame(data.time ?? 0, { mesh, edit }, true);
        return reply({ drawn }, drawn.pixels ? [drawn.pixels.buffer] : []);
      }
      shown = { mesh, edit, duration: rest.duration, name: rest.name };
      result = { ...rest, kind: mesh ? 'mesh' : edit ? 'film' : rest.page ? 'game' : 'note' };
    }
    if (data.orbit) orbit = data.orbit;
    const drawn = frame(data.time ?? 0);
    if (!drawn.lit) return reply({ result, drawn }, drawn.pixels ? [drawn.pixels.buffer] : []);
    // Give the browser a chance to present. A worker frame is not a
    // guarantee that the page has received the new pixels yet.
    let sent = false;
    const send = () => {
      if (!sent) reply({ result, drawn });
      sent = true;
    };
    self.requestAnimationFrame?.(send);
    setTimeout(send, 100);
  } catch (error) {
    reply({ error: told(error) });
  }
};
// Messages sent while this module was still loading may be lost, so the page waits for this one.
self.postMessage({ loaded: true });
