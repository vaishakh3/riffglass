import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { graphics, mixWav, waveformPeaks } from '../src/artifacts.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-composite-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  const project = loadProject(root);
  function object(info, payload) {
    const header = { format: 'riffglass.media/1', source: hash(payload), ...info };
    const bytes = Buffer.concat([Buffer.from(JSON.stringify(header) + '\n'), payload]);
    const path = `media/objects/${hash(bytes)}.rgmedia`;
    project.write(path, bytes);
    return path;
  }
  const color = values => object({ kind: 'image', frames: 1, samples: 0, width: 1, height: 1 }, Buffer.from(values));
  const red = color([255, 0, 0, 255]);
  const blue = color([0, 0, 255, 255]);
  const partial = color([0, 0, 255, 128]);
  const samples = Buffer.alloc(48_000 * 2 * 4);
  for (let i = 0; i < samples.length; i += 2) samples.writeInt16LE(12_000, i);
  const voice = object({ kind: 'audio', frames: 0, samples: samples.length / 4, width: 0, height: 0 }, samples);
  writeFileSync(join(root, 'main.rg'), `
input red: Media = mediaFile("${red}")
input blue: Media = mediaFile("${blue}")
input partial: Media = mediaFile("${partial}")
input voice: Media = mediaFile("${voice}")
video Blended {
    let first = still(red, 2s).narrate(voice, at = 0s, pan = -1)
    let second = still(blue, 2s).narrate(voice, at = 0s, pan = 1)
    sequence [dissolve(first, second, overlap = 1s)]
}
video Inset {
    let upper = still(blue, 1s)
    let lower = still(red, 3s)
    let inset = lower.overlay(upper, at = 1s, opacity = 0.5, x = 0.25, y = 0.25, width = 0.5, height = 0.5)
    sequence [inset.trim(1250ms, 2750ms).retime(2)]
}
video Alpha {
    sequence [still(red, 1s).overlay(still(partial, 1s), at = 0s, opacity = 0.5)]
}
video Tail {
    sequence [still(red, 2s).narrate(voice, at = 0s).audioGain(gain = 0.5, fadeOut = 1s).trim(1s, 2s).retime(2)]
}
export Blended to "blended.mp4" at 30fps
export Inset to "inset.mp4" at 30fps
export Alpha to "alpha.mp4" at 30fps
export Tail to "tail.mp4" at 30fps
`);
  const compiled = loadProject(root);
  return target => core.timeline(compiled.plan(compiled.target(target)).value);
}

function picture(edit, seconds) {
  const surface = graphics.raster(16, 16);
  graphics.draw(surface, edit.sample(core.decimal(seconds)));
  return (x, y) => [...surface.pixels.subarray((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)];
}

test('dissolves in linear light and crossfades stereo samples on the same clock', t => {
  const make = fixture(t);
  const edit = make('Blended');
  assert.equal(core.show(edit.duration), '3');
  assert.equal(core.show(edit.overlays[0].start), '1');
  assert.deepEqual(picture(edit, 1.5)(8, 8), [188, 0, 188, 255]);
  assert.deepEqual(picture(edit, 1)(0, 0), [255, 0, 0, 255]);
  assert.deepEqual(picture(edit, 2)(0, 0), [0, 0, 255, 255]);
  assert.deepEqual(picture(edit, 1.5)(8, 8), [188, 0, 188, 255]);
  const pcm = mixWav(edit).subarray(44);
  const sample = at => [pcm.readInt16LE(at * 4), pcm.readInt16LE(at * 4 + 2)];
  assert.deepEqual(sample(48_000), [12_000, 0]);
  assert.deepEqual(sample(72_000), [6_000, 6_000]);
  assert.deepEqual(sample(96_000), [0, 12_000]);
  const levels = waveformPeaks(edit, edit.duration, 3);
  assert.deepEqual(levels[0], [12_000 / 32767, 0]);
  assert.deepEqual(levels[2], [0, 12_000 / 32767]);
  const ranges = [core.zero, core.decimal(1.795), core.decimal(2.22), edit.duration];
  const assembled = ranges.slice(1).map((last, i) => mixWav(edit, 48_000, ranges[i], last).subarray(44));
  assert.deepEqual(Buffer.concat(assembled), pcm);

  const tail = mixWav(make('Tail')).subarray(44);
  assert.equal(tail.length / 4, 24_000);
  assert.equal(tail.readInt16LE(0), 6000);
  assert.equal(tail.readInt16LE(12_000 * 4), 3000);
});

test('positions a retimed inset exactly and composites straight source alpha', t => {
  const make = fixture(t);
  const inset = make('Inset');
  assert.equal(core.show(inset.overlays[0].end), '3/8');
  const visible = picture(inset, 0.25);
  assert.deepEqual(visible(1, 1), [255, 0, 0, 255]);
  assert.deepEqual(visible(6, 6), [188, 0, 188, 255]);
  assert.deepEqual(picture(inset, 0.375)(6, 6), [255, 0, 0, 255]);
  assert.deepEqual(picture(make('Alpha'), 0)(8, 8), [224, 0, 137, 255]);
});
