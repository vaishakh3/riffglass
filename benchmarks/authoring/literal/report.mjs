// Publication runs the frozen offline audit on a trusted, explicitly named
// checkout. The standalone --check uses only saved public receipts and JS.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { hash } from './asset.mjs';
import { publish, replay } from './receipts.mjs';
import { bytes } from './records.mjs';
import { report } from './tables.mjs';

export function check(root) {
  const raw = bytes(join(root, 'evidence.json'));
  const data = JSON.parse(raw);
  const actual = report(data, replay(data), hash(raw));
  assert.ok(bytes(join(root, 'README.md')).equals(Buffer.from(actual)), 'Published tables or evidence changed.');
}

export async function run(options) {
  if (options.check) {
    assert.deepEqual(Object.keys(options), ['check']);
    return check(options.check);
  }
  for (const k of ['engine', 'revision', 'parents', 'results', 'edits', 'out']) {
    assert.ok(options[k], 'Missing --' + k);
  }
  const data = await publish(options);
  const raw = JSON.stringify(data) + '\n';
  assert.ok(!/(?:\/(?:home|tmp|Users|workspace|dev\/shm)\/|[A-Z]:\\\\|file:\/\/)/.test(raw),
    'Review possible local paths before publication.');
  const markdown = report(data, replay(data), hash(raw));
  mkdirSync(options.out, { mode: 0o700 });
  const write = (name, text) => writeFileSync(join(options.out, name), text, { flag: 'wx', mode: 0o600 });
  write('evidence.json', raw);
  write('README.md', markdown);
  check(options.out);
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const string = { type: 'string' };
  const { values } = parseArgs({ options: {
    engine: string, revision: string, parents: string, results: { ...string, multiple: true },
    edits: string, out: string, check: string,
  } });
  await run(values);
  console.log('Matched literal report verified.');
}
