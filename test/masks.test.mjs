import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { framePng, graphics, mixWav } from '../src/artifacts.mjs';
import { render, renderWebGL } from '../src/jobs.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-masks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  const initial = loadProject(root);
  function pin(kind, width, height, frames, samples, pixels) {
    const header = { format: 'riffglass.media/1', source: hash(pixels), kind, width, height, frames, samples };
    const bytes = Buffer.concat([Buffer.from(JSON.stringify(header) + '\n'), pixels]);
    const path = `media/objects/${hash(bytes)}.rgmedia`;
    initial.write(path, bytes);
    return path;
  }
  const matte = pin('image', 2, 1, 1, 0, Buffer.from([0, 0, 0, 0, 255, 255, 255, 255]));
  const gray = pin('image', 1, 1, 1, 0, Buffer.from([128, 128, 128, 128]));
  const pcm = Buffer.alloc(48_000 * 4);
  for (let at = 0; at < pcm.length; at += 2) pcm.writeInt16LE(12000, at);
  const tone = pin('audio', 0, 0, 0, 48_000, pcm);
  writeFileSync(join(root, 'main.rg'), `
input gradient: Media = mediaFile("${matte}")
input gray: Media = mediaFile("${gray}")
input toneWav: Media = mediaFile("${tone}")
const full = roundedMask(radius = 0)
const base = shape(full, 1s, fill = "#ffffff")
const notch: Mask = polygonMask([maskPoint(0, 0), maskPoint(1, 0), maskPoint(1, 0.35),
    maskPoint(0.35, 0.35), maskPoint(0.35, 1), maskPoint(0, 1)])
video Plain { sequence [base.narrate(toneWav, at = 0s).trim(250ms, 750ms).retime(2)] }
video Nested {
  let inner = base.narrate(toneWav, at = 0s).withMask(notch)
  sequence [inner.withMask(ellipseMask()).trim(250ms, 750ms).retime(2)]
}
video Feather {
  let mask = roundedMask(x = 0.25, y = 0.25, width = 0.5, height = 0.5, radius = 0, feather = 0.25)
  sequence [base.withMask(mask)]
}
video Bitmap {
  let black = shape(full, 1s, fill = "#00000000")
  sequence [black.overlay(base, at = 0s, mask = imageMask(gradient), opacity = 0.5)]
}
video Luma { sequence [base.withMask(imageMask(gray, channel = "luma"))] }
video Negated { sequence [base.withMask(imageMask(gradient, invert = true))] }
video Spot {
  let white = shape(full, 100ms, fill = "#ffffff80")
  sequence [white.withMask(ellipseMask(x = 0.25, y = 0.25, width = 0.5, height = 0.5))]
}
video Crossing {
  let mask = polygonMask([maskPoint(0, 0), maskPoint(1, 1), maskPoint(1, 0), maskPoint(0, 1)])
  sequence [base.withMask(mask)]
}
video Outside { sequence [base.withMask(ellipseMask(x = 0.5, width = 0.9))] }
video WrongInput { sequence [base.withMask(imageMask(toneWav))] }
export Plain to "plain.mp4" at 10fps
export Nested to "nested.mp4" at 10fps
export Feather to "feather.mp4" at 10fps
export Bitmap to "bitmap.mp4" at 10fps
export Luma to "luma.mp4" at 10fps
export Negated to "negated.mp4" at 10fps
export Spot to "spot.mp4" at 10fps
export Crossing to "crossing.mp4" at 10fps
export Outside to "outside.mp4" at 10fps
export WrongInput to "wrong-input.mp4" at 10fps
`);
  const project = loadProject(root);
  function edit(target) {
    return core.timeline(project.plan(project.target(target)).value);
  }
  function pixel(target) {
    const surface = graphics.raster(16, 16);
    graphics.draw(surface, edit(target).sample(core.zero));
    return (x, y) => [...surface.pixels.subarray((y * 16 + x) * 4, (y * 16 + x + 1) * 4)];
  }
  return { root, project, edit, pixel, matte, gray };
}

test('intersects nested vector masks, feathers edges and preserves trim and retime audio', t => {
  const { edit, pixel } = fixture(t);
  const at = pixel('Nested');
  assert.deepEqual(at(3, 8), [255, 255, 255, 255]);
  assert.deepEqual(at(8, 8), [0, 0, 0, 0]);
  assert.deepEqual(at(0, 0), [0, 0, 0, 0]);
  const feather = pixel('Feather');
  assert.deepEqual([feather(3, 8)[3], feather(4, 8)[3], feather(8, 8)[3]], [96, 159, 255]);
  assert.equal(core.show(edit('Nested').duration), '1/4');
  assert.deepEqual(mixWav(edit('Nested')), mixWav(edit('Plain')));
  for (const target of ['Crossing', 'Outside', 'WrongInput']) {
    assert.throws(() => edit(target), error => error.code === 'RG441' && error.location.file === 'main.rg');
  }
});

