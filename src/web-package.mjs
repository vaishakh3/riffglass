import { coreTools, createCore } from './core.mjs';
import { createCollision3d } from './collision3d.mjs';
import { createGraphics } from './graphics.mjs';
import { createChaseEngine } from './chase.mjs';
import { createTopEngine } from './top.mjs';
import { createWebGLBatch } from './webgl-batch.mjs';
import { startPlayer } from './player.mjs';
import { startAuthoredPlayer } from './authored-player.mjs';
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

export function createWebPackage(read, core) {
  // The mesh modules import nothing, so each runs in the page as its source with the exports returned by name.
  const tools = `({${Object.entries(coreTools).map(([file, names]) =>
    `...(() => {\n${read(`./${file}`).replace(/^export /gm, '')}\nreturn { ${names.join(', ')} };\n})()`).join(', ')}})`;
  const controlStyle = read('./game-controls.css');
  const controlMarkup = read('./game-controls.html');
  const shell = path => read(path).replace('/* RIFFGLASS_INPUT_STYLE */', () => controlStyle)
    .replace('<!-- RIFFGLASS_INPUT_CONTROLS -->', () => controlMarkup);
  const rallyShell = shell('./player.html');
  const authoredShell = shell('./authored-player.html');

  return function webPackage(plan) {
    const { value, language, textures, meshes, locales = [] } = plan;
    const sounds = plan.sounds?.map(([id, sound]) => [id, plan.soundRecipes?.get(id) ?? sound]);
    const escape = string => string.replaceAll('<', '\\u003c');
    // An imported model's images are written once each and handed back to its parts as the page starts; a model
    // split into several parts would otherwise carry a copy of every image in each of them.
    const bank = [...meshes];
    const shared = core.packTextureMeshes(bank.map(([, mesh]) => mesh));
    const models = !shared.textures ? escape(JSON.stringify(bank)) :
      `((models, images) => { const by = new Map(images.map(image => [image.id, image])); for (const [, parts] of models) for (const part of parts) for (const name of ${JSON.stringify(core.mapNames)}) if (part[name]) part[name] = by.get(part[name]); return models; })(${escape(JSON.stringify(bank.map(([path], at) => [path, shared.meshes[at]])))}, ${escape(JSON.stringify(shared.textures))})`;
    const assets = escape(JSON.stringify([...textures])) + ', ' + models;
    const runtime = `(${createCore})(${createCollision3d}, ${tools})`;
    if (value.kind === 'grid' || value.kind === 'stage') {
      return authoredShell.replace('/* RIFFGLASS_BOOT */', () =>
        `(${startAuthoredPlayer})(${escape(JSON.stringify(value.id))}, ${JSON.stringify(value.version)}, ${escape(language)}, ${escape(JSON.stringify(sounds))}, ${runtime}, (${createGraphics})(undefined, ${skyTable()}), ${createStageRenderer}, ${createGameSaveCodec}, ${createGameSaveSlot}, (sounds, unavailable) => (${createGameAudio})(sounds, unavailable, ${synthesizeSound}), (${createGameInput})(false), ${mountGameControls}, ${maxAuthoredRecordingTicks}, ${assets}, ${escape(JSON.stringify(locales.map(({ locale, name, messages, ui }) => ({ locale, name, messages, ui }))))});`);
    }
    const viewEngine = value.view === 'top' ? createTopEngine : createChaseEngine;
    const { meshes: [mesh, gameMesh, arch] } = core.packTextureMeshes([value.mesh, value.gameMesh, value.arch]);
    return rallyShell.replace('/* RIFFGLASS_BOOT */', () =>
      `(${startPlayer})(${escape(JSON.stringify({ ...value, mesh, gameMesh, arch }))}, ${escape(language)}, ${runtime}, (${createGraphics})(), ${createWebGLBatch}, ${viewEngine}, (${createGameInput})(true), ${mountGameControls}, ${assets}, ${escape(JSON.stringify(locales.map(({ locale, name, ui }) => ({ locale, name, ui }))))}, ${JSON.stringify(rallyWords)});`);
  }
}
