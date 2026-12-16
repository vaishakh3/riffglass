import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject, version } from '../../src/api.mjs';
import { nativeFrames } from './native-frames.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'native frames '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'project'), folder = join(root, 'frames');
  mkdirSync(project);
  writeFileSync(join(project, 'riffglass.json'), JSON.stringify({ format: 1, entry: 'main.rg' }));
  writeFileSync(join(project, 'riffglass.lock.json'), JSON.stringify({ format: 1, toolchain: version, dependencies: [] }));
  writeFileSync(join(project, 'main.rg'), [
    'video Cards {',
    '    sequence [card("A", "1", 0.125s), card("B", "2", 0.125s)]',
    '}',
    'export Cards to "cards.mp4" at 24fps',
  ].join('\n'));
  const run = options => nativeFrames(project, folder, { size: '72x128', ...options });
  return { project, folder, run };
}

test('staggered half-open ranges, full resume, shuffled probes and direct SDK bytes agree', t => {
  const { run, folder, project } = fixture(t);
  const first = run({ range: [2, 5], spatial: 2 });
  assert.deepEqual(first.range, [2, 5]);
  assert.equal(first.rendered, 3);
  const rows = [], probe = [5, 0, 2, 0];
  const all = run({ resume: true, spatial: 2, target: 'Cards', probe, onFrame: row => rows.push(row) });
  assert.deepEqual(rows.slice(0, 6).map(row => row.cached), [false, false, true, true, true, false]);
  assert.deepEqual(rows.filter(row => row.probe).map(row => row.frame), probe);
  assert.equal(all.reused, 3);
  assert.equal(all.render, first.render);
  assert.equal(all.render, hash(readFileSync(join(folder, 'native.json'))));
  const verified = run({ verify: true, spatial: 2 });
  assert.equal(verified.framesSha256, all.framesSha256);
  assert.equal(verified.rendered, 0);
  assert.equal(verified.reused, 6);
  assert.deepEqual(verified.shot, {
    name: 'Cards', take: null, width: 72, height: 128, frames: 6, fps: 24, seconds: 0.25,
  });
  const film = openProject(project).film('Cards');
  const png = readFileSync(join(folder, '0003.png'));
  assert.equal(hash(png), hash(film.framePng(3, 72, 128, { spatial: 2 })));
  assert.deepEqual(JSON.parse(readFileSync(join(folder, '.native', '0003.json'))),
    { render: all.render, files: { '0003.png': hash(png) } });
});

test('reject existing directories, changed settings, project evidence and recipes', t => {
  const { run, folder, project } = fixture(t);
  assert.throws(() => run({ range: [3, 3] }), /half-open/);
  assert.throws(() => run({ range: [0, 2], probe: [2] }), /probe/);
  assert.throws(() => nativeFrames(project, join(project, 'frames')), /outside/);
  assert.throws(() => run({ verify: true }), /Missing native/);
  run({ range: [1, 2] });
  assert.throws(() => run(), /new directory/);
  assert.throws(() => run({ resume: true, spatial: 2 }), /changed/);
  assert.throws(() => run({ verify: true, size: '108x192' }), /changed/);
  const evidence = join(project, 'alignment.json');
  writeFileSync(evidence, '{}');
  assert.throws(() => run({ resume: true }), /changed/);
  unlinkSync(evidence);
  const file = join(folder, 'native.json');
  const record = JSON.parse(readFileSync(file));
  writeFileSync(file, JSON.stringify({ ...record, sdk: '0'.repeat(64) }, null, 2) + '\n');
  assert.throws(() => run({ resume: true }), /changed/);
});

test('missing PNG is reproducible, a changed PNG or missing receipt is not reused', t => {
  const { run, folder } = fixture(t);
  const recipe = run();
  const file = join(folder, '0005.png');
  unlinkSync(file);
  assert.throws(() => run({ verify: true }), /Missing picture/);
  const repeat = run({ resume: true });
  assert.equal(repeat.framesSha256, recipe.framesSha256);
  assert.equal(repeat.rendered, 1);
  writeFileSync(file, 'truncated');
  assert.throws(() => run({ resume: true }), /Changed picture/);
  unlinkSync(join(folder, '.native', '0005.json'));
  assert.throws(() => run({ resume: true }), /Missing receipt/);
});

test('reject damaged interrupted receipts and symlinks before publishing pictures', t => {
  const { run, folder } = fixture(t);
  run({ range: [0, 1] });
  unlinkSync(join(folder, '0000.png'));
  const receipt = join(folder, '.native', '0000.json');
  writeFileSync(receipt, '{}');
  assert.throws(() => run({ resume: true }), /Changed picture/);
  if (process.platform !== 'win32') {
    unlinkSync(receipt);
    symlinkSync(join(folder, 'native.json'), receipt);
    assert.throws(() => run({ resume: true }), /regular file/);
  }
});
