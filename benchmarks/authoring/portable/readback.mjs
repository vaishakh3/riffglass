// Independently inspect trusted first-block exports in Blender 4.3.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designs, extents } from './input.mjs';
import { bakeThree } from './bake.mjs';
import { hash, inspect } from './inspect.mjs';

const [, , input, output, option] = process.argv;
const bake = option === '--bake';
assert(input && output && (!option || bake), 'Use node readback.mjs <local run folder> <new report.json> [--bake]');
const { trials } = JSON.parse(readFileSync(join(input, 'results.json')));
const dir = mkdtempSync(join(tmpdir(), 'portable-blender-'));
const cases = [];
try {
  for (const task of designs()) for (const tool of bake ? ['three'] : ['riffglass', 'three', 'blender']) {
    for (const version of ['initial', 'revised']) {
      const name = ['1', task.id, tool, version].join('-');
      const original = trials.find(t => t.path === name);
      assert(original?.passed, name + ' must have passed the first-block checks');
      const model = version === 'initial' ? task.input : task.edited;
      mkdirSync(join(dir, name), { mode: 0o700 });
      const digests = {};
      let baked;
      for (const [file, key] of [['model', 'rest'], ['turn', 'turn']]) {
        let bytes = readFileSync(join(input, name, file + '.glb'));
        assert.equal(hash(bytes), original[key].sha256);
        const checked = await inspect(bytes, model, key === 'turn');
        assert.equal(checked.triangles, original[key].triangles);
        if (bake && key === 'turn') {
          bytes = bakeThree(bytes);
          baked = await inspect(bytes, model, true);
          assert.equal(baked.geometry, checked.geometry);
          assert.equal(baked.surface, checked.surface);
        }
        // Preserve the original source hashes. The optional 24 Hz
        // derivative has its own digest in baked.sha256.
        digests[file] = checked.sha256;
        writeFileSync(join(dir, name, file + '.glb'), bytes);
      }
      const parts = Object.fromEntries(model.parts.map(p => [p.id, { bounds: extents(p), color: p.color }]));
      cases.push({ name, triangles: original.rest.triangles, parts, digests, baked });
    }
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases));
  const script = fileURLToPath(new URL('readback.py', import.meta.url));
  const job = spawnSync('blender', ['-b', '--factory-startup', '--disable-autoexec', '-t', '1',
    '--python-exit-code', '1', '--python', script], { cwd: dir, timeout: 240_000, killSignal: 'SIGKILL',
    env: { PATH: process.env.PATH, LANG: 'C.UTF-8', HOME: dir, TMPDIR: dir, LP_NUM_THREADS: '1',
      OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1', PYTHONDONTWRITEBYTECODE: '1', BLENDER_USER_CONFIG: join(dir, 'config') } });
  if (job.error) throw job.error;
  if (job.status !== 0) throw Error((job.stderr.toString() + job.stdout.toString()).slice(-1500));
  const report = JSON.parse(readFileSync(join(dir, 'readback.json')));
  assert.equal(report.trials.length, cases.length);
  for (const [i, row] of report.trials.entries()) {
    assert.equal(row.name, cases[i].name);
    row.digests = cases[i].digests;
    if (bake) row.baked = cases[i].baked;
    if (!row.model.passed || !row.turn.passed) process.exitCode = 1;
  }
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
