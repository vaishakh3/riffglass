import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { graphics } from '../src/artifacts.mjs';
import { preflightBatch } from '../src/batch.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { filmText } from '../src/typography.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));

function workspace(t, template) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-font-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, template);
  return { root, cli: (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args, '--json', '--project', root], { encoding: 'utf8' })) };
}

test('shapes joined and bidirectional runs, Indic fallback, and canonical accents with measured safe areas', () => {
  const style = { fonts: [], align: 'start', direction: 'auto', safeArea: 0.1,
    captionColor: '#fff3d8', captionBackground: '#151018', locale: 'und' };
  const width = 480;
  const shaped = text => filmText(text, 'caption', width, 360, style, undefined, undefined, true);
  const arabic = shaped('مسار 23');
  const nonjoining = shaped('م‌س‌ا‌ر 23');
  assert.equal(arabic.direction, 'rtl');
  assert.deepEqual(arabic.unsupported, []);
  assert.notEqual(arabic.width, nonjoining.width);
  assert.deepEqual([arabic.x + arabic.tile.width, arabic.y + arabic.tile.height], [432, 324]);
  const indic = shaped('नमस्ते भारत');
  assert.equal(indic.x, 48);
  assert.deepEqual(indic.unsupported, []);
  assert.ok(new Set(indic.tile.pixels).size > 16);
  assert.deepEqual(shaped('Élan').tile.pixels, shaped('Élan').tile.pixels);
  assert.deepEqual(filmText('文字', 'caption', width, 360).unsupported, ['文', '字']);
});

test('pins and verifies a project font, inherits typography, and shares output with preview and batch', t => {
  const { root, cli } = workspace(t, 'motion');
  copyFileSync(new URL('../src/fonts/NotoSansArabic-Regular.ttf', import.meta.url), join(root, 'Brand.ttf'));
  const font = cli('ingest-font', 'Brand.ttf');
  assert.equal(font.output, `fonts/objects/${font.sha256}.ttf`);
  assert.equal(font.name, 'Noto Sans Arabic');
  rmSync(join(root, 'Brand.ttf'));
  writeFileSync(join(root, 'main.rg'), `input primary: Font = fontFile("${font.output}")
const words: String = control("المسار 23", label = "Caption")
video Localized {
    let style = typography([primary], align = "start", safeArea = 0.1, captionColor = "#bbff66", locale = "ar")
    let slate = card("Édition française", "नमस्ते भारत", 250ms).withCaption(words)
    let plaque = label("नमस्ते", 250ms)
    sequence [compose([slate, plaque]).withTypography(style).trim(0s, 500ms)]
}
export Localized to "localized.mp4" at 24fps
`);
  const checked = cli('check', 'Localized');
  assert.deepEqual(checked.inputs, { [font.output]: font.sha256 });
  const raster = cli('render', 'Localized', '--frame', '0', '--size', '320x180');
  const preview = projectService(root).frame('Localized', 0, 320, 180);
  assert.deepEqual(readFileSync(join(root, raster.output)), preview.bytes);
  const project = loadProject(root);
  const timeline = core.timeline(project.plan(project.target('Localized')).value);
  for (let frame of [0, 6]) {
    const scene = timeline.sample(core.frameTime(frame, core.fraction(24n)));
    assert.equal(scene.typography.fonts[0].key, font.sha256);
    assert.ok(graphics.measureSceneText(scene, 320, 180).every(entry => !entry.overflow && !entry.unsupported.length));
  }
  const caption = timeline.sample(core.zero);
  const pinned = graphics.shapedCaption(caption.caption, caption.typography, 480, 360);
  const fallback = graphics.shapedCaption(caption.caption, { ...caption.typography, fonts: [] }, 480, 360);
  assert.notDeepEqual(pinned.tile.pixels, fallback.tile.pixels, 'The nominated font takes precedence in the fallback stack');
  const preflight = preflightBatch(root, Buffer.from(JSON.stringify({
    format: 'riffglass.batch/1', id: 'language', variants: [
      { id: 'rtl', target: 'Localized', size: '320x180', expect: { captions: ['المسار 23'] } },
      { id: 'missing-glyphs', target: 'Localized', size: '320x180', controls: { 'main.rg#words': '文字' } },
    ],
  })));
  assert.equal(preflight.status, 'partial');
  assert.equal(preflight.variants[0].status, 'ready');
  assert.match(preflight.variants[1].diagnostics[0].message, /unsupported glyphs.*文.*字/);
  appendFileSync(join(root, font.output), 'changed');
  assert.throws(() => loadProject(root).plan(project.target('Localized')), { code: 'RG438', message: /pinned digest/ });
});

test('composites the exact same timed multiline caption pixels through software and WebGL delivery', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1' || !process.env.RIFFGLASS_CHROME, timeout: 30_000,
}, t => {
  const { root, cli } = workspace(t, 'stage');
  appendFileSync(join(root, 'main.rg'), `
video Localized {
    let style = typography(align = "start", safeArea = 0.1, locale = "ar")
    let captions = subtitles([subtitleCue(0s, 250ms, "محطة 23\\nÉdition française")])
    sequence [sceneShot(installation(near), duration = 250ms).withSubtitles(captions, burn = true).withTypography(style)]
}
export Localized to "film/localized.mp4" at 24fps
`);
  const width = 256;
  const height = 144;
  const args = ['render', 'Localized', '--frame', '0', '--size', `${width}x${height}`];
  const software = cli(...args);
  const gpu = cli(...args, '--renderer', 'webgl', '--chrome', process.env.RIFFGLASS_CHROME);
  assert.equal(gpu.renderer.backend, 'webgl2');
  const project = loadProject(root);
  const scene = core.timeline(project.plan(project.target('Localized')).value).sample(core.zero);
  const { x, y, tile } = graphics.shapedCaption(scene.timedSubtitle.text, scene.timedSubtitle.typography, width, height);
  for (const result of [software, gpu]) {
    const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', join(root, result.output),
      '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
    for (let row = 0; row < tile.height; row++) {
      const offset = ((y + row) * width + x) * 4;
      assert.deepEqual(pixels.subarray(offset, offset + tile.width * 4),
        Buffer.from(tile.pixels.subarray(row * tile.width * 4, (row + 1) * tile.width * 4)));
    }
  }
});
