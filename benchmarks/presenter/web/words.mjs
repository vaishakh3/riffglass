// A local editor for the presenter generator's single-shot, aligned takes.
// No scene evaluation, mesh loading, network access or project writes.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSource } from '../../../src/api.mjs';
import { decodeMedia, mediaPath } from '../../../src/media-format.mjs';
import { parse, tokenize } from '../../../src/parser.mjs';
import { offsets } from '../../../src/source-spans.mjs';
import { wordModel } from './words/model.mjs';
import { showEditor } from './words/view.mjs';

const hash = (data, type = 'hex') => createHash('sha256').update(data).digest(type);
const requireThat = (ok, message) => { if (!ok) throw Error(message); };
const duration = 5000;
const rate = 48000;
const samples = 240000;

function bytes(file, limit = 524288) {
  const stat = lstatSync(file);
  requireThat(stat.isFile() && stat.size <= limit, 'Expected a bounded regular file at ' + file);
  return readFileSync(file);
}

function readText(file, limit) {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes(file, limit));
}

function check(text) {
  const [error] = checkSource(text);
  if (error) throw Error(error.code + ' at line ' + error.location?.line + '. ' + error.message);
}

function ms(node) {
  if (node?.kind !== 'number' || !['s', 'ms'].includes(node.unit)) return NaN;
  const value = Number(node.value) * (node.unit === 's' ? 1000 : 1);
  return Math.abs(Math.round(value) - value) < 1e-7 ? Math.round(value) : NaN;
}

function inspect(text) {
  check(text);
  const declarations = parse('main.rg', text);
  const starts = offsets(text);
  const pos = loc => starts[loc.line - 1] + loc.column - 1;
  const tokens = tokenize('main.rg', text);
  function list(node) {
    requireThat(node?.kind === 'list', 'Expected a literal key or clip list.');
    const start = pos(node.loc);
    let i = tokens.findIndex(token => pos(token.loc) === start), depth = 1;
    while (depth && ++i < tokens.length) {
      if (tokens[i].kind === '[') depth++;
      if (tokens[i].kind === ']') depth--;
    }
    requireThat(!depth, 'Missing end of list.');
    const last = tokens[i - (tokens[i - 1].kind === ',' ? 2 : 1)];
    return { start, end: pos(tokens[i].loc) + 1, contentEnd: pos(last.loc) + last.loc.length };
  }

  // Discover the shared curve by the actual morph binding. A key array
  // also driving a different channel is unsafe to change here.
  const methods = [], references = [];
  function walk(value) {
    if (!value || typeof value !== 'object') return;
    if (value.kind === 'method') methods.push(value);
    if (value.kind === 'name') references.push(value);
    for (const child of Object.values(value)) walk(child);
  }
  walk(declarations);
  const brows = methods.filter(n => n.name === 'withShapeClip' && n.args[1]?.value.value === 'brow');
  const key = brows[0]?.args[2]?.value.name;
  requireThat(key && brows.every(n => n.args[2]?.value.kind === 'name' && n.args[2].value.name === key &&
      (n.args.length === 3 || n.args[3]?.value.value === 'linear')) &&
      references.filter(n => n.name === key).length === brows.length,
    'Use one linear list of shape keys shared only by the brow channels.');
  const track = declarations.find(n => n.kind === 'const' && n.name === key)?.value;
  const span = list(track);
  requireThat(!text.slice(span.start, span.end).includes('//'), 'Move inline comments outside the brow list before editing.');
  let previous = -1;
  const keys = track.items.map(node => {
    const t = ms(node.args?.[0]?.value), amount = node.args?.[1]?.value;
    requireThat(node.kind === 'call' && node.callee.name === 'shapeKey' && node.args.length === 2 &&
      t > previous && t <= duration && amount?.kind === 'number' && !amount.unit &&
      Number(amount.value) <= 1 && Number(Number(amount.value).toFixed(8)) === Number(amount.value),
    'Use increasing literal brow keys in whole milliseconds with 0–1 weights up to eight decimals.');
    previous = t;
    return [t, Number(amount.value)];
  });
  requireThat(keys.length <= 256 && keys[0]?.[0] === 0 && keys.at(-1)[0] === duration,
    'Use at most 256 brow keys spanning the full five seconds.');

  const films = declarations.filter(n => n.kind === 'video');
  const film = films[0];
  const output = declarations.find(n => n.kind === 'export' && n.name === film?.name);
  requireThat(films.length === 1 && output?.fps?.unit === 'fps' && Number(output.fps.value) === 24 &&
    film.body.length === 1 && film.body[0].kind === 'sequence', 'Expected one 24 fps video sequence.');
  const sequence = film.body[0].value;
  const shot = sequence?.items?.[0];
  // A handheld take wraps the same shot in a view track before narration.
  const clip = shot?.target;
  const scene = clip?.kind === 'method' && clip.name === 'withViews' ? clip.target : clip;
  const input = declarations.find(n => n.kind === 'input' && n.name === shot?.args?.[0]?.value.name);
  const path = input?.value?.args?.[0]?.value?.value;
  requireThat(sequence.items?.length === 1 && shot?.kind === 'method' && shot.name === 'narrate' &&
    scene?.callee?.name === 'sceneShot' && ms(scene.args[1]?.value) === duration &&
    (shot.args.length === 1 || (shot.args.length === 2 && ms(shot.args[1].value) === 0)) &&
    input?.value?.callee?.name === 'mediaFile' && typeof path === 'string' && mediaPath.test(path),
    'Use one five-second sceneShot narrated from time zero with a pinned voice input.');
  return { keys, brow: [span.start, span.end], attach: list(sequence).contentEnd, path, target: film.name };
}

