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

// A pitch target is one constructor with three leaves. No expressions,
// references or further calls get through to the evaluator.
function pitchLiteral(node) {
  return node.kind === 'method' && node.target.kind === 'name' && node.target.name === 'Pitch'
    && !node.generics && !node.generic && ['Accent', 'Turn'].includes(node.name)
    && node.args.length === 3 && node.args.every(({ value }) => {
      if (value.kind === 'string') return true;
      const n = value.kind === 'unary' && value.op === '-' ? value.value : value;
      return n.kind === 'number' && !n.unit && /^\d{1,2}(?:\.\d{1,2})?$/.test(n.value);
    });
}

function pitchTarget({ variant, values: [word, vowel, semitones] }) {
  const limit = variant === 'Accent' ? 2.2 : 1.2;
  if (!word || word.length > 30 || vowel < 1 || vowel > 99) throw Error('Choose a word and a one-based vowel.');
  if (Math.abs(semitones) < 0.1 || Math.abs(semitones) > limit) {
    throw Error(variant + ' needs 0.1–' + limit + ' semitones up or down.');
  }
  return { shape: variant.toLowerCase(), word, vowel, semitones };
}

function literal(node) {
  switch (node.kind) {
    case 'list':
      return node.items.length <= 24 && node.items.every(pitchLiteral);
    case 'method':
      if (node.target.kind === 'name' && node.target.name === 'Presenter' && node.name === 'Portrait') {
        return !node.generics && !node.generic && node.args.length === 1 && node.args[0].value.kind === 'string';
      }
      return node.target.kind === 'name' && ['Presenter', 'Framing', 'Delivery', 'Attitude'].includes(node.target.name)
        && !node.args.length;
    case 'string':
    case 'bool':
      return true;
    case 'number':
      if (!node.unit) return /^\d{2,3}$/.test(node.value);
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
      || call.args.length > 11 || !call.args.every(arg => literal(arg.value))) {
    throw Error('Use literal Reading fields and up to 24 Pitch.Accent or Pitch.Turn targets with at most two decimal places.');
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
  if (!Number.isInteger(take.durationPercent) || take.durationPercent < 85 || take.durationPercent > 145) {
    throw Error('Use durationPercent between 85 and 145 for stock speech.');
  }
  const portrait = take.actor.variant === 'Portrait';
  if (portrait && !/^[a-z][a-z0-9-]{0,31}$/.test(take.actor.values[0])) {
    throw Error('Use a lowercase portrait ID with 1–32 letters, digits or hyphens.');
  }
  return {
    ...(portrait ? { identity: take.actor.values[0] } : {}),
    ...(take.pitch.length ? { pitch: take.pitch.map(pitchTarget) } : {}),
    ...(take.durationPercent !== 100 ? { duration_percent: take.durationPercent } : {}),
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
