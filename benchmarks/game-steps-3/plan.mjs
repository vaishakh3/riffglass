import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const revision = 'b5eb1109a2cd9893e0adf9a335d9014ed6e26f3f';
export const sha = data => createHash('sha256').update(data).digest('hex');
export function harness() {
  return sha(JSON.stringify([
    'PROTOCOL.md', 'plan.mjs', 'run.mjs', 'loop.mjs', 'summary.mjs', 'check.mjs', '../../test/game-steps-3.test.mjs',
    '../game-steps-2/dispatch.patch.gz', 'classified.patch', 'interaction.patch',
  ].map(file =>
    sha(readFileSync(join(import.meta.dirname, file))))));
}

export const flags = ['--single-threaded', '--v8-pool-size=1', '--expose-gc'];
export const names = { A: 'base', B: 'dispatch', C: 'classified', D: 'interaction' };
export const games = {
  Tidelands: [360, 30, 'd8b0e353301bc67377c894a59c47ef9d2950071ed225d6b0f0bddac7f884b9b8'],
  Aphelion: [252, 24, '7766bcd4801c1d1a108092a4689b19d741f7d1da3047d17f22fa2861dcc1036f'],
  Rimepost: [484, 30, '8ca5bab5dfb325e28f30940a36d261e3872402dc9fa20e5716b8aa2752513c80'],
  Pelagic: [486, 30, '616dbdd099bff136aa80dcd2b81126f41ca8e22f2c8edff90e0ea030c09027f9'],
  Carillon: [432, 24, 'e599a6236f1009cbeafe5b169a621cbf4b982f6ef9ee989e3228a525780038e8'],
  Tidemark: [486, 30, '619bef56b898bad802ef86c23c9706a2beabfc247eae921691e694c4ca3617bb'],
};

const common = 'b045b8cf60049abeed38e846481a031b93a676743671c6aac5db64dbdda86797';
export const sources = {
  A: { core: 'bdcac0fefb31d54ac27b220b74a6aa94e76685173c58bb276f1ff67e7ec3b546',
    compiler: '8587043ff638b893e82d80cb9abf46954517630f69d20c85a2bcd0d8f4e08ea8', bytes: 345872, common },
  B: { core: '36ee9bc4df4032435c04c82f27966f7b172432fadc732f124fcd97b1748b9da6',
    compiler: '8587043ff638b893e82d80cb9abf46954517630f69d20c85a2bcd0d8f4e08ea8', bytes: 346700, common },
  C: { core: '1c893577c6e0089b967b119ab847ae44067cc1d5419f36cd609eb9f5f66e91ef',
    compiler: '09c7c597240c5a067acba052425674971f79eb992ad72f15e3f65440682d80dd', bytes: 348082, common },
  D: { core: 'e744c5f0ea17783efe06d4f083ae573de24b2575cffa432a8591be2c18e45001',
    compiler: '477d0de42f0f511e3f1370d522b2bf3f70b245ab1ba584e2525c5256f504fb13', bytes: 350202, common },
};

export function inspect(root) {
  const files = [];
  function visit(path) {
    const file = join(root, path), stat = lstatSync(file);
    if (stat.isDirectory()) {
      for (const name of readdirSync(file)) visit(path + '/' + name);
    } else {
      assert.ok(stat.isFile(), path);
      if (path !== 'src/core.mjs' && path !== 'src/compiler.mjs') files.push(path);
    }
  }
  visit('src');
  visit('package.json');
  visit('package-lock.json');
  for (const game of Object.keys(games)) visit('docs/examples/' + game.toLowerCase());
  const read = path => readFileSync(join(root, path));
  const core = read('src/core.mjs'), compiler = read('src/compiler.mjs');
  return { core: sha(core), compiler: sha(compiler), bytes: core.length + compiler.length,
    common: sha(JSON.stringify(files.sort().map(path => [path, sha(read(path))]))) };
}

// Four balanced rows, each followed by its reverse. Pair by round across
// the columns. Rotate the engine labels between games to vary loading order.
export function design(game) {
  const index = Object.keys(games).indexOf(game);
  assert.notEqual(index, -1);
  const labels = Object.keys(names);
  const keys = labels.map((_, i) => labels[(i + index) % labels.length]);
  const rounds = ['0132', '1203', '2310', '3021'].map(row => [...row].map(i => keys[i]));
  return { keys, warm: keys.join('').repeat(3), sequence: rounds.flatMap(row => [...row, ...row.toReversed()]).join('') };
}

export function prepare({ study, game }) {
  assert.ok(study, 'Use --study ARCHIVES --game GAME alone');
  assert.deepEqual(process.execArgv, flags);
  assert.equal(typeof process.threadCpuUsage, 'function');
  const plan = design(game), paths = {};
  for (const key of plan.keys) {
    paths[key] = resolve(study, names[key]);
    assert.deepEqual(inspect(paths[key]), sources[key], 'Incorrect archive for ' + names[key]);
  }
  return { ...plan, paths, sources };
}

// Verify the executable plans after timing, including dormant branches.
// Strip only recognized numeric hints attached to resolved operations.
export function program(language) {
  let compact = 0, interaction = 0;
  const normalized = JSON.stringify(JSON.parse(language), function (key, value) {
    if (key !== 'dispatch' || !(this.kind === 'call' && this.builtin || this.kind === 'method' && !this.variant && this.target?.type)) return value;
    assert.ok(value === 1 || value === 2, 'Unknown dispatch hint');
    if (value === 1) compact++;
    else interaction++;
    return undefined;
  });
  return { digest: sha(normalized), bytes: Buffer.byteLength(language), compact, interaction };
}

// Independent of the full-detail take, hash the live player inputs and the
// actual selected detail mesh. Each immutable mesh needs serialization once.
export function live({ createGamePictureKey, core, start, inputs }) {
  const key = createGamePictureKey(), meshHashes = new WeakMap();
  const hash = createHash('sha256'), world = start();
  let frames = 0, objects = 0;
  function sample({ tick, scene }) {
    assert.equal(tick, frames++);
    hash.update(key(scene)).update('\n');
    for (const object of scene.objects) {
      const mesh = object.morph?.rest ?? object.actor?.rest ?? object.waved ?? object.instance?.mesh ?? object.mesh;
      if (!meshHashes.has(mesh)) meshHashes.set(mesh, sha(JSON.stringify(core.packTextureMeshes([mesh]).meshes[0])));
      hash.update(JSON.stringify([object.id, meshHashes.get(mesh), object.turns, object.actor?.mirror])).update('\n');
      objects++;
    }
  }
  sample(world.snapshot());
  for (const input of inputs) sample(world.step(input));
  return { frames, objects, digest: hash.digest('hex') };
}
