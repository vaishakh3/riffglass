import { targetTextures } from './image-input.mjs';
import { methods } from './builtins.mjs';
import { coreTools, createCore } from './core.mjs';
import { createCollision3d } from './collision3d.mjs';
import { createGraphics } from './graphics.mjs';
import { createMorphTargets } from './morph-stream.mjs';
import { createAnisotropy } from './anisotropy.mjs';
import { createSphereShadows } from './sphere-shadows.mjs';
import { createThinFilm } from './thin-film.mjs';
import { createPanels, panelFit } from './panels.mjs';
import { createUnderwater } from './underwater.mjs';
import { createMist } from './mist.mjs';
import { createChaseEngine } from './chase.mjs';
import { createTopEngine } from './top.mjs';
import { createWebGLBatch } from './webgl-batch.mjs';
import { startPlayer } from './player.mjs';
import { createGamePictureKey, startAuthoredPlayer } from './authored-player.mjs';
import { createStageRenderer } from './stage-gl.mjs';
import { createGPUStage } from './stage-gpu.mjs';
import { stageWGSL } from './stage-wgsl.mjs';
import { createGPUWaves } from './wave-gpu.mjs';
import { waterGrid, waterPulses } from './waves.mjs';
import { createGameSaveCodec, createGameSaveSlot } from './game-saves.mjs';
import { createGameAudio, synthesizeSound } from './web-audio.mjs';
import { createGameInput, maxAuthoredRecordingTicks } from './game-input.mjs';
import { mountGameTitle } from './game-title.mjs';
import { mountGameControls, watchViewport } from './game-controls.mjs';
import { rallyWords } from './messages.mjs';

// Builds the page of a game. `read` returns the text of a file beside this one, so the same code packages a game
// from disk in the command and from memory in the browser playground.
export const webPages = ['./game-controls.css', './game-controls.html', './player.html', './authored-player.html', './game-title.html', './game-title.css'];
export const webFiles = [...Object.keys(coreTools).map(file => `./${file}`), ...webPages];


// The sky table takes a page tens of milliseconds to work out, so a stage game carries the finished one.
let sky;
function skyTable() {
  sky ??= btoa(String.fromCharCode(...new Uint8Array(createGraphics().skyReflectance().buffer)));
  return `new Float32Array(Uint8Array.from(atob("${sky}"), letter => letter.charCodeAt(0)).buffer)`;
}

export function assetBytes(text) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text);
  const raw = atob(text);
  const data = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
  return data;
}

// Reverse the row deltas and put the opaque fourth channel back. A sky's fourth
// channel is a per-pixel exponent, so it goes through the same predictor as RGB.
export async function openImages(list) {
  const open = async image => {
    const sky = image.packedSky !== undefined;
    const field = sky ? 'packedSky' : 'packed';
    const packed = image[field];
    if (packed === undefined) return image;
    // Legacy interleaved deltas have no prefix. A colon is outside Base64.
    const layout = packed[1] === ':' ? packed.slice(0, 2) : '';
    const planar = layout === 'p:', raw = layout === 'r:', green = layout === 'g:';
    if (layout && !planar && (sky || !(raw || green))) throw new Error('Unexpected game image layout.');
    const stream = new Blob([assetBytes(packed.slice(layout.length))]).stream().pipeThrough(new DecompressionStream('deflate'));
    const colors = new Uint8Array(await new Response(stream).arrayBuffer());
    const { width, height } = image;
    if (colors.length !== width * height * (sky ? 4 : 3)) throw new Error('Game image has the wrong dimensions.');
    const pixels = sky && !planar ? colors : new Uint8Array(width * height * 4);
    const step = planar ? width * height : 1;
    const stride = planar ? 1 : sky ? 4 : 3;
    for (let y = 0, at = 0, i = 0; y < height; y++) {
      let r = 0, g = 0, b = 0, e = 0;
      for (let x = 0; x < width; x++, at += stride) {
        const dg = colors[at + step], add = green ? dg : 0;
        if (raw) r = g = b = 0;
        pixels[i++] = r += colors[at] + add;
        pixels[i++] = g += dg;
        pixels[i++] = b += colors[at + 2 * step] + add;
        pixels[i++] = sky ? e += colors[at + 3 * step] : 255;
      }
    }
    // Rendering can upload these bytes directly. Only a texture operation
    // or serialization needs the conventional base64 spelling.
    const name = sky ? 'rgbe' : 'rgba';
    const opened = Object.fromEntries(Object.entries(image).map(([key, value]) => key === field ? [name, ''] : [key, value]));
    Object.defineProperty(opened, 'decoded', { value: pixels });
    let encoded;
    return Object.defineProperty(opened, name, { enumerable: true, get() {
      if (encoded !== undefined) return encoded;
      if (pixels.toBase64) return encoded = pixels.toBase64();
      let raw = '';
      for (let at = 0; at < pixels.length; at += 16384) raw += String.fromCharCode(...pixels.subarray(at, at + 16384));
      return encoded = btoa(raw);
    } });
  };
  return Promise.all(list.map(open));
}

