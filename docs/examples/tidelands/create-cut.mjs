// Stage the original game and both films in a new project directory.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { capture } from '../../../src/jobs.mjs';
import { core, hash, loadProject, maximumTake } from '../../../src/project.mjs';

const source = name => new URL(name, import.meta.url);
const takePath = 'takes/evening.take';
const plan = (project, name) => project.plan(project.target(name));

function record(project, take, commands) {
  if (take !== undefined) {
    const file = statSync(take);
    assert.ok(file.isFile() && file.size <= maximumTake, 'Expected a take of at most 32 MiB');
    const bytes = readFileSync(take);
    project.write(takePath, bytes);
    return { output: takePath, content: hash(bytes) };
  }
  if (commands !== undefined) project.write('player.json', JSON.stringify({ commands }));
  return capture(project, 'Tidelands', takePath, undefined,
    commands === undefined ? 'route.json' : 'player.json', { compact: true });
}

export function stageCut(root, { take, commands } = {}) {
  if (take !== undefined && commands !== undefined) throw new Error('Choose a recording or commands.');
  mkdirSync(root);
  for (const name of ['riffglass.json', 'riffglass.lock.json', 'route.json', 'main.rg',
    'ferry.rg', 'headland.rg', 'inlet.rg', 'score.rg', 'signals.rg', 'wharf.rg']) {
    copyFileSync(source(name), join(root, name));
  }
  const original = loadProject(root);
  const game = original.game('Tidelands').fingerprint;
  const recording = record(original, take, commands);
  const evening = plan(original, 'EveningService').fingerprint;

  // Keep the event declarations in main.rg. Check both cuts against the
  // same bytes, including the new half-second handles, before writing the edit.
  const main = original.read('main.rg') + '\n' + readFileSync(source('second-bell.rg'), 'utf8');
  const project = loadProject(root, new Map(), { overlay: new Map([['main.rg', main]]) });
  assert.equal(project.game('Tidelands').fingerprint, game, 'Game changed');
  assert.equal(plan(project, 'EveningService').fingerprint, evening, 'EveningService changed');
  const trailer = plan(project, 'SecondBell');
  const input = core.timeline(trailer.value).segments[0].clip.take;
  assert.equal(input.game, 'main.rg#Tidelands');
  assert.equal(input.version, game, 'The recording belongs to another game build');
  assert.equal(trailer.inputs[takePath], recording.content);
  original.write('main.rg', main);
  return { project, recording, game, evening };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values, positionals } = parseArgs({ options: { take: { type: 'string' } }, allowPositionals: true });
  if (positionals.length !== 1) throw new Error('Pass a new project directory and optionally --take evening.take.');
  const { project, recording } = stageCut(positionals[0], values);
  console.log(project.root + '\nRecording SHA-256 ' + recording.content);
}
