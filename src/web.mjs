import { readFileSync } from 'node:fs';
import { createCore } from './core.mjs';
import { createGraphics } from './graphics.mjs';
import { createChaseEngine } from './chase.mjs';
import { createTopEngine } from './top.mjs';
import { createWebGLBatch } from './webgl-batch.mjs';
import { startPlayer } from './player.mjs';
import { startGridPlayer } from './grid-player.mjs';

const shell = readFileSync(new URL('./player.html', import.meta.url), 'utf8');
const gridShell = readFileSync(new URL('./grid-player.html', import.meta.url), 'utf8');

export function webPackage(plan) {
  const { value, language } = plan;
  const escape = string => string.replaceAll('<', '\\u003c');
  if (value.kind === 'grid') {
    return gridShell.replace('/* RIFFGLASS_BOOT */', () =>
      `(${startGridPlayer})(${escape(JSON.stringify(value.id))}, ${escape(language)}, (${createCore})());`);
  }
  const viewEngine = value.view === 'top' ? createTopEngine : createChaseEngine;
  return shell.replace('/* RIFFGLASS_BOOT */', () =>
    `(${startPlayer})(${escape(JSON.stringify(value))}, ${escape(language)}, (${createCore})(), (${createGraphics})(), ${createWebGLBatch}, ${viewEngine});`);
}