test('resamples pinned alpha and linear luma mattes and inspects them without exposing the source pixels', t => {
  const { root, pixel, matte, gray } = fixture(t);
  assert.deepEqual(pixel('Bitmap')(0, 8), [0, 0, 0, 0]);
  assert.deepEqual(pixel('Bitmap')(7, 8), [255, 255, 255, 56]);
  assert.deepEqual(pixel('Bitmap')(15, 8), [255, 255, 255, 128]);
  assert.deepEqual(pixel('Luma')(8, 8), [255, 255, 255, 28]);
  assert.deepEqual(pixel('Negated')(0, 8), [255, 255, 255, 255]);
  assert.deepEqual(pixel('Negated')(15, 8), [0, 0, 0, 0]);
  const service = projectService(root);
  const bitmap = service.inspect('Bitmap');
  assert.deepEqual(bitmap.overlays[0].mask, { kind: 'image', channel: 'alpha', invert: false, source: matte, size: [2, 1] });
  assert.ok(bitmap.inputs[matte]);
  assert.equal(service.frame('Luma', 0, 128, 72).meta.masks[0].source, gray);
  const spec = { format: 'riffglass.batch/1', id: 'matte-review', variants: [
    { id: 'nested', target: 'Nested', expect: { maskKinds: ['polygon', 'rounded', 'ellipse'] } },
  ] };
  const result = JSON.parse(execFileSync(process.execPath, [cli, 'render-batch', '-', '--check', '--project', root, '--json'],
    { input: JSON.stringify(spec) }));
  assert.deepEqual(result.variants[0].actual.maskKinds, ['ellipse', 'polygon', 'rounded']);
  assert.equal(result.status, 'ready');
});

test('keeps straight alpha in checkpoint PNGs and composites MP4 against black in linear light', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, t => {
  const { root, project, edit, pixel } = fixture(t);
  assert.deepEqual(pixel('Spot')(8, 8), [255, 255, 255, 128]);
  const delivery = render(project, project.target('Spot'), { size: '128x72' });
  assert.equal(delivery.video.alphaBackdrop, '#000000');
  const sequence = `${delivery.sequence}/frame-000000.png`;
  assert.deepEqual(readFileSync(join(root, sequence)), framePng(edit('Spot').sample(core.zero), 128, 72));
  const luma = execFileSync('ffmpeg', ['-v', 'error', '-i', join(root, delivery.output), '-map', '0:v:0',
    '-frames:v', '1', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', 'pipe:1']);
  const halfWhite = Math.round(16 + 219 * (1.099 * (128 / 255) ** 0.45 - 0.099));
  assert.ok(Math.abs(luma[36 * 128 + 64] - halfWhite) <= 2);
  assert.ok(Math.abs(luma[0] - 16) <= 2);
});

test('matches the Studio preview and masked frame in WebGL delivery after cache recovery', {
  skip: !process.env.RIFFGLASS_CHROME,
}, async t => {
  const { root, project } = fixture(t);
  const options = { size: '128x72', frame: '2', chrome: process.env.RIFFGLASS_CHROME };
  const delivery = await renderWebGL(project, project.target('Nested'), options);
  assert.equal(delivery.renderer.layeredCompositing, 'software-linear-srgb');
  const preview = projectService(root).frame('Nested', 2, 128, 72);
  assert.deepEqual(readFileSync(join(root, delivery.output)), preview.bytes);
  const reused = await renderWebGL(project, project.target('Nested'), options);
  assert.equal(reused.browserStarted, false);
  assert.equal(reused.reusedFrames, 1);
});

test('layered frames of a WebGL delivery are the same bytes drawn on one core or shared among several', {
  skip: !process.env.RIFFGLASS_CHROME,
}, async t => {
  const frames = async workers => {
    const { root, project } = fixture(t);
    process.env.RIFFGLASS_RENDER_WORKERS = workers;
    t.after(() => delete process.env.RIFFGLASS_RENDER_WORKERS);
    const delivery = await renderWebGL(project, project.target('Feather'), { size: '128x72', range: '0:6', pngOnly: true, chrome: process.env.RIFFGLASS_CHROME });
    return Array.from({ length: 6 }, (_, index) => readFileSync(join(root, delivery.sequence, `frame-${String(index).padStart(6, '0')}.png`)).toString('base64'));
  };
  const alone = await frames('1');
  assert.equal(alone.length, 6);
  assert.deepEqual(await frames('3'), alone);
});
