import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { endianness } from 'node:os';
import { join } from 'node:path';
import { json, root } from './plan.mjs';

export const incomplete = message => Object.assign(Error(message), { incomplete: true });

export function launchBlender(directory, input, clips) {
  const output = join(directory, 'blender');
  mkdirSync(output);
  const request = join(directory, 'request.json');
  writeFileSync(request, json({ input, output, clips }), { flag: 'wx' });
  const wrapper = process.env.RIFFGLASS_BLENDER;
  const args = [join(root, 'benchmarks/rig-motion/blender.py'), '--', request];
  const log = openSync(join(directory, 'blender.log'), 'wx');
  try {
    const child = spawnSync(wrapper ?? 'blender', wrapper ? args :
      ['--factory-startup', '--background', '--threads', '1', '--python-exit-code', '1', '--python', ...args],
    { stdio: ['ignore', log, log] });
    if (child.error) throw child.error;
    if (child.status !== 0) throw incomplete('Blender stopped with ' + (child.signal ?? child.status) + ', see blender.log');
  } finally {
    closeSync(log);
  }
  return JSON.parse(readFileSync(join(output, 'blender.json'), 'utf8'));
}

// One little-endian bind pose followed by one pose for each registered time.
// Retain a digest of the stream. The caller keeps interrupted files intact.
export function openBlender(path, clip, metadata) {
  const info = lstatSync(path);
  assert.ok(info.isFile() && endianness() === 'LE', 'Expected a little-endian host and a regular pose file');
  const size = clip.triangles * 9 * 8;
  const bytes = (1 + clip.times.length) * size;
  if (info.size < bytes) throw incomplete('Short Blender pose file, expected ' + bytes + ' bytes, got ' + info.size);
  assert.equal(info.size, bytes, 'Extra data in Blender pose file');
  const fd = openSync(path, 'r');
  const digest = createHash('sha256');
  let index = 0;
  function read() {
    const values = new Float64Array(size / 8);
    const buffer = Buffer.from(values.buffer);
    for (let offset = 0; offset < size;) {
      const n = readSync(fd, buffer, offset, size - offset);
      if (!n) throw incomplete('Missing Blender pose');
      offset += n;
    }
    digest.update(buffer);
    return values;
  }
  function pose(timeMs) {
    assert.equal(timeMs, clip.times[index], 'Out-of-order Blender pose');
    const result = read();
    if (++index === clip.times.length) metadata.stream = { bytes, sha256: digest.digest('hex') };
    return result;
  }
  try {
    return { bind: read(), pose, metadata, close: () => closeSync(fd) };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}
