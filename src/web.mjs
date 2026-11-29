import { readFileSync } from 'node:fs';
import { createCore } from './core.mjs';
import { createGraphics } from './graphics.mjs';
import { createChaseEngine } from './chase.mjs';
import { startPlayer } from './player.mjs';

const shell = readFileSync(new URL('./player.html', import.meta.url), 'utf8');

export function webPackage(plan) {
  const { value, language } = plan;
  const escape = string => string.replaceAll('<', '\\u003c');
  return shell.replace('/* RIFFGLASS_BOOT */', () =>
    `(${startPlayer})(${escape(JSON.stringify(value))}, ${escape(language)}, (${createCore})(), (${createGraphics})(), ${createChaseEngine});`);
}
