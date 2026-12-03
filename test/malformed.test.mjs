import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repository = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(repository, 'bin', 'riffglass.mjs');
const media = process.env.RIFFGLASS_MEDIA_TEST === '1';

function project(t, template) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-malformed-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(repository, 'templates', template), root, { recursive: true });
  return root;
}

// Runs the CLI and returns 'ok' or the diagnostic code. A crash, a hang, a usage error
// or the catch-all RG499 means the input was not handled.
function outcome(root, args, label) {
  const result = spawnSync(process.execPath, [cli, ...args, '--json', '--project', root], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(result.signal, null, `${label} did not finish.`);
  if (result.status === 0) return 'ok';
  assert.equal(result.status, 1, `${label} exited with ${result.status}: ${result.stderr.slice(0, 300)}`);
  let diagnostic;
  assert.doesNotThrow(() => { diagnostic = JSON.parse(result.stderr.trim().split('\n').at(-1)); }, `${label} printed ${result.stderr.slice(0, 300)}`);
  const code = diagnostic.code ?? diagnostic[0]?.code;
  assert.match(String(code), /^RG\d{3}$/, `${label} has no diagnostic code.`);
  assert.notEqual(code, 'RG499', `${label} reached the unexpected-error path: ${diagnostic.message}`);
  assert.ok(!/\n\s+at /.test(result.stderr), `${label} printed a stack trace.`);
  return code;
}

function generator(seed) {
  return () => ((seed = seed * 1103515245 + 12345 >>> 0) >>> 8) / 2 ** 24;
}

const random = generator(1);
const noise = length => Buffer.from(Array.from({ length }, () => Math.floor(random() * 256)));
const damaged = {
  empty: Buffer.alloc(0),
  noise: noise(4096),
  cut: Buffer.from('{"format":1,'),
  nested: Buffer.from('['.repeat(20_000)),
};
const header = hex => Buffer.concat([Buffer.from(hex, 'hex'), noise(64)]);

// file, command, expected code, a real header followed by noise, and results that may also succeed.
const matrix = [
  ['motion', 'photo.png', ['ingest', 'photo.png'], 'RG409', '89504e470d0a1a0a0000000d49484452'],
  ['motion', 'photo.jpg', ['ingest', 'photo.jpg'], 'RG409', 'ffd8ffe000104a464946'],
  ['motion', 'clip.mp4', ['ingest', 'clip.mp4'], 'RG409', '000000186674797069736f6d'],
  ['motion', 'tone.wav', ['ingest', 'tone.wav'], 'RG409', '52494646ffffffff57415645666d7420'],
  ['motion', 'face.ttf', ['ingest-font', 'face.ttf'], 'RG438', '0001000000100100'],
  ['motion', 'face.otf', ['ingest-font', 'face.otf'], 'RG438', '4f54544f000a0080'],
  ['motion', 'track.vtt', ['ingest-subtitles', 'track.vtt'], 'RG439'],
  // An empty SRT file is a track with no cues.
  ['motion', 'track.srt', ['ingest-subtitles', 'track.srt'], 'RG439', undefined, ['empty']],
  ['motion', 'riffglass.json', ['check'], 'RG403'],
  ['motion', 'riffglass.lock.json', ['check'], 'RG403'],
  ['motion', 'variants.json', ['render-batch', 'variants.json', '--check'], 'RG403'],
  ['rover-rally', 'run.replay.json', ['replay', 'TimeTrial3D', 'run.replay.json'], 'RG403'],
  ['rover-rally', 'takes/final.take', ['check', 'Trailer'], 'RG403'],
  ['game', 'slot.rgsave', ['migrate-save', 'Switchyard', 'slot.rgsave'], 'RG423'],
];

for (const [template, file, args, expected, magic, accepted = []] of matrix) {
  const needsMedia = args[0] === 'ingest';
  test(`reports ${expected} for a damaged ${file}`, { skip: needsMedia && !media }, t => {
    const root = project(t, template);
    mkdirSync(dirname(join(root, file)), { recursive: true });
    for (const [name, bytes] of Object.entries({ ...damaged, ...(magic && { header: header(magic) }) })) {
      writeFileSync(join(root, file), bytes);
      assert.equal(outcome(root, args, `${file} (${name})`), accepted.includes(name) ? 'ok' : expected);
    }
  });
}

test('reports source diagnostics for a source file that is not text', t => {
  const root = project(t, 'motion');
  for (const [name, bytes] of Object.entries(damaged)) {
    writeFileSync(join(root, 'main.rg'), bytes);
    // An empty module is valid; it exports nothing.
    assert.match(outcome(root, ['check'], `main.rg (${name})`), name === 'empty' ? /^ok$/ : /^RG1\d\d$/);
  }
});

test('accepts or rejects with a code every single-field change to a take and a replay', { timeout: 300_000 }, t => {
  const root = project(t, 'rover-rally');
  const captured = spawnSync(process.execPath, [cli, 'capture', 'TimeTrial3D', '--json', '--project', root], { encoding: 'utf8' });
  assert.equal(captured.status, 0, captured.stderr);
  const { output, replay } = JSON.parse(captured.stdout);
  const next = generator(7);
  const pick = list => list[Math.floor(next() * list.length)];
  const junk = [null, -1, 1e308, 0.5, '', 'x'.repeat(5000), [], {}, true, '__proto__', 2 ** 53, -0, '#zzzzzz'];
  function paths(value, at = [], found = []) {
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value).slice(0, 40)) {
        found.push([...at, key]);
        paths(value[key], [...at, key], found);
      }
    }
    return found;
  }
  for (const [file, args, code] of [[output, ['check', 'Trailer'], 'RG305'], [replay, ['replay', 'TimeTrial3D', replay], /^RG40[56]$/]]) {
    const original = readFileSync(join(root, file), 'utf8');
    let rejected = 0;
    for (let round = 0; round < 30; round++) {
      const document = JSON.parse(original);
      const path = pick(paths(document));
      let parent = document;
      for (const key of path.slice(0, -1)) parent = parent[key];
      const key = path.at(-1);
      const change = pick(['delete', 'replace', 'replace', 'repeat']);
      if (change === 'delete') Array.isArray(parent) ? parent.splice(key, 1) : delete parent[key];
      else if (change === 'repeat' && Array.isArray(parent)) parent.push(parent[key]);
      else parent[key] = pick(junk);
      writeFileSync(join(root, file), JSON.stringify(document));
      const result = outcome(root, args, `${change} ${path.join('.')} in ${args[0]} input`);
      if (result !== 'ok') {
        assert.match(result, code instanceof RegExp ? code : new RegExp(`^${code}$`));
        rejected++;
      }
    }
    assert.ok(rejected >= 20, `Only ${rejected} of 30 changes were rejected.`);
    writeFileSync(join(root, file), original);
    assert.equal(outcome(root, args, 'restored input'), 'ok');
  }
});
