import { coreTools, createCore } from './core.mjs';
import { createCollision3d } from './collision3d.mjs';
import { createGraphics } from './graphics.mjs';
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
import { mountGameControls } from './game-controls.mjs';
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

// Reverse the row deltas and put the opaque fourth channel back. A sky's fourth
// channel is a per-pixel exponent, so it goes through the same predictor as RGB.
export async function openImages(list) {
  const open = async image => {
    const sky = image.packedSky !== undefined;
    const field = sky ? 'packedSky' : 'packed';
    const packed = image[field];
    if (packed === undefined) return image;
    const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(packed) : Uint8Array.from(atob(packed), letter => letter.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    const colors = new Uint8Array(await new Response(stream).arrayBuffer());
    const channels = sky ? 4 : 3;
    const row = image.width * channels;
    if (colors.length !== row * image.height) throw new Error('Game image has the wrong dimensions.');
    let text = '';
    const pixels = new Uint8Array(image.width * 4);
    for (let from = 0; from < colors.length; from += row) {
      for (let at = 0; at < row; at++) {
        const to = sky ? at : (at / 3 | 0) * 4 + at % 3;
        pixels[to] = colors[from + at] + (at < channels ? 0 : pixels[to - 4]);
        if (!sky) pixels[to | 3] = 255;
      }
      text += String.fromCharCode(...pixels);
    }
    return Object.fromEntries(Object.entries(image).map(([name, value]) => name === field ? [sky ? 'rgbe' : 'rgba', btoa(text)] : [name, value]));
  };
  return Promise.all(list.map(open));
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
  if (bytes.length >= text.length) return image;
  let result = '';
  for (let i = 0; i < bytes.length; i += 16384) result += String.fromCharCode(...bytes.subarray(i, i + 16384));
  const packed = btoa(result);
  if (packed.length >= image[field].length) return image;
  return Object.fromEntries(Object.entries(image).map(([name, value]) => name === field ? [sky ? 'packedSky' : 'packed', packed] : [name, value]));
}

// Include an optional geometry module when any reachable declaration can call it.
// The plan contains all branches, including input-dependent code that may only run
// late in a game. Leave unlisted modules in the package by default.
const operations = {
  'fields.mjs': ['fieldValue', 'fieldInput', 'colorField', 'rgbField', 'noiseField', 'surface', 'bakeSurface', 'withSurface'],
  'csg.mjs': ['union', 'subtract', 'intersect'],
  'unwrap.mjs': ['unwrap', 'unwrapShade'],
  'simplify.mjs': ['simplify'],
  'loft.mjs': ['loft'],
  'rounded-box.mjs': ['roundedBox'],
  'terrain.mjs': ['heightField'],
  'waves.mjs': ['waving', 'stepped', 'floating'],
  'skin-motion.mjs': ['playing', 'withWeights'],
  'skeleton.mjs': ['skeleton', 'jointMotion', 'skinned', 'posed', 'withClip', 'withShapeClip', 'playing', 'motion', 'meshFile'],
  'bake.mjs': ['raised', 'occlusion', 'checker', 'stripes', 'bricks', 'noise', 'relief', 'ripples', 'sunlit'],
};
const physics = ['colliders', 'boxCollider', 'body', 'walker', 'rampColliders', 'meshColliders', 'collisionWorld'];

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
    const { value, language, textures, meshes, locales = [] } = plan;
    const sounds = plan.sounds?.map(([id, sound]) => [id, plan.soundRecipes?.get(id) ?? sound]);
    const escape = string => string.replaceAll('<', '\\u003c');
    // An imported model's images are written once each and handed back to its parts as the page starts; a model
    // split into several parts would otherwise carry a copy of every image in each of them.
    const bank = [...meshes];
    const shared = core.packTextureMeshes(bank.map(([, mesh]) => mesh[0]?.skin && mesh.length > 1 ?
      mesh.map((part, i) => i && part.skin === mesh[0].skin ? { ...part, skin: 0 } : part) : mesh));
    const named = [...textures];
    const images = [...named.map(([, image]) => image), ...shared.textures ?? []].map(image => packImage(image, deflate));
    const assets = `named.map(([path], at) => [path, images[at]]), models`;
    const withAssets = start => `(async (named, models, images) => {
  const synthesizeSound = ${synthesizeSound};
  images = await (${openImages})(images);
  const by = new Map(images.slice(named.length).map(image => [image.id, image]));
  for (const [, parts] of models) for (const part of parts) {
    if (part.skin === 0) part.skin = parts[0].skin;
    for (const name of ${JSON.stringify(core.mapNames)}) if (typeof part[name] === 'string') part[name] = by.get(part[name]);
  }
  ${start}
})(${escape(JSON.stringify(named.map(([path]) => [path])))}, ${escape(JSON.stringify(bank.map(([path], at) => [path, shared.meshes[at]])))}, ${escape(JSON.stringify(images))});`;
    const uses = list => !list || !plan.usedNames || list.some(name => plan.usedNames.has(name));
    const tools = ['synthesizeSound', ...modules.filter(([file]) => uses(operations[file])).map(([, code]) => code)];
    const needsGraphics = value.kind === 'stage' || (value.kind === 'grid' && uses(['uvRegion', 'withWeights']));
    if (needsGraphics) tools.push('createGraphics');
    const runtime = `(${createCore})(${uses(physics) ? createCollision3d : '() => ({})'}, { ${tools.join(', ')} })`;
    if (value.kind === 'grid' || value.kind === 'stage') {
      // A grid only draws rectangles on a 2D canvas. Keep WebGL, the fallback rasterizer
      // and the precomputed sky reflectance table out of its offline page.
      const renderer = value.kind === 'stage' ? `createGraphics(undefined, ${skyTable()}, undefined, runtime.fieldTools), ${createStageRenderer}` : 'undefined, undefined';
      const solver = value.kind === 'stage' && uses(operations['waves.mjs']) ?
        `, waveSolver: device => (${createGPUWaves})(device, ${waterGrid}, ${waterPulses})` : '';
      const gpu = value.kind === 'stage' ? `, (canvas, graphics, onFailure) => (${createGPUStage})(canvas, graphics, ${stageWGSL}, { onFailure${solver} })` : '';
      const themed = value.presentation || value.result;
      const shell = themed ? authoredShell.replace('<html ', '<html class="opening" ')
        .replace('<!-- RIFFGLASS_PRESENTATION_STYLE -->', () => `<style>${read('./game-title.css')}</style>`)
        .replace('<!-- RIFFGLASS_PRESENTATION -->', () => read('./game-title.html')) : authoredShell;
      return credited(shell).replace('/* RIFFGLASS_BOOT */', () =>
        withAssets(`${needsGraphics ? `const createGraphics = ${createGraphics};` : ''}
const runtime = ${runtime};
(${startAuthoredPlayer})(${escape(JSON.stringify(value.id))}, ${JSON.stringify(value.version)}, ${escape(language)}, ${escape(JSON.stringify(sounds))}, runtime, ${renderer}, ${createGameSaveCodec}, ${createGameSaveSlot}, (sounds, unavailable) => (${createGameAudio})(sounds, unavailable, synthesizeSound), (${createGameInput})(false), ${mountGameControls}, ${maxAuthoredRecordingTicks}, ${assets}, ${createGamePictureKey}, ${themed ? mountGameTitle : 'undefined'}, ${escape(JSON.stringify(locales.map(({ locale, name, messages, ui }) => ({ locale, name, messages, ui }))))}${gpu});`));
    }
    const viewEngine = value.view === 'top' ? createTopEngine : createChaseEngine;
    const { meshes: [mesh, gameMesh, arch] } = core.packTextureMeshes([value.mesh, value.gameMesh, value.arch]);
    return credited(rallyShell).replace('/* RIFFGLASS_BOOT */', () =>
      withAssets(`(${startPlayer})(${escape(JSON.stringify({ ...value, mesh, gameMesh, arch }))}, ${escape(language)}, ${runtime}, (${createGraphics})(), ${createWebGLBatch}, ${viewEngine}, (${createGameInput})(true), ${mountGameControls}, ${assets}, ${escape(JSON.stringify(locales.map(({ locale, name, ui }) => ({ locale, name, ui }))))}, ${JSON.stringify(rallyWords)});`));
  }
}
