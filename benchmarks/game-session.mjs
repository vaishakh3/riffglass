// Frame times of the template games over a long play session: each game is built by `riffglass build`, opened from
// disk in Chrome, started, and driven with held and changing keys while the page records the time between its
// animation frames. Measures the PRD metric "60 fps with 95th-percentile frame time at or below 20 ms over five minutes".
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const { values } = parseArgs({ options: {
  chrome: { type: 'string' }, output: { type: 'string' }, gpu: { type: 'boolean' }, headed: { type: 'boolean' }, only: { type: 'string' },
  seconds: { type: 'string', default: '300' }, width: { type: 'string', default: '1920' }, height: { type: 'string', default: '1080' },
} });
const seconds = Number(values.seconds);
assert.ok(seconds >= 10, 'Choose --seconds of 10 or more.');
const [width, height] = [Number(values.width), Number(values.height)];
const cli = join(resolve(import.meta.dirname, '..'), 'bin', 'riffglass.mjs');
const games = [['stage', 'DockingBay', 'play/docking-bay.html'], ['game', 'Switchyard', 'play/switchyard.html'],
  ['rover-rally', 'TimeTrial2D', 'play/rally-2d.html'], ['rover-rally', 'TimeTrial3D', 'play/rally-3d.html']];

const browser = await chromium.launch({
  executablePath: values.chrome, headless: !values.headed,
  args: values.gpu ? ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'] : [],
});
const results = [];
let renderer;
try {
  for (const [template, name, file] of games.filter(game => !values.only || game[1] === values.only)) {
    const root = mkdtempSync(join(tmpdir(), 'riffglass-session-'));
    try {
      execFileSync(process.execPath, [cli, 'init', root, '--template', template], { stdio: 'pipe' });
      execFileSync(process.execPath, [cli, 'build', name, '--project', root], { stdio: 'pipe' });
      const page = await browser.newPage({ viewport: { width, height } });
      const errors = [];
      page.on('pageerror', error => errors.push(String(error).slice(0, 200)));
      // Time spent inside each animation-frame callback: the page's own work for a frame, apart from waiting.
      await page.addInitScript(() => {
        const work = window.sessionWork = [];
        const ask = window.sessionAsk = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = callback => ask(now => {
          const from = performance.now();
          try { return callback(now); } finally { if (window.sessionGaps) work.push(performance.now() - from); }
        });
      });
      await page.goto(pathToFileURL(join(root, 'build', file)).href);
      await page.locator('canvas').first().waitFor();
      renderer ??= await page.evaluate(() => {
        const gl = document.createElement('canvas').getContext('webgl2');
        const info = gl?.getExtension('WEBGL_debug_renderer_info');
        return gl ? gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) : 'none';
      });
      // Start, and start again whenever a run ends.
      const begin = async () => {
        for (const label of ['Play', 'Start', 'Start run', 'Race again']) {
          const button = page.getByRole('button', { name: label, exact: true });
          if (await button.count() && await button.first().isVisible() && await button.first().isEnabled()) await button.first().click();
        }
      };
      await begin();
      await page.locator('canvas').first().click({ position: { x: 20, y: 20 } }).catch(() => {});
      await page.waitForTimeout(1000);
      const canvas = await page.evaluate(() => { const c = document.querySelector('canvas'); return [c.width, c.height]; });
      await page.evaluate(() => {
        const gaps = window.sessionGaps = [];
        let last;
        const tick = now => { if (last !== undefined) gaps.push(now - last); last = now; window.sessionAsk(tick); };
        window.sessionAsk(tick);
      });
      // Proof of play is the page's text (tick count, gate, time), read without a screenshot: taking one in Chrome
      // holds frames back, up to 100 ms in a trial here.
      const look = () => page.evaluate(() => document.body.innerText);
      const pictures = new Set();
      // A rally car is driven forward throughout and steered one way then the other; the other games are walked
      // round in turn with the action key between.
      const rally = template === 'rover-rally';
      const started = Date.now();
      let restarts = 0;
      if (rally) await page.keyboard.down('ArrowUp');
      for (let step = 0; Date.now() - started < seconds * 1000; step++) {
        const key = rally ? ['ArrowLeft', 'ArrowRight', 'ArrowRight', 'ArrowLeft'][step % 4]
          : ['ArrowDown', 'ArrowLeft', 'Space', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'][step % 9];
        await page.keyboard.down(key);
        await page.waitForTimeout(rally ? 400 : 700);
        await page.keyboard.up(key);
        await page.waitForTimeout(rally ? 900 : 300);
        if (step % 5 === 2) pictures.add(await look());
        if (rally && await page.getByRole('button', { name: 'Race again', exact: true }).isVisible().catch(() => false)) {
          // A held key does not carry into the next run; press it again.
          await page.keyboard.up('ArrowUp');
          await begin();
          await page.keyboard.down('ArrowUp');
          restarts++;
        }
      }
      if (rally) await page.keyboard.up('ArrowUp');
      const gaps = (await page.evaluate(() => window.sessionGaps)).sort((a, b) => a - b);
      const work = (await page.evaluate(() => window.sessionWork)).sort((a, b) => a - b);
      if (process.env.RIFFGLASS_SESSION_SHOTS) writeFileSync(join(process.env.RIFFGLASS_SESSION_SHOTS, `${name}.png`), await page.screenshot());
      await page.close();
      const of = (list, share) => Number(list[Math.min(list.length - 1, Math.floor(list.length * share))].toFixed(2));
      const at = share => of(gaps, share);
      const total = gaps.reduce((sum, gap) => sum + gap, 0);
      results.push({ game: name, template, canvas, seconds: Number((total / 1000).toFixed(1)), frames: gaps.length,
        framesPerSecond: Number((gaps.length / total * 1000).toFixed(2)), medianMs: at(0.5), p95Ms: at(0.95), p99Ms: at(0.99), worstMs: at(1),
        over20Ms: gaps.filter(gap => gap > 20).length, over34Ms: gaps.filter(gap => gap > 34).length,
        workMedianMs: of(work, 0.5), workP95Ms: of(work, 0.95), workWorstMs: of(work, 1), differentReadouts: pictures.size, restarts, pageErrors: errors });
      console.log(JSON.stringify(results.at(-1)));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
} finally {
  await browser.close();
}
const report = {
  benchmark: 'game-session', generatedAt: new Date().toISOString(), requestedSeconds: seconds, viewport: [width, height],
  engine: { chrome: browser.version(), node: process.versions.node, headless: !values.headed, renderer },
  host: { platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model, cores: cpus().length },
  target: { framesPerSecond: 60, p95Ms: 20 },
  met: results.every(result => result.p95Ms <= 20 && result.framesPerSecond >= 59 && result.differentReadouts >= 3 && !result.pageErrors.length),
  results,
};
if (values.output) {
  mkdirSync(dirname(resolve(values.output)), { recursive: true });
  writeFileSync(values.output, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ met: report.met, renderer }));
