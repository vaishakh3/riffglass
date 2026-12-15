// WebGL2 completed frames for real gameplay poses. See game-shadows.md.
// Use npm ci, a pinned --chrome and --baseline pointing at a trusted previous checkout.
// --pictures alone compares all ticks, untimed. --still repeats one pose through the cache.
// An identical graphics factory and scene bundle isolate the two stage-gl.mjs versions.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createFields } from '../src/fields.mjs';
import { createGraphics } from '../src/graphics.mjs';
import { createPanels, panelFit } from '../src/panels.mjs';
import { createSphereShadows } from '../src/sphere-shadows.mjs';
import { createStageRenderer } from '../src/stage-gl.mjs';
import { paired, percentile } from './paired-samples.mjs';

const { values } = parseArgs({ options: {
  baseline: { type: 'string' }, chrome: { type: 'string' }, output: { type: 'string' },
  game: { type: 'string', default: 'Zephyr' }, size: { type: 'string', default: '640x360' },
  start: { type: 'string' }, frames: { type: 'string' }, blocks: { type: 'string', default: '5' },
  pictures: { type: 'boolean' }, smoke: { type: 'boolean' }, gpu: { type: 'boolean' }, still: { type: 'boolean' },
} });
const { game, pictures = false, smoke = false, still = false } = values;
const start = Number(values.start ?? (pictures ? 1 : game === 'Zephyr' ? 50 : 36));
const frames = Number(values.frames ?? (pictures ? 0 : smoke ? 6 : 32));
const blocks = pictures || smoke ? 1 : Number(values.blocks);
const [width, height] = values.size.split('x').map(Number);
assert.ok(values.baseline && ['Zephyr', 'Aphelion'].includes(game));
assert.ok(/^\d+x\d+$/.test(values.size) && width / height === 16 / 9 && width >= 320 && width <= 3840);
assert.ok(Number.isInteger(start) && start > 0 && Number.isInteger(frames) && frames >= (pictures ? 0 : smoke ? 1 : 24));
assert.ok(Number.isInteger(blocks) && (pictures || smoke || blocks >= 5));
const prior = await import(pathToFileURL(resolve(values.baseline, 'src/stage-gl.mjs')));
const graphics = `(${createGraphics})(undefined, undefined, undefined, (${createFields})(), undefined,
  (${createPanels})(${JSON.stringify(panelFit)}), undefined, undefined, undefined, (${createSphereShadows})())`;
const setup = `const engines = { candidate: ${createStageRenderer}, baseline: ${prior.createStageRenderer} };`;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const args = values.gpu ? ['--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const report = {
  game, start, frames, still, pictures, smoke, width, height, args, node: process.version, cpu: cpus()[0].model,
  lock: sha(readFileSync(new URL('../package-lock.json', import.meta.url))),
  candidate: sha(String(createStageRenderer)), baseline: sha(String(prior.createStageRenderer)), graphics: sha(graphics),
  completion: 'gl.readPixels full RGBA8', columns: ['submitMs', 'completeMs', 'calls', 'triangles', 'shadowCalls',
    'shadowTriangles', 'shadowMaps', 'reusedShadowMaps', 'uploads', 'uploadedBytes', 'geometryBytes'], runs: [], failures: [],
};
const temp = mkdtempSync(join(tmpdir(), 'riffglass-game-shadows-'));
const server = createServer((req, res) => {
  if (req.url === '/') res.end('<!doctype html><script src="/game.js"></script>');
  else if (req.url === '/game.js') createReadStream(join(temp, 'game.js')).pipe(res);
  else res.writeHead(404).end();
});
try {
  execFileSync(process.execPath, [join(import.meta.dirname, 'game-shadows-fixture.mjs'), temp, game]);
  report.poses = sha(readFileSync(join(temp, 'game.js')));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { chromium } = await import('playwright');
  const sequence = pictures ? ['candidate', 'baseline'] : ['candidate', 'baseline', 'baseline', 'candidate'];
  for (let i = 0; i < blocks; i++) {
    const browser = await chromium.launch({ executablePath: values.chrome ?? process.env.RIFFGLASS_CHROME, args });
    try {
      report.browser = browser.version();
      const page = await browser.newPage({ deviceScaleFactor: 1 });
      page.on('pageerror', e => report.failures.push(e.message));
      await page.goto('http://127.0.0.1:' + server.address().port + '/');
      await page.addScriptTag({ content: `${setup} const helpers = () => ${graphics};` });
      const runs = [];
      report.runs.push(runs);
      for (const engine of sequence) {
        const run = await page.evaluate(async ({ engine, width, height, start, frames, still, pictures }) => {
          const canvas = Object.assign(document.createElement('canvas'), { width, height });
          const stage = engines[engine](canvas, helpers());
          const { gl } = stage;
          const ext = gl.getExtension('WEBGL_debug_renderer_info');
          const adapter = { name: gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER), samples: gl.getParameter(gl.SAMPLES) };
          const pixels = new Uint8Array(width * height * 4);
          const hashes = [], rows = [];
          const stop = frames ? start + frames : scenes.length;
          if (start >= scenes.length || stop > scenes.length) throw new Error('Requested ticks outside recording');
          for (let t = Math.max(0, start - 8); t < stop; t++) {
            const before = pictures ? 0 : performance.now();
            stage.render(scenes[still ? start : t]);
            const submit = pictures ? 0 : performance.now() - before;
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            const complete = pictures ? 0 : performance.now() - before;
            if (gl.getError() || gl.isContextLost()) throw new Error('WebGL failure at tick ' + t);
            if (t < start) continue;
            const s = stage.stats();
            rows.push([submit, complete, s.calls, s.triangles, s.shadowCalls, s.shadowTriangles, s.shadowMaps,
              s.reusedShadowMaps, s.uploads, s.uploadedBytes, s.geometryBytes]);
            const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels));
            hashes.push(Array.from(digest, v => v.toString(16).padStart(2, '0')).join(''));
          }
          stage.dispose();
          return { engine, adapter, hashes, rows };
        }, { engine, width, height, start, frames, still, pictures });
        runs.push(run);
        assert.deepEqual(run.adapter, report.runs[0][0].adapter);
        assert.deepEqual(run.hashes, report.runs[0][0].hashes, 'Full RGBA frame hashes changed');
        if (!still && run.hashes.length > 1) assert.ok(new Set(run.hashes).size > 1, 'No visible motion');
      }
    } finally { await browser.close(); }
  }
  assert.deepEqual(report.failures, []);
  if (!pictures) for (const [index, name] of report.columns.slice(0, 2).entries()) {
    for (const q of [0.5, 0.95]) {
      const metric = name + 'P' + q * 100;
      const perRun = run => percentile(run.rows.map(row => row[index]), q);
      if (index === 0 && report.runs.some(block => block.some(run => perRun(run) === 0))) {
        report[metric] = { unavailable: 'Below timer resolution' };
        continue;
      }
      const { riffglass, three, ...score } = paired(report.runs, perRun);
      report[metric] = { candidate: riffglass, baseline: three, ...score };
    }
  }
} catch (error) {
  report.failures.push(error.message);
  throw error;
} finally {
  server.close();
  rmSync(temp, { recursive: true, force: true });
  const json = JSON.stringify(report, null, 2) + '\n';
  if (values.output) writeFileSync(values.output, json);
  else process.stdout.write(json);
}
