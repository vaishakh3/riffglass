// Stage a complete Aphelion project with two additional camera edits.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { capture } from '../../../src/jobs.mjs';
import { hash, loadProject, maximumTake } from '../../../src/project.mjs';

const source = name => new URL(name, import.meta.url);
const takePath = 'takes/orbit.take';
const plan = (project, name) => project.plan(project.target(name));

// Event IDs include the module path. Keep the actual main.rg declarations
// and all of their private dependencies, appending only in a new directory.
export function stageCut(root, { take, commands } = {}) {
  mkdirSync(root);
  for (const name of ['riffglass.json', 'riffglass.lock.json', 'main.rg', 'table.rg', 'route.json']) {
    copyFileSync(source(name), join(root, name));
  }
  const original = loadProject(root);
  let recording;
  if (take !== undefined) {
    const file = statSync(take);
    assert.ok(file.isFile() && file.size <= maximumTake, 'Expected a take of at most 32 MiB');
    const bytes = readFileSync(take);
    original.write(takePath, bytes);
    recording = { content: hash(bytes) };
  } else {
    if (commands) original.write('player.json', JSON.stringify({ commands }));
    recording = capture(original, 'Aphelion', takePath, undefined, commands ? 'player.json' : 'route.json', { compact: true });
  }
  const game = original.game('Aphelion').fingerprint;
  // Compare channels across historical builds without rewriting any inputs.
  // Game-version validation and all rendering still use the complete bytes.
  const { version, ...channels } = JSON.parse(original.read(takePath, maximumTake));
  assert.equal(version, game, 'The recording belongs to another game build');
  assert.equal(channels.game, 'main.rg#Aphelion');
  const channelsSha256 = hash(JSON.stringify(channels) + '\n');
  const originalCut = plan(original, 'Eclipse');
  const eclipse = originalCut.fingerprint;
  assert.equal(originalCut.inputs[takePath], recording.content);
  const main = join(root, 'main.rg');
  writeFileSync(main, readFileSync(main, 'utf8') + '\n' + readFileSync(source('periapsis.rg'), 'utf8'));
  const project = loadProject(root);
  assert.equal(project.game('Aphelion').fingerprint, game, 'Game changed');
  assert.equal(plan(project, 'Eclipse').fingerprint, eclipse, 'Eclipse changed');
  return { project, recording, channelsSha256, game, eclipse };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values, positionals } = parseArgs({ options: { take: { type: 'string' } }, allowPositionals: true });
  if (positionals.length !== 1) throw new Error('Pass a new project directory and optionally --take orbit.take.');
  const { project, recording } = stageCut(positionals[0], values);
  console.log(project.root + '\nRecording SHA-256 ' + recording.content);
}
