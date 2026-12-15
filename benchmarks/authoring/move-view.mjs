// Check the two bundled films at full timeline resolution. Only the
// indicated expressions change. Neither project writes into the repository.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createZephyr } from '../../docs/examples/zephyr/create.mjs';
import { capture } from '../../src/jobs.mjs';
import { core, hash, loadProject } from '../../src/project.mjs';
import { mixWav } from '../../src/artifacts.mjs';
import { inspectTarget } from '../../src/inspection.mjs';

const projects = {
  Solstice: [
    ['.withViews([viewKey(0s, ember), viewKey(1.75s, script)])', '.moveView(ember, script)'],
    ['.withViews([viewKey(0s, start), viewKey(3.25s, end)])', '.moveView(start, end)'],
  ],
  FirstClass: [
    ['leg.withViews([viewKey(0s, a), viewKey(leg.duration(), b, "linear")])', 'leg.moveView(a, b, "linear")'],
  ],
};

function measure(target, root) {
  const project = loadProject(root);
  const item = project.target(target);
  const plan = project.plan(item);
  const film = core.timeline(plan.value);
  const frames = Number(core.ceil(core.mul(film.duration, plan.fps)));
  const views = Array.from({ length: frames }, (_, i) => {
    const time = core.frameTime(i, plan.fps);
    return [film.cameraAt(time), film.shutterAt(time)];
  });
  assert.ok(views.every(([camera]) => camera));
  const cuts = film.shots.map(s => [s.name, core.show(s.start), core.show(s.end)]);
  const sample = target === 'Solstice' ? [0, 24, 41, 42, 78, 119] : [0, 48, 108, 168, 204, 239];
  const inspection = inspectTarget(project, item, { size: '192x108', frames: sample }, plan);
  return { frames, cuts, cameras: hash(JSON.stringify(views)), audio: hash(mixWav(film)),
    sample, layout: inspection.report.sha256 };
}

function check(target, count) {
  const work = mkdtempSync(join(tmpdir(), 'rg-move-'));
  const root = join(work, 'film');
  try {
    const file = join(root, 'main.rg');
    if (target === 'FirstClass') {
      createZephyr(root);
      capture(loadProject(root), 'Zephyr', 'takes/post.take', undefined, 'flight.json', { compact: true });
    } else {
      mkdirSync(root);
      writeFileSync(join(root, 'riffglass.json'), JSON.stringify({ format: 1, language: '0.1', entry: 'main.rg' }));
      writeFileSync(join(root, 'riffglass.lock.json'), readFileSync(new URL('../../templates/asset/riffglass.lock.json', import.meta.url)));
      writeFileSync(file, readFileSync(new URL('../../docs/examples/solstice.rg', import.meta.url)));
    }
    const pairs = projects[target];
    const source = readFileSync(file, 'utf8');
    let explicit = source, compact = source;
    for (const [a, b] of pairs) {
      assert.equal(source.split(a).length + source.split(b).length, 3);
      explicit = explicit.replace(b, a);
      compact = compact.replace(a, b);
    }
    writeFileSync(file, explicit);
    const evidence = measure(target, root);
    writeFileSync(file, compact);
    assert.deepEqual(measure(target, root), evidence);
    const size = text => ({ bytes: Buffer.byteLength(text), ...(count && { tokens: count(text) }) });
    return { target, expressions: pairs.map(pair => pair.map(size)), fullSource: [explicit, compact].map(size), ...evidence };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const { values: { tokens, film } } = parseArgs({ options: { tokens: { type: 'string' }, film: { type: 'string' } } });
let count;
if (tokens) {
  const require = createRequire(resolve(tokens, 'package.json'));
  assert.equal(JSON.parse(readFileSync(resolve(tokens, 'node_modules/js-tiktoken/package.json'))).version, '1.0.21');
  const encoder = require('js-tiktoken').getEncoding('o200k_base');
  count = text => encoder.encode(text, [], []).length;
}
if (film) assert.ok(Object.hasOwn(projects, film));
console.log(JSON.stringify({ tokenizer: tokens ? 'js-tiktoken@1.0.21/o200k_base' : null,
  results: (film ? [film] : Object.keys(projects)).map(target => check(target, count)) }, null, 2));
