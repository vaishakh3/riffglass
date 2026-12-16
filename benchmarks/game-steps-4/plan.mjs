// Only the two previously frozen engines are eligible.
import assert from 'node:assert/strict';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { flags, games, harness as priorHarness, inspect, names, revision, sha, sources } from '../game-steps-3/plan.mjs';

export { flags, names, revision, sha };
export const engines = { A: sources.A, D: sources.D };
export const warmups = 3, readings = 2, passes = 6;
export const extra = 'dceb459f3755b765d65f864fd91ce8cb4c69d7a3e7e8c6ae28716ca13fe8a337';
export const prior = '70dc1ded07d2d2c353d8e3615e149e1331dd22a5ede87891e835e551352d4d55';
const workshop = 'docs/examples/workshop';
const code = import.meta.dirname;
const fresh = (id, game, input) => {
  const [ticks, hz, earlier] = games[game];
  assert.notEqual(input, earlier, 'Repeated input for ' + id);
  return { id, game, ticks, hz, input, project: 'docs/examples/' + game.toLowerCase(), section: 'alternate' };
};

export const routes = [
  fresh('deck', 'Tidelands', '1f84aa4b91a5f0d772ff8c5fcc1cc50914c4835523427b68a4d202e9898a0be5'),
  fresh('banks', 'Aphelion', 'd7d5afb2e800b09ada98ab62cfbc36477cd57bb78e3223b5ef180b1cea204885'),
  fresh('ridge', 'Rimepost', '0d305a7bcb96900b2c034724a2bd0b83969dee498d7ff7fe19600b5215ce97b3'),
  fresh('shoal', 'Pelagic', '6348847998efe4b4209dcb6fc7237e06e68ca3c6bdc3e5a4fa8f8305219e0912'),
  { ...fresh('keys', 'Carillon', 'd29d9e67db055655c6eda2cf145c02670b5e59a67dafa2019f47d972ba7ab0ab'), script: 'keys.json' },
  fresh('coast', 'Tidemark', '836e1d602b17d6f60fc9066ce2d253235587371193e8b8a30987d841ee99307a'),
  { id: 'trial', game: 'Tidemark', ticks: 486, hz: 30, input: games.Tidemark[2],
    project: 'docs/examples/tidemark', script: 'trial.json', section: 'repeat' },
  { id: 'flight', game: 'Zephyr', ticks: 224, hz: 30,
    input: '5c79ec34d42523841cd57a022c430a1018c778673244eb0e4dfdc4c86a283b8a',
    project: 'generated-zephyr', script: 'flight.json', section: 'additional' },
  { id: 'tour', game: 'Gallery', ticks: 150, hz: 30,
    input: 'f9d98000b94fcf7b3640b2c6835c3181e9596d0492db795dbdbf4bbd41d82dc8',
    project: workshop, script: 'tour.json', section: 'additional' },
];

export function harness() {
  assert.equal(priorHarness(), prior, 'Steps 3 or its patches changed');
  const files = ['PROTOCOL.md', 'plan.mjs', 'run.mjs', 'loop.mjs', 'proof.mjs', 'summary.mjs',
    '../../test/game-steps-4.test.mjs', ...routes.filter(r => !r.script).map(r => 'inputs/' + r.id + '.json')];
  return sha(JSON.stringify([prior, ...files.map(file => sha(readFileSync(join(code, file))))]));
}

export function moreSources(root) {
  const entries = [];
  function visit(path) {
    const full = join(root, path), stat = lstatSync(full);
    if (stat.isDirectory()) {
      for (const name of readdirSync(full).sort()) visit(path + '/' + name);
    } else {
      assert.ok(stat.isFile(), path);
      entries.push([path, sha(readFileSync(full))]);
    }
  }
  for (const path of [workshop, 'docs/examples/zephyr', 'generated-zephyr']) visit(path);
  return sha(JSON.stringify(entries));
}

export function input(root, route) {
  const data = readFileSync(route.script ? join(root, route.project, route.script) : join(code, 'inputs', route.id + '.json'));
  assert.equal(sha(data), route.input, 'Input changed for ' + route.id);
  const { commands } = JSON.parse(data);
  assert.equal(commands.reduce((n, command) => n + command.ticks, 0), route.ticks);
  return commands;
}

export function verify(root, key) {
  assert.ok(Object.hasOwn(engines, key));
  assert.deepEqual(inspect(root), engines[key], 'Wrong engine for ' + key);
  if (key === 'A') {
    assert.equal(moreSources(root), extra, 'Changed additional projects');
    for (const route of routes) input(root, route);
  }
}

// Each pass contains every route once. Its mirror reverses both levels of order.
export function schedule() {
  const jobs = [];
  for (let pass = 0; pass < passes; pass++) {
    const shift = Math.floor(pass / 2) * 3;
    const order = routes.slice(shift).concat(routes.slice(0, shift));
    if (pass % 2) order.reverse();
    for (const route of order) {
      const pair = (routes.indexOf(route) + pass) % 2 ? 'DA' : 'AD';
      for (const key of pair) jobs.push({ index: jobs.length + 1, pass: pass + 1, id: route.id, pair, key });
    }
  }
  return jobs;
}

export const filename = job => String(job.index).padStart(3, '0') + '-' + job.id + '-' + job.key + '.json.gz';

// A known route gets the same independent reference as the earlier frozen run.
export const trialReference = {
  finalState: '75fcf69dfdf7414431a4fe6ae703878b7b11e05145f5e0b452eeebefb94c28bf',
  take: '503ef0848d55b9574e919281c72f4c2fc6b60eb47030c542a92eaecaab3dc27f',
  replay: '11061259274343dfbfe2381f6c61af447ee4776450977a9745b131cc73f88eae',
  checkpoint: 'd6e710557c52299a6129ad78541f7f4698a174df23cdfb6c90ca5ec0cf247f73',
  pictures: '815da3559a4eb9419166254e5b75855426d150cdc8f18544a032eaeaef913069',
};
