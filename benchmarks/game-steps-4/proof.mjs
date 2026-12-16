import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { live, sha as sha256 } from '../game-steps-3/plan.mjs';

// Executed only after a child's final measurement, or on a synthetic test.
export async function prove(load, plan, commands, inputs) {
  const { value, evaluator, sounds } = plan;
  const { core } = await load('project');
  const { createGamePictureKey } = await load('authored-player');
  const { recordAuthoredGame, verifyAuthoredReplay } = await load('game-recording');
  const start = () => core.makeAuthoredGame(value, evaluator);
  // Exercise the same declaration path as the standalone player, in memory.
  // The normalized declarations must also match A's original byte digest.
  function playback(source) {
    const sound = new Map(sounds);
    const texture = id => plan.textures.get(id);
    const meshes = (plan.player ?? plan).meshes;
    const runtime = core.createEvaluator(source, { readSound: id => sound.get(id), readTexture: texture,
      readSky: texture, bakeTexture: texture, readMesh: id => meshes.get(id),
      readFont: path => ({ key: path.split('/').at(-1).split('.')[0] }) });
    const game = { ...runtime.evaluate(value.id), id: value.id };
    const world = core.makeAuthoredGame(game, runtime);
    let last;
    const pictures = live({ core, createGamePictureKey, inputs, start: () => ({
      snapshot: () => world.snapshot(), step: step => (last = world.step(step)),
    }) });
    const finalState = sha256(JSON.stringify([last.state, last.hud, last.events, last.cues, last.music, last.result],
      (_, field) => typeof field === 'bigint' ? field.toString() : field));
    return { pictures, finalState };
  }

  const { webPackage } = await load('web');
  const { copyrightLine } = await load('credits');
  const html = Buffer.from(webPackage(plan, copyrightLine(plan.legal)));
  const packageSize = { bytes: html.length, gzip: gzipSync(html, { level: 9 }).length, digest: sha256(html) };
  const { take, replay } = recordAuthoredGame(value, evaluator, commands, sounds);
  const identity = ({ version, ...body }) => sha256(JSON.stringify(body));
  const recorded = { take: identity(take), replay: identity(replay), checkpointHash: replay.checkpointHash,
    final: replay.checkpoints.at(-1)[1] };
  assert.deepEqual(verifyAuthoredReplay(value, evaluator, replay), { ticks: inputs.length, digest: recorded.final });
  const pictures = live({ core, createGamePictureKey, inputs, start });
  const player = (plan.player ?? plan).language;
  const ordinary = playback(JSON.parse(player));
  const previous = JSON.parse(player, function (key, field) {
    if (key === 'dispatch' && (this.kind === 'call' && this.builtin ||
        this.kind === 'method' && !this.variant && this.target?.type)) return undefined;
    return field;
  });
  const oldDigest = sha256(JSON.stringify(previous));
  const fallback = playback(previous);
  return { recorded, pictures, ordinary, oldDigest, fallback, packageSize };
}
