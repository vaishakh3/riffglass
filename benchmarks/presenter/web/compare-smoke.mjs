// Independent browser test of a local, dual-edition pack. No listening server.
// node benchmarks/presenter/web/compare-smoke.mjs SITE [--calibration]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { calibration: { type: 'boolean' } } });
if (positionals.length !== 1) throw Error('Pass a packed site containing both studio.mp4 and native.mp4.');
const site = realpathSync(positionals[0]);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const asset = name => {
  const path = join(site, name);
  assert.ok(lstatSync(path).isFile() && realpathSync(path) === path, 'Invalid site file ' + name);
  return readFileSync(path);
};
const cfg = JSON.parse(asset('config.json'));
assert.deepEqual([cfg.count, cfg.fps, cfg.width, cfg.height], [120, 24, 432, 768]);
assert.equal(cfg.proxy, 'native.mp4');
assert.equal(cfg.studio.src, 'studio.mp4');
assert.equal(sha(asset('studio.mp4')), cfg.studio.sha256);
assert.equal(sha(asset('native.mp4')), cfg.proxySha256);
assert.equal(sha(asset('take.bin')), cfg.takeSha256);

// Produce a genuine, shorter copy with intact H.264 and AAC and a matching
// checksum. Only the timing check should cause the player to reject it.
const short = execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-xerror', '-threads', '1',
  '-protocol_whitelist', 'file', '-f', 'mov', '-i', join(site, cfg.studio.src), '-t', '2', '-c', 'copy',
  '-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'], { maxBuffer: 32 << 20 });
// Read through the fragmented file. A metadata-only probe can close stdin
// while Node is still writing larger clips and raise EPIPE.
const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-protocol_whitelist', 'pipe', '-f', 'mov',
  '-count_packets', '-show_entries', 'stream=codec_type,width,height,duration,nb_read_packets', '-of', 'json', 'pipe:0'], { input: short }));
const picture = probe.streams.find(s => s.codec_type === 'video');
const audio = probe.streams.find(s => s.codec_type === 'audio');
assert.ok(Number(picture?.nb_read_packets) > 0 && Number(audio?.nb_read_packets) > 0);
assert.deepEqual([picture.width, picture.height], [cfg.studio.width, cfg.studio.height]);
assert.ok(Number(picture.duration) > 1 && Number(picture.duration) < 3);