function alignedWords(speech) {
  const { line, words } = speech;
  requireThat(speech.samples === samples && speech.sampleRate === rate && typeof line === 'string' &&
    line.length <= 240 && Array.isArray(words) && words.length >= 1 && words.length <= 24,
    'Expected a five-second 48 kHz speech.json with 1–24 aligned words.');
  const tokens = [...line.matchAll(/([\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*)[,.!?]?/gu)];
  requireThat(tokens.length === words.length && tokens[0].index === 0 && !/[\r\n]/.test(line) &&
    tokens.at(-1).index + tokens.at(-1)[0].length === line.length, 'The transcript and word list differ.');
  let priorEnd = 0;
  return words.map((row, i) => {
    const { word, startSample, endSample } = row;
    const token = tokens[i], from = token.index, to = from + token[0].length;
    const start = Math.round(startSample / 48), end = Math.round(endSample / 48);
    requireThat(token[1] === word && (!i || /^ +$/.test(line.slice(tokens[i - 1].index + tokens[i - 1][0].length, from))) &&
      Number.isInteger(startSample) && Number.isInteger(endSample) && startSample >= priorEnd && endSample <= samples &&
      start < end && ['start', 'end'].every(name => row[name] === undefined ||
        (Number.isFinite(row[name]) && Math.abs(row[name] * rate - row[name + 'Sample']) <= 1)),
      'Check transcript and sample boundaries at word ' + (i + 1) + '.');
    priorEnd = endSample;
    return { text: token[0], from, to, start, end };
  });
}

export function readNarration(project, path) {
  requireThat(typeof path === 'string' && mediaPath.test(path), 'Expected a pinned voice input.');
  const file = name => join(project, name);
  const alignment = bytes(file('speech.json'));
  const speech = JSON.parse(alignment), words = alignedWords(speech);
  const headerPath = file('performance.json');
  if (existsSync(headerPath)) {
    const metadata = JSON.parse(bytes(headerPath));
    requireThat(metadata.frames === 120 && metadata.fps === 24 && metadata.audio === speech.sha256,
      'Performance and speech records refer to different takes.');
  }
  for (const dir of ['media', 'media/objects']) requireThat(lstatSync(file(dir)).isDirectory(), 'Expected a local media directory.');
  const recording = bytes(file(path), samples * 4 + 2049);
  const media = decodeMedia(recording);
  const info = JSON.parse(recording.subarray(0, recording.indexOf(10)));
  requireThat(hash(recording) === mediaPath.exec(path)[1] && info.source === speech.sha256 &&
    media.kind === 'audio' && media.samples === samples && media.pcm16().some(Boolean),
    'The narration does not match the timing record and source.');
  return { alignment, words, line: speech.line, pcm: media.pcm16() };
}

export function prepare(project) {
  const file = name => join(project, name);
  const source = readText(file('main.rg'), 262144);
  requireThat(!source.includes('// riffglass.words/1 '), 'Start from the original project. Reopen the edit in the HTML file.');
  const { path, ...parts } = inspect(source);
  const { alignment, words, line, pcm } = readNarration(project, path);
  const id = hash(JSON.stringify([hash(source), hash(alignment)]));
  return { seed: { id, source, line, duration, words, ...parts }, pcm };
}

export function verify(seed, source) {
  const model = wordModel(seed);
  const plan = model.reopen(source);
  check(source);
  const { track, cues } = model.edit(plan);
  return { target: seed.target, accents: plan.accents.filter(([amount]) => amount).length, keys: track.length,
    captions: plan.captions ? cues.length : 0, sha256: hash(source) };
}

export function editor({ seed, pcm }, start) {
  if (start !== undefined) wordModel(seed).edit(start);
  const read = name => readFileSync(new URL('./words/' + name, import.meta.url), 'utf8');
  const css = read('screen.css').replace(/\r\n?/g, '\n');
  // Both functions close over nothing. Keep project text outside executable
  // script and escape '<' even in comments, so it cannot close a script tag.
  const script = ('(' + showEditor.toString() + ')(JSON.parse(document.getElementById("data").textContent),' +
    wordModel.toString() + ');').replace(/\r\n?/g, '\n');
  const data = JSON.stringify({ seed, audio: pcm.toString('base64'), start }).replaceAll('<', '\\u003c');
  const parts = { css, script, data, cssHash: hash(css, 'base64'), scriptHash: hash(script, 'base64') };
  return read('page.html').replace(/\{\{(css|script|data|cssHash|scriptHash)\}\}/g, (_, key) => parts[key]);
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const validating = args[0] === '--verify';
  if (validating) args.shift();
  const [project, output] = args;
  if (args.length !== 2 || !(validating ? /\.rg$/i : /\.html$/i).test(output)) {
    throw Error('Use node benchmarks/presenter/web/words.mjs PROJECT NEW.html or --verify PROJECT EDIT.rg');
  }
  const data = prepare(project);
  if (validating) console.log(JSON.stringify(verify(data.seed, readText(output)), null, 2));
  else {
    writeFileSync(output, editor(data), { flag: 'wx' });
    console.log('Open ' + output + ' locally. It contains the source and narration.');
  }
}