function encodeBytes(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let text = '';
  for (let i = 0; i < bytes.length; i += 16384) text += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(text);
}

// Compare planar deltas (p), RGB deltas relative to green (g) and plain
// RGB (r). A material map often has unrelated channels, while a color
// texture can share large changes in brightness across all three.
function imageLayout(colors, text, sky, layout, start, count) {
  const stride = sky ? 4 : 3;
  const result = new Uint8Array(count * stride);
  for (let i = 0; i < count; i++) {
    const at = stride * (start + i);
    if (layout === 'p:') {
      for (let c = 0; c < stride; c++) result[c * count + i] = colors[at + c];
    } else if (layout === 'g:') {
      result[3 * i] = colors[at] - colors[at + 1];
      result[3 * i + 1] = colors[at + 1];
      result[3 * i + 2] = colors[at + 2] - colors[at + 1];
    } else {
      for (let c = 0; c < 3; c++) result[3 * i + c] = text.charCodeAt(4 * (start + i) + c);
    }
  }
  return result;
}

// Sample at most 16K pixels. Try only the winning alternative at full
// resolution and keep it only if the measured gain covers decoder overhead.
function alternativeImage(colors, text, sky, deflate, baseline) {
  const total = text.length / 4;
  if (total < 8192 || total > 1024 * 1024) return;
  const count = Math.min(total, 16384);
  const start = (total - count) >> 1, stride = sky ? 4 : 3;
  let best = count === total ? baseline : deflate(colors.subarray(stride * start, stride * (start + count)));
  let choice;
  for (const layout of sky ? ['p:'] : ['p:', 'g:', 'r:']) {
    const sample = deflate(imageLayout(colors, text, sky, layout, start, count));
    if (sample.length < best.length) {
      choice = layout;
      best = sample;
    }
  }
  if (!choice) return;
  const bytes = count === total ? best : deflate(imageLayout(colors, text, sky, choice, 0, total));
  if (bytes.length + 1024 < baseline.length) return choice + encodeBytes(bytes);
}

// Write each channel less its value to the left, then deflate. Keep an image
// verbatim if the result would be larger or it has non-opaque alpha.
export function packImage(image, deflate) {
  const sky = typeof image?.rgbe === 'string';
  const field = sky ? 'rgbe' : 'rgba';
  if (!deflate || typeof image?.[field] !== 'string' || image.width > 8192) return image;
  const text = atob(image[field]);
  if (text.length !== image.width * image.height * 4) return image;
  const colors = new Uint8Array(sky ? text.length : text.length / 4 * 3);
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (!sky && at % 4 === 3) { if (code !== 255) return image; continue; }
    colors[sky ? at : (at >> 2) * 3 + at % 4] = code - ((at >> 2) % image.width ? text.charCodeAt(at - 4) : 0);
  }
  const bytes = deflate(colors);
  const alternate = alternativeImage(colors, text, sky, deflate, bytes);
  if (!alternate && bytes.length >= text.length) return image;
  const packed = alternate ?? encodeBytes(bytes);
  if (packed.length >= image[field].length) return image;
  return Object.fromEntries(Object.entries(image).map(([name, value]) => name === field ? [sky ? 'packedSky' : 'packed', packed] : [name, value]));
}

