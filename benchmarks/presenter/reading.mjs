// Restricted, typed scene recipe. Only the packaged module can be imported.
// The ordinary Riffglass compiler owns field binding, defaults, types and time.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compile } from '../../src/compiler.mjs';
import { parse } from '../../src/parser.mjs';
import { core } from '../../src/project.mjs';

const library = readFileSync(new URL('./lines/presenter.rg', import.meta.url), 'utf8');
const root = 'line.rg';
const schema = 'presenter.rg';

function literal(node) {
  switch (node.kind) {
    case 'method':
      return node.target.kind === 'name' && ['Presenter', 'Framing', 'Delivery', 'Attitude'].includes(node.target.name)
        && !node.args.length;
    case 'string':
    case 'bool':
      return true;
    case 'number':
      return ['s', 'ms'].includes(node.unit) && node.value.length <= 20;
    default:
      return false;
  }
}

export function reading(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 8192) throw Error('Expected up to 8192 bytes of Riffglass.');
  const [use, shot, ...more] = parse(root, text);
  if (use?.kind !== 'use' || use.path !== schema || shot?.kind !== 'const' || shot.name !== 'Shot'
      || shot.pub || more.length || shot.annotation) {
    throw Error('Use only use "presenter.rg" and one const Shot = Reading(...).');
  }
  const call = shot.value;
  if (call.kind !== 'call' || call.callee.kind !== 'name' || call.callee.name !== 'Reading'
      || call.args.length > 9 || !call.args.every(arg => literal(arg.value))) {
    throw Error('Use Reading with literal strings, booleans, times and presenter enum values.');
  }
  const { declarations } = compile(root, path => {
    if (path === root) return text;
    if (path === schema) return library;
    throw Error('Unexpected import.');
  });
  const d = declarations.get(root + '#Shot');
  if (d?.kind !== 'const' || d.type !== 'Record<presenter.rg#Reading>') throw Error('Expected a Reading.');
  const take = core.createEvaluator(declarations).evaluate(d.id);
  const { n, d: den } = take.extraPause;
  const scaled = 1000n * n;
  if (scaled % den || scaled < 0n || scaled > 400n * den || !!take.pauseAfter !== !!scaled) {
    throw Error('Pair pauseAfter with extraPause of 1–400 whole milliseconds or omit both.');
  }
  return {
    performer: take.actor.variant.toLowerCase(), line: take.line,
    camera: take.camera.variant === 'Studio' ? 'studio' : 'phone',
    handheld: take.camera.variant === 'Handheld', delivery: take.delivery.variant.toLowerCase(),
    attitude: take.attitude.variant.toLowerCase(), emphasis: take.emphasis || null,
    pause_after: take.pauseAfter ? take.pauseAfter + '=' + scaled / den : null, captions: take.captions,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const bytes = readFileSync(0);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    console.log(JSON.stringify(reading(text)));
  } catch (error) {
    const at = error.loc ? ' at line ' + error.loc.line : '';
    console.error((error.code || 'Reading') + at + '. ' + error.message);
    process.exitCode = 1;
  }
}
