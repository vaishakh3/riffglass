// Prepare once in a separate process. Keep the game's mesh identities across ticks,
// including rigid instances that use the same mesh with a different spin.
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createZephyr } from '../docs/examples/zephyr/create.mjs';
import { commandInput } from '../src/game-recording.mjs';
import { core, loadProject } from '../src/project.mjs';

const [temp, game] = process.argv.slice(2);
const zephyr = game === 'Zephyr';
assert.ok(zephyr || game === 'Aphelion');
const project = zephyr ? createZephyr(join(temp, 'zephyr')) : join(import.meta.dirname, '../docs/examples/aphelion');
const { commands } = JSON.parse(readFileSync(join(project, zephyr ? 'flight.json' : 'route.json')));
const { value, evaluator } = loadProject(project).game(game);
const world = core.makeAuthoredGame(value, evaluator);
const ids = new Map(), frames = [];
function capture({ scene, tick }) {
  assert.equal(tick, frames.length);
  const objects = scene.objects.map(object => {
    assert.ok(!object.actor && !object.dynamic);
    const mesh = object.instance?.mesh ?? object.mesh;
    if (!ids.has(mesh)) ids.set(mesh, ids.size);
    const { id, position, yaw, scale } = object;
    return { id, position, yaw, scale, mesh: ids.get(mesh), instance: object.instance && { ...object.instance, mesh: undefined } };
  });
  frames.push({ ...scene, objects });
}
capture(world.snapshot());
for (const command of commands) {
  const input = commandInput(command);
  for (let i = 0; i < command.ticks; i++) capture(world.step(input));
}
const file = join(temp, 'game.js');
const { meshes, textures = [] } = core.packTextureMeshes([...ids.keys()]);
writeFileSync(file, 'const assets = [], images = [];\n');
for (const mesh of meshes) appendFileSync(file, 'assets.push(' + JSON.stringify(mesh) + ');\n');
for (const image of textures) appendFileSync(file, 'images.push(' + JSON.stringify(image) + ');\n');
appendFileSync(file, `
const mapNames = ${JSON.stringify(core.mapNames)};
const meshes = (${core.hydrateTextureMeshes})(assets, images);
const scenes = ${JSON.stringify(frames)};
for (const scene of scenes) for (const object of scene.objects) {
  object.mesh = meshes[object.mesh];
  if (object.instance) object.instance.mesh = object.mesh;
}
`);