// Group equal corner values without welding attribute seams. Positions,
// normals, UVs, tangents and skin weights have independent indices.
function indexCorners(rows) {
  if (!Array.isArray(rows) || rows.length < 16) return rows;
  const values = [], slots = new Map();
  let corners = 0, previous = 0;
  // Neighboring faces tend to reuse recent slots. Restart the running
  // index for each attribute and part, retaining every face boundary.
  const deltas = rows.map(face => face.map(value => {
    const key = JSON.stringify(value);
    corners++;
    if (!slots.has(key)) { slots.set(key, values.length); values.push(value); }
    const next = slots.get(key), change = next - previous;
    previous = next;
    return change;
  }));
  return values.length * 4 < corners * 3 ? { values, deltas } : rows;
}

// The image list is shared across procedural, imported and baked meshes.
// The model payload keeps all attributes in the engine's numeric precision.
export function packGameAssets(core, textures, meshes, deflate, textureProfile) {
  const { charge } = targetTextures(textureProfile, { browser: true });
  const images = [], ids = new Map();
  function imageSlot(image, embedded = false) {
    const key = image.id ?? image;
    if (!ids.has(key)) {
      charge(image.width, image.height, undefined, embedded);
      ids.set(key, images.length);
      images.push(packImage(image, deflate));
    }
    return ids.get(key);
  }
  const named = [...textures].map(([key, image]) => [key, imageSlot(image)]);
  const skins = [], slots = new Map();
  // Repeated UVs or other attributes can be megabytes apart, beyond the
  // compressor's window. Intern complete tables by exact serialized value.
  // Count each use against the budget, including references to prior rows.
  const attributes = [], dictionary = new Map();
  let space = 8 << 20;
  function attribute(part, name) {
    const table = indexCorners(part[name]);
    if (!table?.deltas || table.deltas.length < 32 || space < 256) return table;
    const text = JSON.stringify(table);
    if (text.length > space) return table;
    space -= text.length;
    const first = dictionary.get(text);
    if (!first) {
      dictionary.set(text, { part, name });
      return table;
    }
    // Only repeated attributes pay the cost of a second parse.
    if (first.slot === undefined) {
      first.slot = attributes.length;
      attributes.push(text);
      first.part[first.name] = first.slot;
    }
    return first.slot;
  }
  const models = [...meshes].map(([key, mesh]) => [key, mesh.map(part => {
    const packed = { ...part };
    if (part.skin) {
      if (!slots.has(part.skin)) { slots.set(part.skin, skins.length); skins.push(part.skin); }
      packed.skin = slots.get(part.skin);
    }
    for (const name of core.mapNames) if (part[name]) packed[name] = imageSlot(part[name], true);
    for (const name of ['polygons', 'uvs', 'uvs1', 'colors', 'normals', 'tangents', 'bind']) if (part[name]) packed[name] = attribute(packed, name);
    return packed;
  })]);
  dictionary.clear();
  // A rest mesh is also a language value. Keep it in double precision
  // for edits, collision queries and software rendering. Both GPU backends
  // can share this optional upload copy. Bound the extra work and storage.
  const draws = [];
  let graphics, triangles = 65_536, remaining = 8 * 1024 * 1024;
  const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  if (core.prepareSkin && littleEndian) for (const [key, mesh] of meshes) {
    const skin = mesh[0]?.skin;
    if (!skin || mesh.some(part => part.skin !== skin || part.mirror) || core.triangleCount(mesh) > triangles) continue;
    triangles -= core.triangleCount(mesh);
    graphics ??= createGraphics();
    const geometry = core.prepareSkin(mesh);
    const { vertices, indices, paint, ranges, ...layout } = graphics.skinBuffers(geometry);
    const short = indices.BYTES_PER_ELEMENT === 2;
    const size = vertices.byteLength + indices.byteLength;
    if (size > remaining) continue;
    remaining -= size;
    // Encode joint IDs as raw bytes, even if their bit pattern is a NaN.
    const bytes = array => encodeBytes(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
    draws.push([key, { ...layout, short, vertices: bytes(vertices), indices: bytes(indices),
      boxes: graphics.skinBoxes(geometry),
      paint: paint && Object.fromEntries(Object.entries(paint).map(([name, value]) => [name, [...value]])),
      ranges: ranges.map(source => {
        const range = { ...source };
        for (const name of core.mapNames) if (range[name]) range[name] = imageSlot(range[name], true);
        return range;
      }),
    }]);
  }
  const payload = { models, skins, draws, ...(attributes.length && { attributes }) };
  if (deflate && models.length) {
    const raw = new TextEncoder().encode(JSON.stringify(payload));
    const bytes = deflate(raw);
    if (bytes.length * 4 < raw.length * 3) {
      return { named, images, data: encodeBytes(bytes) };
    }
  }
  return { named, images, data: payload };
}

// Also runs verbatim in the standalone player. Images and meshes can
// decompress at the same time, before the first simulation tick.
export async function openGameAssets({ named, images: encoded, data }, maps) {
  async function readModels() {
    if (typeof data !== 'string') return data;
    const stream = new Blob([assetBytes(data)]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Response(stream).json();
  }
  const [images, { models, skins, draws, attributes }] = await Promise.all([openImages(encoded), readModels()]);
  let space = 8 << 20;
  for (const [, mesh] of models) for (const part of mesh) {
    if (typeof part.skin === 'number') part.skin = skins[part.skin];
    for (const name of maps) if (typeof part[name] === 'number') part[name] = images[part[name]];
    for (const name of ['polygons', 'uvs', 'uvs1', 'colors', 'normals', 'tangents', 'bind']) {
      let table = part[name];
      if (typeof table === 'number') {
        const text = attributes?.[table];
        if (!Number.isInteger(table) || table < 0 || typeof text !== 'string' || text.length > space) throw new Error('Invalid game attribute reference.');
        space -= text.length;
        // Parse once per owner so independent channels never alias each other.
        table = JSON.parse(text);
      }
      if (table?.deltas) {
        let slot = 0;
        for (const face of table.deltas) for (let i = 0; i < face.length; i++) {
          slot += face[i];
          if (!Number.isInteger(slot) || slot < 0 || slot >= table.values.length) throw new Error('Invalid game corner index.');
          face[i] = table.values[slot];
        }
        part[name] = table.deltas;
      } else if (table?.indices) {
        for (const face of table.indices) for (let i = 0; i < face.length; i++) face[i] = table.values[face[i]];
        part[name] = table.indices;
      }
    }
  }
  if (draws?.length && new Uint8Array(new Uint16Array([1]).buffer)[0] === 1) {
    const bank = new Map(models);
    for (const [key, { short, indices, vertices, ...buffers }] of draws) {
      for (const range of buffers.ranges) for (const name of maps) {
        if (typeof range[name] === 'number') range[name] = images[range[name]];
      }
      buffers.vertices = new Float32Array(assetBytes(vertices).buffer);
      const order = assetBytes(indices).buffer;
      buffers.indices = short ? new Uint16Array(order) : new Uint32Array(order);
      // Unposed and animated instances need separate GPU cache keys.
      const mesh = bank.get(key), drawMesh = mesh.slice();
      Object.defineProperty(drawMesh, 'skinBuffers', { value: buffers });
      Object.defineProperty(mesh, 'drawMesh', { value: drawMesh });
    }
  }
  return { textures: named.map(([key, slot]) => [key, images[slot]]), models };
}

// Include an optional geometry module when any reachable declaration can call it.
// The plan contains all branches, including input-dependent code that may only run
// late in a game. Leave unlisted modules in the package by default.
const pickingOps = ['Scene3D.pick', 'Scene3D.raycast'];
const screenOps = [...pickingOps, 'View3D.project', 'View3D.unproject'];
const operations = {
  'clip-editor.mjs': ['method.Clip', 'method.Take', 'method.AudioLevels', 'method.Events'],
  'ray-index.mjs': pickingOps,
  'picking.mjs': screenOps,
  'turntable.mjs': ['turntable', 'orbit'],
  'scene-lighting.mjs': ['turntable', 'orbit', ...Object.keys(methods.Scene3D).filter(key => key !== 'pick' && key !== 'raycast' && key !== 'withInstances'), 'withPanelTrack'],
  'fields.mjs': ['fieldValue', 'fieldInput', 'colorField', 'rgbField', 'noiseField', 'surface', 'bakeSurface', 'withSurface', 'vertexColors', 'displaced', 'warped'],
  'csg.mjs': ['union', 'subtract', 'intersect'],
  'unwrap.mjs': ['unwrap', 'unwrapShade'],
  'simplify.mjs': ['simplify'],
  'deform.mjs': ['displaced', 'warped'],
  'curves.mjs': ['curve3d', 'pointAt', 'tangentAt', 'tube', 'sweep'],
  'loft.mjs': ['loft', 'sweep'],
  'rounded-box.mjs': ['roundedBox'],
  'terrain.mjs': ['heightField'],
  'object-grid.mjs': ['objectGrid'],
  'ground-walk.mjs': ['walkOn'],
  'sphere-motion.mjs': ['sphereBody', 'castSphere', 'overlapSphere', 'simulateSpheres', 'method.SphereBody'],
  'waves.mjs': ['waving', 'stepped', 'floating'],
  'shape-motion.mjs': ['withShape', 'withShapeClip', 'loopClip', 'morphNormals', 'shaped', 'shaping', 'meshFile'],
  'skin-motion.mjs': ['playing', 'withWeights'],
  'skeleton.mjs': ['skeleton', 'withWeights', 'jointMotion', 'skinned', 'posed', 'withClip', 'withShapeClip', 'playing', 'motion', 'meshFile'],
  'bake.mjs': ['raised', 'occlusion', 'checker', 'stripes', 'bricks', 'noise', 'relief', 'ripples', 'sunlit'],
};
const physics = ['colliders', 'boxCollider', 'body', 'walker', 'rampColliders', 'meshColliders', 'collisionWorld'];

// Only the stand-alone page needs this form. Keep the source program and its
// fingerprint intact. The evaluator uses bound arguments (in evaluation order,
// including defaults), never the duplicate syntax tree under args or callee.
// A JSON string also avoids compiling thousands of JS object literals on load.
function playerProgram(language) {
  const text = JSON.stringify(JSON.parse(language), function (key, value) {
    if ((key === 'args' || key === 'callee') && Array.isArray(this.bound) &&
        ['call', 'method', 'emit', 'sound-cue'].includes(this.kind)) return undefined;
    return value;
  });
  return "JSON.parse('" + text.replace(/[\\']/g, '\\$&') + "')";
}

// `deflate` returns a zlib stream of its bytes; without one, images are written as they are.
export function createWebPackage(read, core, deflate) {
  // The mesh modules import nothing, so each runs in the page as its source with the exports returned by name.
  const modules = Object.entries(coreTools).map(([file, names]) => [file,
    `...(() => {\n${read(`./${file}`).replace(/^export /gm, '')}\nreturn { ${names.join(', ')} };\n})()`]);
  const controlStyle = read('./game-controls.css');
  const controlMarkup = read('./game-controls.html');
  const shell = path => read(path).replace('/* RIFFGLASS_INPUT_STYLE */', () => controlStyle)
    .replace('<!-- RIFFGLASS_INPUT_CONTROLS -->', () => controlMarkup);
  const rallyShell = shell('./player.html');
  const authoredShell = shell('./authored-player.html');

  // `copyright` is the project's credit line, written into the page's head where a viewer of its source finds it.
  // A player finds the same credits under the game, in a list that opens without script. A source address is text, not a link, so the page still leads nowhere.
  return function webPackage(plan, copyright) {
    const text = string => string.replace(/[&<>"]/g, sign => `&#${sign.charCodeAt(0)};`);
    const { legal } = plan;
    const rows = !legal ? [] : [[legal.author, legal.license].filter(Boolean).join(', '),
      ...(legal.credits ?? []).map(({ path, title, author, license, source }) =>
        `${title ?? path}${author ? ` by ${author}` : ''}, ${license}${source ? `, ${source}` : ''}`)].filter(Boolean);
    const credits = rows.length ? `<details id="credits" style="margin-top:12px;font-size:.85rem"><summary style="cursor:pointer;min-height:24px">Credits</summary><ul style="margin:8px 0 0;padding-left:20px;overflow-wrap:anywhere">${
      rows.map(row => `<li>${text(row)}</li>`).join('')}</ul></details>\n` : '';
    const credited = page => (copyright ? page.replace('<title>', () => `<meta name="copyright" content="${text(copyright)}">\n<title>`) : page)
      .replace('</main>', () => `${credits}</main>`);
    const { value, textures, locales = [] } = plan;
    const { language, meshes, usedNames } = plan.player ?? plan;
    const sounds = plan.sounds?.map(([id, sound]) => [id, plan.soundRecipes?.get(id) ?? sound]);
    const escape = string => string.replaceAll('<', '\\u003c');
    const program = escape(playerProgram(language));
    const packed = packGameAssets(core, textures, meshes, deflate, plan.textureProfile);
    const assets = 'textures, models';
    const open = meshes.size || packed.images.length
      ? `const assetBytes = ${assetBytes};
  const openImages = ${openImages};
  ${meshes.size ? `const { textures, models } = await (${openGameAssets})(${escape(JSON.stringify(packed))}, ${JSON.stringify(core.mapNames)});`
    : `const images = await openImages(${escape(JSON.stringify(packed.images))});
  const textures = ${escape(JSON.stringify(packed.named))}.map(([key, slot]) => [key, images[slot]]), models = [];`}`
      : 'const textures = [], models = [];';
    const withAssets = start => `(async () => {
  const synthesizeSound = ${synthesizeSound};
  ${open}
  ${start}
})();`;
    const uses = list => !list || !usedNames || list.some(name => usedNames.has(name));
    const tools = ['synthesizeSound', ...modules.filter(([file]) => uses(operations[file])).map(([, code]) => code)];
    const needsGraphics = value.kind === 'stage' || (value.kind === 'grid' && uses([...screenOps, 'uvRegion', 'withWeights', 'morphNormals', 'reflecting', 'vertexColors', 'displaced', 'warped']));
    if (needsGraphics) tools.push('createGraphics');
    const runtime = `(${createCore})(${uses(physics) ? createCollision3d : '() => ({})'}, { ${tools.join(', ')} })`;
    if (value.kind === 'grid' || value.kind === 'stage') {
      // A grid only draws rectangles on a 2D canvas. Keep WebGL, the fallback rasterizer
      // and the precomputed sky reflectance table out of its offline page.
      const targets = value.kind === 'stage' && (uses(['withShape', 'shaping']) ||
        [...meshes].some(([, mesh]) => mesh.some(part => part.shapes)));
      const films = uses(['iridescence']) || [...(meshes ?? [])].some(([, mesh]) => mesh.some(p => p.material?.iridescence));
      const brushed = uses(['brushed']) || [...(meshes ?? [])].some(([, mesh]) => mesh.some(p => p.material?.anisotropy));
      const shade = uses(['withShadowSphere']) ? `, (${createSphereShadows})()` : '';
      const grain = brushed ? `, (${createAnisotropy})()` : shade ? ', undefined' : '';
      const air = uses(['withMist']) ? `, (${createMist})()` : grain ? ', undefined' : '';
      const coating = films ? `, (${createThinFilm})()` : air ? ', undefined' : '';
      const panels = uses(['withPanel']) ? `, (${createPanels})("${panelFit}")` : coating ? ', undefined' : '';
      const medium = uses(['underwater']) ? `, (${createUnderwater})()` : panels ? ', undefined' : '';
      const renderer = value.kind === 'stage' ? `createGraphics(undefined, ${skyTable()}, undefined, runtime.fieldTools${medium}${panels}${coating}${air}${grain}${shade}), ${createStageRenderer}` : 'undefined, undefined';
      const solver = value.kind === 'stage' && uses(operations['waves.mjs']) ?
        `, waveSolver: device => (${createGPUWaves})(device, ${waterGrid}, ${waterPulses})` : '';
      const gpu = value.kind === 'stage' ? `, (canvas, graphics, onFailure) => (${createGPUStage})(canvas, graphics, ${stageWGSL}, { onFailure${solver} })` : '';
      const watch = value.presentation?.taps || uses(['input.pointing', 'input.pointerX', 'input.pointerY', 'input.pointerDown', 'input.pointerPressed']) ? watchViewport : 'undefined';
      const themed = value.presentation || value.result;
      const shell = themed ? authoredShell.replace('<html ', '<html class="opening" ')
        .replace('<!-- RIFFGLASS_PRESENTATION_STYLE -->', () => `<style>${read('./game-title.css')}</style>`)
        .replace('<!-- RIFFGLASS_PRESENTATION -->', () => read('./game-title.html')) : authoredShell;
      return credited(shell).replace('/* RIFFGLASS_BOOT */', () =>
        withAssets(`${targets ? `const createMorphTargets = ${createMorphTargets};` : ''}
${needsGraphics ? `const createGraphics = ${createGraphics};` : ''}
const runtime = ${runtime};
(${startAuthoredPlayer})(${escape(JSON.stringify(value.id))}, ${JSON.stringify(value.version)}, ${program}, ${escape(JSON.stringify(sounds))}, runtime, ${renderer}, ${createGameSaveCodec}, ${createGameSaveSlot}, (sounds, unavailable) => (${createGameAudio})(sounds, unavailable, synthesizeSound), (${createGameInput})(false), ${mountGameControls}, ${maxAuthoredRecordingTicks}, ${assets}, ${createGamePictureKey}, ${themed ? mountGameTitle : 'undefined'}, ${watch}, ${escape(JSON.stringify(locales.map(({ locale, name, messages, ui }) => ({ locale, name, messages, ui }))))}${gpu});`));
    }
    const viewEngine = value.view === 'top' ? createTopEngine : createChaseEngine;
    const { meshes: [mesh, gameMesh, arch] } = core.packTextureMeshes([value.mesh, value.gameMesh, value.arch]);
    return credited(rallyShell).replace('/* RIFFGLASS_BOOT */', () =>
      withAssets(`(${startPlayer})(${escape(JSON.stringify({ ...value, mesh, gameMesh, arch }))}, ${program}, ${runtime}, (${createGraphics})(), ${createWebGLBatch}, ${viewEngine}, (${createGameInput})(true), ${mountGameControls}, ${assets}, ${escape(JSON.stringify(locales.map(({ locale, name, ui }) => ({ locale, name, ui }))))}, ${JSON.stringify(rallyWords)});`));
  }
}
