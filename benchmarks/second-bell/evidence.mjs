import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { mixWav, sampleBoundary } from '../../src/artifacts.mjs';
import { build } from '../../src/jobs.mjs';
import { core, hash, loadProject } from '../../src/project.mjs';
import { edits, shots, target } from './script.mjs';

const takePath = 'takes/evening.take';
const models = ['Packet', 'Workshop', 'Loft', 'Tower', 'Arch', 'Tree', 'Basalt', 'Grass', 'Summit'];
const digest = value => hash(JSON.stringify(value, (_, v) => typeof v === 'bigint' ? String(v) : v));

export function sources(root) {
  const names = readdirSync(root, { recursive: true }).filter(name => name.endsWith('.rg') ||
    ['riffglass.json', 'riffglass.lock.json', 'route.json'].includes(name));
  return Object.fromEntries(names.sort().map(name => [name, hash(readFileSync(join(root, name)))]));
}

// Compare on the exact rational clocks. A clipped tail is not a new strike.
// Muting the opening take leaves its retimed cue in the timeline at zero gain.
function anchors(film, game) {
  const take = film.segments[0].clip.take;
  assert.equal(take.version, game);
  const toll = take.events.filter(e => e.id === 'main.rg#Toll');
  const arrival = take.events.filter(e => e.id === 'main.rg#Arrived');
  assert.equal(toll.length, 3);
  assert.equal(arrival.length, 1);
  const events = [toll[1], toll[0], toll[1], arrival[0]];
  const sounds = ['BellEast', 'BellWest', 'BellEast', 'Landing'].map(name => 'score.rg#' + name);
  const strikes = film.audio.filter(c => sounds.includes(c.media.id) && core.compare(c.sourceStart, core.zero) === 0 &&
    c.gain > 0 && !c.envelopes.some(e => e.gain === 0)).sort((a, b) => core.compare(a.start, b.start));
  assert.deepEqual(strikes.map(c => c.media.id), sounds);
  assert.equal(film.segments.length, 4);
  return strikes.map((cue, i) => {
    const { start, clip } = film.segments[i];
    const frame = 12 + i * 24, at = core.tickTime(frame, 24);
    assert.equal(core.compare(cue.start, at), 0);
    assert.equal(core.compare(cue.speed, core.one), 0);
    assert.equal(core.asNumber(clip.speed), i === 0 ? 0.25 : 1);
    const source = core.add(clip.start, core.mul(core.sub(at, start), clip.speed));
    const { id, tick } = events[i];
    assert.equal(core.compare(source, core.tickTime(tick, take.tickRate)), 0);
    const samplePair = Number(sampleBoundary(cue.start, 48_000));
    assert.equal(samplePair, 24_000 + 48_000 * i);
    return { frame, samplePair, event: id, tick, sound: cue.media.id };
  });
}

// This is a sampling check of the edited parameters. Only the review PNGs
// have been drawn here. The renderer makes its own cache decisions.
function samples(film, previous, index) {
  const frames = Array.from({ length: 96 }, (_, frame) => {
    const { view, light } = film.sample(core.tickTime(frame, 24));
    assert.ok(view && light);
    return digest([view, light]);
  });
  const changed = previous ? frames.flatMap((h, i) => h === previous[i] ? [] : [i]) : [];
  const first = index && 24 * shots.indexOf(edits[index - 1].shot);
  assert.deepEqual(changed, index ? Array.from({ length: 24 }, (_, i) => first + i) : []);
  return { frames, cameraAndLight: {
    sha256: digest(frames), changedRange: index ? [first, first + 24] : null,
    changedFrames: changed.length,
    shots: Object.fromEntries(shots.map((shot, i) => [shot, digest(frames.slice(24 * i, 24 * (i + 1)))])),
  } };
}

export function verifier(base) {
  const baseline = new Map([[takePath, readFileSync(join(base, takePath))]]);
  let reference;
  function compare(name, bytes) {
    if (!baseline.has(name)) baseline.set(name, bytes);
    else assert.ok(baseline.get(name).equals(bytes), name + ' changed');
    return hash(bytes);
  }
  function observe(root) {
    let previous;
    const states = [];
    function checkpoint(index, state) {
      const project = loadProject(root);
      const cached = [], assets = {};
      const meshes = [...project.program.exports.values()].filter(item => item.type === 'Mesh');
      assert.deepEqual(meshes.map(m => m.name).sort(), [...models].sort());
      for (const name of ['Tidelands', ...models]) {
        const { output, manifest, fingerprint, cached: hit } = build(project, project.target(name));
        if (hit) cached.push(name);
        const bytes = readFileSync(join(root, output));
        const data = JSON.parse(readFileSync(join(root, manifest), 'utf8'));
        assert.equal(data.fingerprint, fingerprint);
        const sha256 = compare(output, bytes);
        assert.equal(data.outputs[project.target(name).path].sha256, sha256);
        const asset = { fingerprint, sha256, bytes: bytes.length };
        if (name !== 'Tidelands') {
          asset.parts = data.asset.parts.map(part => part.key);
          assert.ok(asset.parts.length && asset.parts.every(Boolean));
          asset.triangles = data.asset.triangles;
        }
        assets[name] = asset;
      }
      const take = compare(takePath, readFileSync(join(root, takePath)));
      const evening = project.plan(project.target('EveningService'));
      const trailer = project.plan(project.target(target));
      assert.equal(evening.inputs[takePath], take);
      assert.equal(trailer.inputs[takePath], take);
      assert.equal(trailer.fingerprint, state.fingerprint);
      const film = core.timeline(trailer.value);
      const cues = anchors(film, assets.Tidelands.fingerprint);
      const wav = mixWav(film);
      assert.equal(wav.length, 44 + 4 * 192_000);
      assert.ok(wav.subarray(44).some(byte => byte));
      const soundtrack = compare('SecondBell.wav', wav);
      const constants = { take, game: assets.Tidelands.fingerprint, eveningService: evening.fingerprint,
        soundtrack, samplePairs: (wav.length - 44) / 4, cues, assets };
      reference ??= constants;
      assert.deepEqual(constants, reference);
      const { frames, cameraAndLight } = samples(film, previous, index);
      previous = frames;
      states.push({ fingerprint: state.fingerprint, cached, constantsSha256: digest(constants), cameraAndLight });
    }
    return { checkpoint, states };
  }
  return { observe, constants: () => reference };
}
