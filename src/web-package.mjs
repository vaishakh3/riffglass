import { coreTools, createCore } from './core.mjs';
import { createCollision3d } from './collision3d.mjs';
import { createGraphics } from './graphics.mjs';
import { createChaseEngine } from './chase.mjs';
import { createTopEngine } from './top.mjs';
import { createWebGLBatch } from './webgl-batch.mjs';
import { startPlayer } from './player.mjs';
import { createGamePictureKey, startAuthoredPlayer } from './authored-player.mjs';
import { createStageRenderer } from './stage-gl.mjs';
import { createGameSaveCodec, createGameSaveSlot } from './game-saves.mjs';
import { createGameAudio, synthesizeSound } from './web-audio.mjs';
import { createGameInput, maxAuthoredRecordingTicks } from './game-input.mjs';
import { mountGameControls } from './game-controls.mjs';
import { rallyWords } from './messages.mjs';

// Builds the page of a game. `read` returns the text of a file beside this one, so the same code packages a game
// from disk in the command and from memory in the browser playground.
export const webFiles = [...Object.keys(coreTools).map(file => `./${file}`), './game-controls.css', './game-controls.html', './player.html', './authored-player.html'];

// The sky table takes a page tens of milliseconds to work out, so a stage game carries the finished one.
let sky;
function skyTable() {
  sky ??= btoa(String.fromCharCode(...new Uint8Array(createGraphics().skyReflectance().buffer)));
  return `new Float32Array(Uint8Array.from(atob("${sky}"), letter => letter.charCodeAt(0)).buffer)`;
}

// A page opens its packed images before the game starts: inflate, add each pixel's left neighbour back, and put the
// opaque fourth channel back. The result is the same text a page with unpacked images carries.
export async function openImages(list) {
  const open = async image => {
    if (image.packed === undefined) return image;
    const stream = new Blob([Uint8Array.from(atob(image.packed), letter => letter.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('deflate'));
    const colors = new Uint8Array(await new Response(stream).arrayBuffer());
    const row = image.width * 3;
    let text = '';
    for (let from = 0; from < colors.length; from += row) {
      const pixels = new Uint8Array(image.width * 4);
      for (let at = 0; at < row; at++) {
        const to = (at / 3 | 0) * 4 + at % 3;
        pixels[to] = colors[from + at] + (at < 3 ? 0 : pixels[to - 4]);
        pixels[to | 3] = 255;
      }
      text += String.fromCharCode(...pixels);
    }
    return Object.fromEntries(Object.entries(image).map(([name, value]) => name === 'packed' ? ['rgba', btoa(text)] : [name, value]));
  };
  return Promise.all(list.map(open));
}

// An opaque image is written as the zlib stream of its colors, each less the color to its left in its row.
export function packImage(image, deflate) {
  if (!deflate || typeof image?.rgba !== 'string' || image.width > 8192) return image;
  const text = atob(image.rgba);
  if (text.length !== image.width * image.height * 4) return image;
  const colors = new Uint8Array(text.length / 4 * 3);
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (at % 4 === 3) { if (code !== 255) return image; continue; }
    colors[(at >> 2) * 3 + at % 4] = code - ((at >> 2) % image.width ? text.charCodeAt(at - 4) : 0);
  }
  const packed = btoa(Array.from(deflate(colors), code => String.fromCharCode(code)).join(''));
  if (packed.length >= image.rgba.length) return image;
  return Object.fromEntries(Object.entries(image).map(([name, value]) => name === 'rgba' ? ['packed', packed] : [name, value]));
}

// `deflate` returns a zlib stream of its bytes; without one, images are written as they are.
export function createWebPackage(read, core, deflate) {
  // The mesh modules import nothing, so each runs in the page as its source with the exports returned by name.
  const tools = `({synthesizeSound, ${Object.entries(coreTools).map(([file, names]) =>
    `...(() => {\n${read(`./${file}`).replace(/^export /gm, '')}\nreturn { ${names.join(', ')} };\n})()`).join(', ')}})`;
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
    const shared = core.packTextureMeshes(bank.map(([, mesh]) => mesh));
    const named = [...textures];
    const images = [...named.map(([, image]) => image), ...shared.textures ?? []].map(image => packImage(image, deflate));
    const assets = `named.map(([path], at) => [path, images[at]]), models`;
    const withAssets = start => `(async (named, models, images) => {
  const synthesizeSound = ${synthesizeSound};
  images = await (${openImages})(images);
  const by = new Map(images.slice(named.length).map(image => [image.id, image]));
  for (const [, parts] of models) for (const part of parts) for (const name of ${JSON.stringify(core.mapNames)}) if (typeof part[name] === 'string') part[name] = by.get(part[name]);
  ${start}
})(${escape(JSON.stringify(named.map(([path]) => [path])))}, ${escape(JSON.stringify(bank.map(([path], at) => [path, shared.meshes[at]])))}, ${escape(JSON.stringify(images))});`;
    const runtime = `(${createCore})(${createCollision3d}, ${tools})`;
    if (value.kind === 'grid' || value.kind === 'stage') {
      // A grid only draws rectangles on a 2D canvas. Keep WebGL, the fallback rasterizer
      // and the precomputed sky reflectance table out of its offline page.
      const renderer = value.kind === 'stage' ? `(${createGraphics})(undefined, ${skyTable()}), ${createStageRenderer}` : 'undefined, undefined';
      return credited(authoredShell).replace('/* RIFFGLASS_BOOT */', () =>
        withAssets(`(${startAuthoredPlayer})(${escape(JSON.stringify(value.id))}, ${JSON.stringify(value.version)}, ${escape(language)}, ${escape(JSON.stringify(sounds))}, ${runtime}, ${renderer}, ${createGameSaveCodec}, ${createGameSaveSlot}, (sounds, unavailable) => (${createGameAudio})(sounds, unavailable, synthesizeSound), (${createGameInput})(false), ${mountGameControls}, ${maxAuthoredRecordingTicks}, ${assets}, ${createGamePictureKey}, ${escape(JSON.stringify(locales.map(({ locale, name, messages, ui }) => ({ locale, name, messages, ui }))))});`));
    }
    const viewEngine = value.view === 'top' ? createTopEngine : createChaseEngine;
    const { meshes: [mesh, gameMesh, arch] } = core.packTextureMeshes([value.mesh, value.gameMesh, value.arch]);
    return credited(rallyShell).replace('/* RIFFGLASS_BOOT */', () =>
      withAssets(`(${startPlayer})(${escape(JSON.stringify({ ...value, mesh, gameMesh, arch }))}, ${escape(language)}, ${runtime}, (${createGraphics})(), ${createWebGLBatch}, ${viewEngine}, (${createGameInput})(true), ${mountGameControls}, ${assets}, ${escape(JSON.stringify(locales.map(({ locale, name, ui }) => ({ locale, name, ui }))))}, ${JSON.stringify(rallyWords)});`));
  }
}
