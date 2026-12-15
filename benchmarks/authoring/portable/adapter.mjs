import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate } from './input.mjs';

export const adapters = Object.freeze({ riffglass: 'riffglass.mjs', three: 'three.mjs', blender: 'blender.py' });

// A fixed checked-in script in a brand new directory, with just JSON as
// data. Do not replace the script path with a supplied program.
export function exportPair(dir, engine, input) {
  assert(Object.hasOwn(adapters, engine), 'Unknown toolchain');
  validate(input);
  mkdirSync(dir, { mode: 0o700 });
  writeFileSync(join(dir, 'input.json'), JSON.stringify(input), { flag: 'wx' });
  const script = fileURLToPath(new URL(adapters[engine], import.meta.url));
  const [program, ...args] = engine === 'blender' ?
    ['blender', '--background', '--factory-startup', '--disable-autoexec', '-t', '1', '--python-exit-code', '1', '--python', script] :
    [process.execPath, '--max-old-space-size=512', script];
  const start = performance.now();
  const result = spawnSync(program, args, { cwd: dir, timeout: 90_000, maxBuffer: 512 * 1024, killSignal: 'SIGKILL',
    env: { PATH: process.env.PATH, LANG: 'C.UTF-8', HOME: dir, TMPDIR: process.env.TMPDIR, LP_NUM_THREADS: '1',
      OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1', PYTHONDONTWRITEBYTECODE: '1', BLENDER_USER_CONFIG: join(dir, 'config') } });
  const elapsed = Math.round(performance.now() - start);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const details = result.stdout.toString() + result.stderr.toString();
    throw Error(engine + ' exited ' + (result.signal || result.status) + ' ' + details.slice(-2000));
  }
  return elapsed;
}