const origin = 'http://127.0.0.1:18746';
const mime = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.mp4': 'video/mp4', '.bin': 'application/octet-stream' };
const allowed = /^(?:index\.html|screen\.css|config\.json|take\.bin|(?:runtime\/)?[a-z0-9-]+\.mjs|(?:studio|native)\.mp4)$/;
const failures = [];
let run;
async function intercept(route) {
  const state = run;
  const request = route.request(), url = new URL(request.url());
  if (url.origin === origin && url.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
  const name = url.pathname.slice(state.prefix.length) || 'index.html';
  if (url.origin !== origin || !url.pathname.startsWith(state.prefix) || !allowed.test(name) ||
      !['GET', 'HEAD'].includes(request.method())) {
    failures.push('Unexpected request ' + url.href);
    return route.abort();
  }
  state.requests.push(name);
  try {
    if (state.missing.includes(name)) return await route.fulfill({ status: 404, body: 'Missing' });
    const bytes = name === 'config.json' ? Buffer.from(JSON.stringify(state.config)) : state.data[name] ?? asset(name);
    const range = request.headers().range;
    const match = range && /^bytes=(\d+)-(\d*)$/.exec(range);
    const start = match ? Number(match[1]) : 0, end = Math.min(Number(match?.[2] || bytes.length - 1), bytes.length - 1);
    if ((range && !match) || start > end) return await route.fulfill({ status: 416 });
    const headers = { 'content-type': mime[extname(name)], 'cache-control': 'no-store',
      'content-length': String(end - start + 1), 'accept-ranges': 'bytes' };
    if (range) headers['content-range'] = 'bytes ' + start + '-' + end + '/' + bytes.length;
    await route.fulfill({ status: range ? 206 : 200, headers, body: request.method() === 'HEAD' ? '' : bytes.subarray(start, end + 1) });
  } catch (error) {
    failures.push(state.id + ': ' + error.message);
    await route.abort().catch(() => {});
  }
}

const labels = { studio: 'Studio render', native: 'Native render', legacy: 'Rendered video', live: 'Live WebGL2 portrait' };
const module = process.env.PRESENTER_PLAYWRIGHT;
const { chromium } = await import(module ? pathToFileURL(resolve(module)).href :
  new URL('../../../node_modules/playwright/index.mjs', import.meta.url).href);
const browser = await chromium.launch({ headless: true, executablePath: process.env.RIFFGLASS_CHROME,
  args: ['--disable-background-networking', '--disable-component-update', '--disable-crash-reporter',
    '--disable-dev-shm-usage', '--mute-audio', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    ...(process.env.PRESENTER_LOW_MEMORY === '1' ? ['--single-process', '--no-zygote', '--in-process-gpu'] : [])] });
try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1,
    hasTouch: true, serviceWorkers: 'block' });
  await context.route('**/*', intercept);
  await context.routeWebSocket('**/*', socket => { failures.push('Unexpected WebSocket'); return socket.close(); });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror', error => failures.push(run.id + ': ' + error.message));
  page.on('crash', () => failures.push('Browser renderer crashed'));
  const el = id => page.locator('#' + id);
  const settle = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  async function check(edition, frame, muted, warning = false) {
    await page.waitForFunction(path => {
      const get = id => document.getElementById(id);
      return get('status').classList.contains('error') ||
        (!get('transport').disabled && get('status').hidden && get('path').textContent === path);
    }, labels[edition]);
    assert.equal(await el('status').isHidden(), true, await el('status').textContent());
    assert.equal(await el('path').textContent(), labels[edition]);
    assert.equal(await el('frame').inputValue(), String(frame));
    assert.equal(await el('current').textContent(), 'Frame ' + String(frame).padStart(3, '0'));
    assert.equal(await el('frame').getAttribute('aria-valuetext'), 'Frame ' + frame + ' of 119');
    assert.equal(await el('sound').getAttribute('aria-pressed'), String(muted));
    assert.equal(await el('warning').isVisible(), warning, await el('warning').textContent());
    if (warning) {
      assert.equal(await el('warning').getAttribute('role'), 'status');
      assert.ok((await el('warning').textContent()).trim());
      assert.ok(await el('edition').isHidden());
    }
    assert.equal(await el('video').isVisible(), edition !== 'live');
    assert.equal(await el('stage').isVisible(), edition === 'live');
    if (edition === 'live') {
      assert.ok(await el('edition').isHidden());
      assert.ok(run.requests.includes('take.bin'));
      assert.equal(await el('stage').evaluate(c => {
        const gl = c.getContext('webgl2');
        return Boolean(gl && !gl.isContextLost() && gl.drawingBufferWidth === 432 && gl.drawingBufferHeight === 768);
      }), true);
      return;
    }
    assert.equal(await el('video').getAttribute('aria-label'),
      cfg.displayName + ' speaking to camera, ' + labels[edition].toLowerCase());
    assert.equal(await el('mode').textContent(), 'Open live 3D');
    assert.equal(await el('mode').isVisible(), true);
    await page.waitForFunction(n => {
      const video = document.getElementById('video');
      return video.paused && !video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - n / 24) < .002;
    }, frame);
    await settle();
    const result = await el('video').evaluate(v => {
      const c = document.createElement('canvas');
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(v, 0, 0);
      // In the calibration fixture each stripe encodes one bit of the
      // displayed frame. The highest bit distinguishes the native edition.
      let code = 0;
      for (let bit = 0; bit < 8; bit++) {
        if (ctx.getImageData(c.width / 2, (bit + .5) * c.height / 8, 1, 1).data[1] > 128) code |= 1 << bit;
      }
      return { width: c.width, height: c.height, code, duration: v.duration, muted: v.muted, blob: v.currentSrc.startsWith('blob:') };
    });
    const expected = edition === 'studio' ? cfg.studio : cfg;
    assert.deepEqual([result.width, result.height, result.muted], [expected.width, expected.height, muted]);
    assert.ok(Math.abs(result.duration - 5) < .005);
    assert.equal(result.blob, edition === 'studio' || Boolean(run.config.proxySha256));
    if (values.calibration) assert.equal(result.code, frame + (edition === 'studio' ? 0 : 128), 'Wrong decoded frame');
    if (await el('edition').isVisible()) assert.equal(await el('edition').inputValue(), edition);
  }

  async function layout(width, height) {
    await page.setViewportSize({ width, height });
    await settle();
    const problems = await page.evaluate(() => {
      const result = [];
      const controls = [...document.querySelectorAll('button,input,select')].filter(node => node.getClientRects().length);
      for (const node of controls) {
        const r = node.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!node.contains(hit) || r.left < -1 || r.top < -1 || r.right > innerWidth + 1 ||
            r.bottom > innerHeight + 1 || r.width < 24 || r.height < 24) result.push(node.id);
      }
      for (const node of document.querySelectorAll('#path, #warning:not([hidden])')) {
        const r = node.getBoundingClientRect();
        if (!r.width || !r.height || r.top < -1 || r.bottom > innerHeight + 1) result.push(node.id);
      }
      if (document.documentElement.scrollWidth > innerWidth + 1) result.push('horizontal scroll');
      return result;
    });
    assert.deepEqual(problems, [], width + 'x' + height + ': ' + problems.join(', '));
  }

  async function scenario(id, edit, test) {
    await page.goto('about:blank');
    run = { id, prefix: '/private/' + id + '/', config: structuredClone(cfg), missing: [], data: {}, requests: [] };
    edit(run);
    try {
      await page.goto(origin + run.prefix, { waitUntil: 'domcontentloaded' });
      await test();
      console.log('PASS', id, run.requests.filter(f => f.endsWith('.mp4') || f === 'take.bin').join(' '));
    } catch (error) {
      const state = await page.evaluate(() => Object.fromEntries(['path', 'status', 'warning', 'current'].map(id =>
        [id, document.getElementById(id)?.textContent]))).catch(() => ({}));
      failures.push(id + ' ' + JSON.stringify(state) + ' ' + (error.stack ?? error));
      console.error('FAIL', id, state, error.message);
    }
  }
  const seek = n => el('frame').evaluate((node, value) => {
    node.value = value;
    for (const name of ['input', 'change']) node.dispatchEvent(new Event(name, { bubbles: true }));
  }, n);
  const choose = edition => el('edition').selectOption(edition);
  const onlyStudio = ({ config }) => { delete config.proxy; delete config.proxySha256; };
  const onlyNative = ({ config }) => { delete config.studio; };
  const altered = name => Buffer.concat([asset(name), Buffer.from([0, 0, 0, 8, 102, 114, 101, 101])]);

  await scenario('switch', () => {}, async () => {
    await check('studio', 0, false);
    assert.ok(!run.requests.includes('native.mp4'), 'Only fetch the selected movie');
    assert.equal(await page.getByRole('combobox', { name: /.+/ }).count(), 1);
    assert.deepEqual(await el('edition').locator('option').evaluateAll(all => all.map(o => o.value).sort()), ['native', 'studio']);
    await layout(1366, 768);
    await el('sound').click();
    await seek(23);
    await check('studio', 23, true);
    await choose('native');
    await check('native', 23, true);
    await seek(104);
    await check('native', 104, true);
    assert.ok(!run.requests.includes('take.bin'));
    await el('smile').press('Home');
    await check('live', 104, true);
    assert.equal(await el('smile').inputValue(), '0');
    assert.ok(await el('smile').evaluate(node => node === document.activeElement));
    await el('mode').click();
    await check('native', 104, true);
    assert.equal(await el('smile').inputValue(), '100');
    const first = await el('edition').locator('option').first().getAttribute('value');
    await el('edition').press(first === 'studio' ? 'ArrowLeft' : 'ArrowRight');
    await check('studio', 104, true);
    assert.ok(await el('edition').evaluate(node => node === document.activeElement));
    await seek(119);
    await check('studio', 119, true);
    await choose('native');
    await check('native', 119, true);
    await el('toggle').click();
    await page.waitForFunction(() => document.getElementById('toggle').textContent === 'Replay');
    await choose('studio');
    await check('studio', 119, true);
    await seek(0);
    await el('toggle').click();
    await page.waitForFunction(() => {
      const movie = document.getElementById('video');
      return movie.currentTime > .2 && !movie.paused;
    });
    // Capture the cursor and dispatch in the same browser turn so a slow
    // CI machine cannot race an assertion measured on the Playwright host.
    const moving = await page.evaluate(() => {
      const selected = document.getElementById('edition');
      const frame = Math.floor(document.getElementById('video').currentTime * 24 + 1e-8);
      selected.value = 'native';
      selected.dispatchEvent(new Event('change', { bubbles: true }));
      return frame;
    });
    assert.ok(moving > 0 && moving < 119);
    await check('native', moving, true);
    assert.equal(await el('toggle').textContent(), 'Play');
    assert.equal(run.requests.filter(n => n === 'take.bin').length, 1);
  });
  await scenario('phone', () => {}, async () => {
    await check('studio', 0, false);
    for (const [w, h] of [[390, 844], [320, 568], [844, 390]]) await layout(w, h);
    await el('forward').tap();
    await choose('native');
    await check('native', 1, false);
    await layout(1366, 768);
  });
  await scenario('studio-only', onlyStudio, async () => {
    await check('studio', 0, false);
    assert.ok(await el('edition').isHidden());
    assert.ok(!run.requests.includes('native.mp4'));
  });
  await scenario('native-only', onlyNative, async () => {
    await check('legacy', 0, false);
    assert.ok(await el('edition').isHidden());
    assert.ok(!run.requests.includes('studio.mp4'));
  });
  await scenario('legacy', r => {
    onlyNative(r);
    delete r.config.proxySha256;
  }, async () => {
    await check('legacy', 0, false);
    await seek(104);
    await check('legacy', 104, false);
    assert.ok(await el('edition').isHidden());
  });
  await scenario('missing', run => run.missing.push('studio.mp4'), () => check('native', 0, false, true));
  await scenario('sha', r => { r.data['studio.mp4'] = altered('studio.mp4'); }, () => check('native', 0, false, true));
  await scenario('duration', r => {
    r.data['studio.mp4'] = short;
    r.config.studio.sha256 = sha(short);
  }, () => check('native', 0, false, true));
  await scenario('dimensions', ({ config }) => {
    const w = config.studio.width === 540 ? 432 : 540;
    Object.assign(config.studio, { width: w, height: w / 9 * 16 });
  }, () => check('native', 0, false, true));
  await scenario('invalid-descriptor', ({ config }) => { config.studio.src = '../wrong.mp4'; }, async () => {
    await check('native', 0, false, true);
    assert.ok(!run.requests.includes('studio.mp4'));
  });
  await scenario('native-sha', r => { r.data['native.mp4'] = altered('native.mp4'); }, async () => {
    await check('studio', 0, false);
    await seek(23);
    await el('sound').click();
    await choose('native');
    await el('warning').waitFor({ state: 'visible' });
    await check('studio', 23, true, true);
    assert.match(await el('warning').textContent(), /checksum/i);
    await layout(320, 568);
    await layout(1366, 768);
  });
  await scenario('all-failed', r => {
    r.missing.push('studio.mp4');
    r.data['native.mp4'] = altered('native.mp4');
  }, async () => {
    await check('live', 0, false, true);
    assert.ok(await el('mode').isHidden() && await el('edition').isHidden());
  });
} finally {
  await browser.close();
}
if (failures.length) throw Error(failures.join('\n'));
