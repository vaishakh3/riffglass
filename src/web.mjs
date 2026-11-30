import { readFileSync } from 'node:fs';
import { createCore } from './core.mjs';
import { createCollision3d } from './collision3d.mjs';
import { createGraphics } from './graphics.mjs';
import { createChaseEngine } from './chase.mjs';
import { createTopEngine } from './top.mjs';
import { createWebGLBatch } from './webgl-batch.mjs';
import { startPlayer } from './player.mjs';
import { startAuthoredPlayer } from './authored-player.mjs';
import { createStageRenderer } from './stage-gl.mjs';
import { createGameSaveCodec, createGameSaveSlot } from './game-saves.mjs';
import { createGameAudio } from './web-audio.mjs';

const shell = readFileSync(new URL('./player.html', import.meta.url), 'utf8');
const authoredShell = readFileSync(new URL('./authored-player.html', import.meta.url), 'utf8');

export function webPackage(plan) {
  const { value, language, sounds } = plan;
  const escape = string => string.replaceAll('<', '\\u003c');
  const runtime = `(${createCore})(${createCollision3d})`;
  if (value.kind === 'grid' || value.kind === 'stage') {
    return authoredShell.replace('/* RIFFGLASS_BOOT */', () =>
      `(${startAuthoredPlayer})(${escape(JSON.stringify(value.id))}, ${escape(language)}, ${escape(JSON.stringify(sounds))}, ${runtime}, (${createGraphics})(), ${createStageRenderer}, ${createGameSaveCodec}, ${createGameSaveSlot}, ${createGameAudio});`);
  }
  const viewEngine = value.view === 'top' ? createTopEngine : createChaseEngine;
  return shell.replace('/* RIFFGLASS_BOOT */', () =>
    `(${startPlayer})(${escape(JSON.stringify(value))}, ${escape(language)}, ${runtime}, (${createGraphics})(), ${createWebGLBatch}, ${viewEngine});`);
}
