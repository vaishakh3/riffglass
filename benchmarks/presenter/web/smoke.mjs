// Standalone, read-only presenter smoke check. No server or third-party page.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createGunzip } from 'node:zlib';

const help = `node smoke.mjs SITE PROJECT NEW_REPORT [--proxy-only | --direct-only] [--mobile-live]
               [--browser /path/to/chrome] [--playwright /path/to/playwright/index.mjs] [--timeout 120000]
node smoke.mjs SITE PROJECT --preflight [--direct-only]
Default checks desktop and mobile video, desktop live editing, and both title fallbacks.
--proxy-only skips WebGL. --direct-only boots live WebGL without a video or proxy configuration.
--mobile-live adds a touch edit in the mobile context. --preflight reads files only.`;
const hex = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const mime = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.bin': 'application/octet-stream',
  '.mp4': 'video/mp4' };
const assets = new Set(['index.html', 'config.json', 'play.mjs', 'live.mjs', 'screen.css', 'stream.mjs', 'take.bin',
  ...['graphics', 'morph-stream', 'stage-gl', 'panels', 'panel-fit'].map(s => 'runtime/' + s + '.mjs')]);

async function digest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

// Read only the JSON header, leaving vertex and image buffers compressed.
export async function header(file) {
  const source = createReadStream(file);
  const input = source.pipe(createGunzip());
  const parts = [];
  let bytes = 0, end;
  try {
    for await (const data of input) {
      parts.push(data);
      bytes += data.length;
      if (!end && bytes >= 4) {
        end = 4 + Buffer.concat(parts).readUInt32LE(0);
        assert.ok(end > 4 && end < 4 * 1024 * 1024, 'Unexpected take metadata length');
      }
      if (end && bytes >= end) return JSON.parse(Buffer.concat(parts).toString('utf8', 4, end));
    }
    throw Error('Incomplete take metadata');
  } finally {
    source.destroy();
    input.destroy();
  }
}

export async function preflight(site, project, directOnly) {
  const cfg = read(join(site, 'config.json'));
  const speech = read(join(project, 'speech.json'));
  const metadata = join(project, 'performance.json');
  const perf = existsSync(metadata) ? read(metadata) : {};
  const performer = perf.performer ?? 'mira';
  assert.ok(['mira', 'ines'].includes(performer));
  const name = perf.identity ? perf.identity.id[0].toUpperCase() + perf.identity.id.slice(1) : performer === 'ines' ? 'Inés' : 'Mira';
  const voiceLabel = speech.voice === 'supplied' ? 'Supplied narration' : 'Synthetic voice';
  const required = new Set(assets);
  if (!directOnly || cfg.proxy) {
    assert.equal(cfg.proxy, 'native.mp4', 'Expected an attached native proxy');
    required.add(cfg.proxy);
  }
  for (const file of required) {
    const path = realpathSync(join(site, file));
    assert.ok(path.startsWith(realpathSync(site) + sep) && statSync(path).isFile(), 'Invalid asset ' + file);
  }
  assert.equal(cfg.line, speech.line);
  assert.equal(cfg.performer ?? 'mira', performer);
  if (cfg.portraitId !== undefined) assert.equal(cfg.portraitId, perf.identity?.id, 'Wrong portrait ID');
  assert.equal(cfg.displayName ?? 'Mira', name);
  assert.equal(cfg.voiceLabel ?? 'Synthetic voice', voiceLabel);
  if (perf.audio) assert.equal(perf.audio, speech.sha256);
  if (perf.frames !== undefined) assert.deepEqual([perf.frames, perf.fps], [120, 24]);
  assert.deepEqual([cfg.count, cfg.fps], [120, 24]);
  const legacy = directOnly && !cfg.proxy && !cfg.fingerprint && !cfg.displayName;
  const takeHash = await digest(join(site, 'take.bin'));
  if (!legacy) {
    assert.deepEqual([cfg.width, cfg.height], [432, 768]);
    assert.ok(hex(cfg.fingerprint) && hex(cfg.wavSha256), 'Missing package fingerprint or mix checksum');
    assert.equal(takeHash, cfg.takeSha256, 'Packed live checksum mismatch');
  }
  if (cfg.proxy) {
    assert.equal(await digest(join(site, cfg.proxy)), cfg.proxySha256, 'Proxy checksum mismatch');
  }
  const html = readFileSync(join(site, 'index.html'), 'utf8');
  assert.ok(html.includes('<title>' + name + ' • Riffglass</title>') && html.includes('<h1 id="name">' + name + '</h1>'));
  const take = await header(join(site, 'take.bin'));
  assert.deepEqual([take.format, take.frames.length, take.fps, take.sampleRate, take.line],
    [perf.handheld ? 'mira.web/2' : 'mira.web/1', 120, 24, 48000, speech.line]);
  if (perf.handheld) {
    assert.equal(cfg.handheld, true);
    assert.equal(take.views.length, 120);
    assert.ok(take.views.some(v => v.eye.some((n, axis) => n !== take.view.eye[axis])), 'Frozen phone');
  }
  assert.deepEqual([take.voice.arrayType, take.voice.count], ['Int16Array', 480000]);
  const channels = Object.fromEntries(take.actors.map(a => [a.id, a.names]));
  assert.deepEqual(Object.keys(channels).sort(), ['brows', 'eyes', 'face', 'hair', 'oral', 'outfit']);
  function track(id, channel) {
    const slot = take.actors.findIndex(a => a.id === id);
    const index = channels[id].indexOf(channel);
    assert.ok(index >= 0, 'Missing ' + id + '.' + channel);
    const values = take.frames.map(rows => rows[slot].header[index]);
    assert.ok(values.every(Number.isFinite));
    return values;
  }
  const smile = track('face', 'smile');
  const lift = perf.independentCheeks ? 'cheek' : 'smile';
  assert.equal(channels.face.includes('cheek'), lift === 'cheek');
  const cheek = track('face', lift);
  assert.deepEqual(track('eyes', lift), cheek);
  assert.deepEqual(track('oral', 'smile'), smile);
  const inhale = track('outfit', 'inhale'), blinkTrack = track('face', 'blink');
  const minimum = Math.min(...inhale), maximum = Math.max(...inhale);
  const marker = smile[104] > .1 ? 104 : smile.indexOf(Math.max(...smile));
  const closed = (perf.closedLipFrames ?? []).find(i => smile[i] === 0 && cheek[i] === 0) ?? null;
  const blink = perf.fullBlinkFrames?.[0] ?? blinkTrack.indexOf(Math.max(...blinkTrack));
  assert.ok(smile[marker] > 0 && minimum < maximum && Number.isInteger(blink) && blink >= 0 && blink < 120);
  return { cfg, legacy, performer, name, voiceLabel, takeHash, channels, inhale: [minimum, maximum],
    marker, smile: smile[marker], closed, blink, delivery: perf.delivery, camera: perf.camera };
}

export function byteRange(header, length) {
  if (!header) return [0, length - 1];
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || !(match[1] || match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, length - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(length - 1, Number(match[2])) : length - 1;
  return start <= end && start < length ? [start, end] : null;
}

// This private, intercepted origin is never bound to a socket. Byte ranges
// let the media element make independent reads after a seek.
const origin = 'http://127.0.0.1:18873';
const prefix = '/local/presenter/';
export async function serve(context, site, info, mode, record) {
  const cfg = { ...info.cfg };
  // Exercise native vs live in isolation even on a site that also has a studio movie.
  // compare-smoke.mjs tests the actual two-movie switch and failures.
  delete cfg.studio;
  if (mode === 'direct') delete cfg.proxy;
  if (mode === 'id' || mode === 'legacy') delete cfg.displayName;
  if (mode === 'legacy') {
    delete cfg.performer;
    delete cfg.portraitId;
  }
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    const name = url.pathname.slice(prefix.length) || 'index.html';
    if (url.origin === origin && url.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
    if (url.origin !== origin || !url.pathname.startsWith(prefix) ||
        (!assets.has(name) && name !== cfg.proxy) || !['GET', 'HEAD'].includes(req.method())) {
      record.errors.push('Unexpected request ' + url.href.slice(0, 220));
      return route.abort();
    }
    const range = req.headers().range;
    record.requests.push({ name, range });
    try {
      let data;
      if (name === 'config.json' && mode !== 'normal') data = Buffer.from(JSON.stringify(cfg));
      else data = readFileSync(join(site, name));
      // Start from an unmistakably wrong label in the metadata fallback
      // cases so a stale title baked into the HTML cannot pass the test.
      if (name === 'index.html' && (mode === 'id' || mode === 'legacy')) {
        data = Buffer.from(data.toString().replaceAll(info.name, 'Placeholder'));
      }
      const part = byteRange(range, data.length);
      if (!part) return route.fulfill({ status: 416, headers: { 'content-range': 'bytes */' + data.length } });
      const [start, end] = part;
      const headers = { 'content-type': mime[extname(name)], 'accept-ranges': 'bytes',
        'content-length': String(end - start + 1), 'cache-control': 'no-store' };
      if (range) headers['content-range'] = 'bytes ' + start + '-' + end + '/' + data.length;
      return await route.fulfill({ status: range ? 206 : 200, headers,
        body: req.method() === 'HEAD' ? '' : data.subarray(start, end + 1) });
    } catch (error) {
      if (!record.closing) record.errors.push('Response ' + name + ': ' + error.message);
      await route.abort().catch(() => {});
    }
  });
}

const viewports = {
  desktop: [[1366,768], [1280,720], [1920,1080], [1024,640], [820,540], [781,701], [780,700]],
  mobile: [[390,844], [430,932], [375,812], [360,740], [320,568], [320,696], [390,841], [519,695], [520,695],
    [844,390], [740,360], [568,320]],
};
const settle = page => page.evaluate(() => new Promise(done =>
  requestAnimationFrame(() => requestAnimationFrame(() => done()))));
const button = (page, name) => page.getByRole('button', { name, exact: true });
const act = (locator, mobile) => mobile ? locator.tap() : locator.click();
const current = i => 'Frame ' + String(i).padStart(3, '0');

async function ready(page, live) {
  await page.waitForFunction(() => !document.querySelector('#transport').disabled || document.querySelector('#status.error'));
  const error = await page.locator('#status').textContent();
  assert.ok(await page.locator('#status').isHidden(), error);
  const hint = await page.locator('.hint').textContent();
  assert.equal(await page.locator('#path').textContent(), live ? 'Live WebGL2 portrait' : 'Rendered video', hint);
  assert.ok(await page.locator(live ? '#stage' : '#video').isVisible());
  assert.ok(await page.locator(live ? '#video' : '#stage').isHidden());
  await settle(page);
}

async function labels(page, info, mode) {
  const name = mode === 'legacy' ? 'Mira' : info.name;
  assert.equal(await page.title(), name + ' • Riffglass');
  assert.equal(await page.getByRole('heading', { name, exact: true }).count(), 1);
  assert.equal(await page.locator('#line').textContent(), '“' + info.cfg.line + '”');
  if (!info.legacy) {
    assert.equal(await page.locator('#voice').textContent(), info.voiceLabel);
    assert.equal(await page.locator('#video').getAttribute('aria-label'), name + ' speaking to camera, rendered video');
  }
  assert.equal(await page.locator('#stage').getAttribute('aria-label'), name + ' speaking to camera');
  for (const text of ['Play', 'Previous frame', 'Next frame', 'Mute']) assert.equal(await button(page, text).count(), 1);
  assert.equal(await page.getByRole('slider', { name: 'Seek to frame' }).count(), 1);
  assert.equal(await page.getByRole('slider', { name: /^Smile/ }).count(), 1);
  assert.equal(await page.locator('#frame').getAttribute('max'), '119');
  assert.equal(await page.locator('#frame').inputValue(), '0');
  assert.equal(await page.locator('#smile').inputValue(), '100');
  assert.ok(await button(page, 'Previous frame').isDisabled());
  if (mode !== 'direct') assert.equal(await button(page, 'Open live 3D').count(), 1);
  else assert.ok(await page.locator('#mode').isHidden());
  return { name, title: await page.title(), mark: await page.evaluate(() =>
    performance.getEntriesByType('mark').map(m => [m.name, Math.round(m.startTime)])) };
}

async function capture(page, dir, record, tag, selector) {
  const file = record.id + '-' + tag + '.png';
  const options = { path: join(dir, file), animations: 'disabled', scale: 'css', caret: 'hide' };
  const bytes = selector ? await page.locator(selector).screenshot(options) : await page.screenshot(options);
  const image = { file, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), sha256: sha(bytes) };
  record.images.push(image);
  return image.sha256;
}

async function layout(page, dir, record, profile, state, sweep) {
  const sizes = viewports[profile];
  const resize = async ([width, height]) => {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo(0, 0));
    await settle(page);
  };
  for (const size of sweep ? sizes : sizes.slice(0, 1)) {
    if (sweep) await resize(size);
    const row = await page.evaluate(() => {
      const controls = [...document.querySelectorAll('button,input')].filter(n => !n.hidden);
      const hidden = [], clipped = [], overlaps = [], targets = [];
      const rect = el => el.getBoundingClientRect();
      const off = r => !r.width || !r.height || r.top < -1 || r.left < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1;
      for (const el of controls) {
        const r = rect(el);
        if (off(r)) clipped.push(el.id);
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!el.contains(hit)) hidden.push(el.id);
        if (r.width < 24 || r.height < 24) targets.push(el.id);
        for (const other of controls.slice(0, controls.indexOf(el))) {
          const b = rect(other);
          if (Math.min(r.right, b.right) - Math.max(r.left, b.left) > 1 &&
              Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top) > 1) overlaps.push([el.id, other.id]);
        }
      }
      for (const el of document.querySelectorAll('.portrait,h1,#line,#clock,#current,#voice,.hint')) {
        const r = rect(el);
        if (off(r) || el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) clipped.push(el.id || el.className || el.tagName);
      }
      const p = rect(document.querySelector('.portrait'));
      return { viewport: [innerWidth,innerHeight], scroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
        portrait: [p.width, p.height], controls: controls.length, hidden, clipped, overlaps, targets };
    });
    const key = size.join('x');
    record.layout.push({ state, ...row });
    const bad = row.hidden.length || row.clipped.length || row.overlaps.length || row.targets.length ||
      row.scroll.some((n, i) => n > size[i] + 1) || row.viewport.some((n, i) => n !== size[i]) ||
      Math.abs(row.portrait[1] - row.portrait[0] * 16 / 9) > 1;
    if (bad) record.errors.push('Layout ' + state + ' ' + key + ' ' + JSON.stringify(row));
    if (bad || !sweep || ['1366x768','390x844','320x568','844x390'].includes(key)) {
      await capture(page, dir, record, state + '-' + key);
    }
  }
  if (sweep) await resize(sizes[0]);
}

async function frame(page, i, video = true) {
  assert.equal(await page.locator('#frame').inputValue(), String(i));
  assert.equal(await page.locator('#current').textContent(), current(i));
  assert.equal(await page.locator('#frame').getAttribute('aria-valuetext'), 'Frame ' + i + ' of 119');
  assert.equal(await page.locator('#back').isDisabled(), i === 0);
  assert.equal(await page.locator('#forward').isDisabled(), i === 119);
  if (video) {
    await page.waitForFunction(n => {
      const v = document.querySelector('#video');
      return !v.seeking && v.paused && v.readyState >= 2 && Math.abs(v.currentTime - n / 24) < .002;
    }, i);
  }
  await settle(page);
}
async function seek(page, i, video = true) {
  // Use exact indices for the pose checks. The keyboard and touch tests
  // below separately exercise native range input and change dispatch.
  await page.locator('#frame').evaluate((slider, value) => {
    slider.value = value;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  }, i);
  await frame(page, i, video);
}

async function videoPixels(page, record, i) {
  const row = await page.evaluate(async () => {
    const v = document.querySelector('#video');
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(v, 0, 0);
    const pixels = ctx.getImageData(0, 0, c.width, c.height).data;
    let low = 255, high = 0;
    for (let at = 0; at < pixels.length; at += 128) {
      low = Math.min(low, pixels[at + 1]);
      high = Math.max(high, pixels[at + 1]);
    }
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels));
    return { time: v.currentTime, width: c.width, height: c.height, low, high,
      sha256: [...digest].map(v => v.toString(16).padStart(2, '0')).join('') };
  });
  record.samples.push({ frame: i, ...row });
  assert.deepEqual([row.width, row.height], [432, 768]);
  assert.ok(row.high - row.low > 20, 'Blank or flat decoded frame ' + i);
  return row.sha256;
}

async function transport(page, dir, record, info, mobile) {
  const sound = async muted => {
    await act(button(page, muted ? 'Mute' : 'Unmute'), mobile);
    assert.equal(await page.locator('#sound').getAttribute('aria-pressed'), String(muted));
    assert.equal(await page.locator('#sound').textContent(), muted ? 'Unmute' : 'Mute');
    assert.equal(await page.locator('#video').evaluate(v => v.muted), muted);
  };
  await frame(page, 0);
  const stats = await page.locator('#video').evaluate(v => ({
    available: v.canPlayType('video/mp4; codecs="avc1.42E01E,mp4a.40.2"'),
    duration: v.duration, muted: v.muted, volume: v.volume, width: v.videoWidth, height: v.videoHeight,
  }));
  assert.deepEqual([stats.width, stats.height], [432,768]);
  assert.ok(Math.abs(stats.duration - 5) < .002 && !stats.muted && stats.volume > 0);
  await sound(true);
  await sound(false);
  await page.locator('#video').evaluate(v => {
    const log = window.__smoke = { times: [], events: [], start: performance.now() };
    for (const event of ['playing','ended','pause','volumechange','waiting','error']) {
      v.addEventListener(event, () => log.events.push([event, v.currentTime, v.muted]));
    }
    if (v.requestVideoFrameCallback) {
      const draw = (_, m) => {
        if (log.times.length < 180) log.times.push(m.mediaTime);
        if (!v.ended) v.requestVideoFrameCallback(draw);
      };
      v.requestVideoFrameCallback(draw);
    }
  });
  await act(button(page, 'Play'), mobile);
  await page.waitForFunction(() => document.querySelector('#toggle').textContent === 'Replay' || document.querySelector('#status.error'));
  record.playback = { ...stats, ...await page.evaluate(() => {
    const v = document.querySelector('#video');
    const log = window.__smoke;
    const quality = v.getVideoPlaybackQuality?.();
    return { elapsedMs: Math.round(performance.now() - log.start), events: log.events, presented: log.times,
      time: v.currentTime, ended: v.ended, paused: v.paused, audioDecodedBytes: v.webkitAudioDecodedByteCount,
      clock: document.querySelector('#clock').textContent, totalFrames: quality?.totalVideoFrames, dropped: quality?.droppedVideoFrames };
  }) };
  const end = record.playback;
  assert.ok(end.ended && end.paused && Math.abs(end.time - 5) < .002);
  assert.ok(end.events.some(([event,, muted]) => event === 'playing' && !muted), 'No unmuted playing event');
  assert.equal(end.clock, '5.00 s');
  assert.equal(await page.locator('#current').textContent(), current(119));
  assert.equal(await page.locator('#frame').inputValue(), '119');
  if (typeof end.audioDecodedBytes === 'number') assert.ok(end.audioDecodedBytes > 0, 'No decoded audio bytes');
  if (end.presented.length > 1) {
    assert.ok(end.presented.every((t, i, a) => t >= 0 && t <= 5 && (!i || t >= a[i - 1]) &&
      Math.abs(t * 24 - Math.round(t * 24)) < .002));
  }
  await capture(page, dir, record, 'replay');
  await act(button(page, 'Replay'), mobile);
  await page.waitForFunction(() => {
    const v = document.querySelector('#video');
    return !v.paused && v.currentTime > .15 && v.currentTime < 4.9;
  });
  await act(button(page, 'Pause'), mobile);
  const pause = await page.locator('#video').evaluate(v => ({ t: v.currentTime, paused: v.paused }));
  assert.ok(pause.paused && pause.t < 5);
  await settle(page);
  assert.ok(Math.abs(pause.t - await page.locator('#video').evaluate(v => v.currentTime)) < .002);
  record.pauseAt = pause.t;
  const slider = page.locator('#frame');
  if (mobile) {
    const b = await slider.boundingBox();
    await slider.tap({ position: { x: Math.round(.63 * b.width), y: Math.floor(b.height / 2) } });
    const n = Number(await slider.inputValue());
    assert.ok(n > 60 && n < 90, 'Touch seek missed its target');
    await frame(page, n);
    await act(button(page, 'Next frame'), true);
    await frame(page, n + 1);
    await act(button(page, 'Previous frame'), true);
    await frame(page, n);
    record.touchSeek = n;
  } else {
    await slider.press('Home');
    await frame(page, 0);
    await slider.press('End');
    await frame(page, 119);
    await slider.press('ArrowLeft');
    await frame(page, 118);
    await button(page, 'Next frame').click();
    await frame(page, 119);
    await button(page, 'Previous frame').click();
    await frame(page, 118);
    await page.locator('#name').click();
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('ArrowLeft');
    await frame(page, 117);
    await page.keyboard.press('ArrowRight');
    await frame(page, 118);
  }
  const poses = new Map();
  for (const i of [info.marker, 17, info.blink, 0, info.closed, 119, 17, info.marker]) {
    if (i === null) continue;
    await seek(page, i);
    const hash = await videoPixels(page, record, i);
    if (poses.has(i)) assert.equal(poses.get(i), hash, 'Different decoded pixels after returning to frame ' + i);
    else poses.set(i, hash);
  }
  assert.ok(new Set(poses.values()).size >= 3, 'Proxy did not show distinct poses');
  assert.ok(!record.requests.some(r => r.name === 'take.bin' || r.name === 'live.mjs'), 'Live assets fetched during video-only use');
  return poses.get(info.marker);
}

async function liveChecks(page, dir, record, info, mobile, direct, videoHash) {
  const slider = page.locator('#smile');
  if (!direct) {
    if (mobile) {
      const b = await slider.boundingBox();
      await slider.tap({ position: { x: Math.round(.28 * b.width), y: Math.floor(b.height / 2) } });
    } else {
      await button(page, 'Open live 3D').click();
    }
    await ready(page, true);
    await frame(page, info.marker, false);
    if (mobile) {
      assert.ok(Number(await slider.inputValue()) < 100);
      await slider.press('End');
    }
  } else {
    await seek(page, info.marker, false);
    assert.ok(!record.requests.some(r => r.name.endsWith('.mp4')));
  }
  assert.equal(await slider.inputValue(), '100');
  const stage = async tag => {
    await settle(page);
    return capture(page, dir, record, tag, '#stage');
  };
  const smile = await stage('live-authored');
  await slider.press('Home');
  assert.equal(await page.locator('#amount').textContent(), '0%');
  const neutral = await stage('live-zero');
  assert.notEqual(smile, neutral, 'Smile did not change the portrait');
  if (info.closed !== null) {
    await seek(page, info.closed, false);
    const a = await stage('closure-zero');
    await slider.press('End');
    const b = await stage('closure-authored');
    assert.equal(a, b, 'Smile changed an authored zero-smile closure');
  } else {
    record.warnings.push('No zero-smile bilabial in project metadata. Closure comparison skipped.');
    await slider.press('End');
  }
  await seek(page, info.blink, false);
  await stage('blink');
  await seek(page, info.marker, false);
  assert.equal(await stage('live-return'), smile, 'WebGL pose changed after seeking away and back');
  record.webgl = await page.locator('#stage').evaluate(c => {
    const gl = c.getContext('webgl2');
    if (!gl) return { missing: true };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return { width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, lost: gl.isContextLost(),
      error: gl.getError(), renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unavailable' };
  });
  assert.deepEqual([record.webgl.width, record.webgl.height, record.webgl.lost, record.webgl.error], [432, 768, false, 0]);
  await layout(page, dir, record, mobile ? 'mobile' : 'desktop', 'live', false);
  if (!direct) {
    await slider.press('Home');
    await layout(page, dir, record, mobile ? 'mobile' : 'desktop', 'reset', false);
    await act(button(page, 'Reset smile and use rendered video'), mobile);
    await ready(page, false);
    await frame(page, info.marker);
    assert.equal(await slider.inputValue(), '100');
    assert.equal(await videoPixels(page, record, info.marker), videoHash);
    if (!mobile) {
      await slider.press('Home');
      await ready(page, true);
      await frame(page, info.marker, false);
      assert.equal(await stage('live-slider-entry'), neutral);
      await button(page, 'Reset smile and use rendered video').click();
      await ready(page, false);
      await frame(page, info.marker);
    }
  }
  assert.equal(record.requests.filter(r => r.name === 'take.bin').length, 1, 'Expected one live asset fetch');
}

async function check(browser, site, info, dir, options, report, profile, mode) {
  const mobile = profile === 'mobile', direct = mode === 'direct';
  const [width, height] = viewports[profile][0];
  const id = profile + '-' + mode;
  const record = { id, requests: [], layout: [], images: [], samples: [], warnings: [], errors: [] };
  report.runs.push(record);
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1,
    isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
  const started = performance.now();
  let page;
  try {
    await serve(context, site, info, mode, record);
    page = await context.newPage();
    page.setDefaultTimeout(options.timeout);
    page.on('pageerror', e => record.errors.push(e.message));
    page.on('crash', () => record.errors.push('Renderer crashed'));
    page.on('console', msg => {
      if (msg.type() === 'error') record.errors.push(msg.text().slice(0, 500));
      if (msg.type() === 'warning') record.warnings.push(msg.text().slice(0, 500));
    });
    page.on('requestfailed', req => {
      if (!record.closing && !req.failure()?.errorText?.includes('ERR_ABORTED')) {
        record.errors.push(req.url() + ' ' + req.failure()?.errorText);
      }
    });
    const relative = mobile || mode !== 'normal' ? 'index.html?run=' + id : '';
    // Both the trailing slash and direct index URL must resolve relative assets.
    await page.goto(origin + prefix + relative, { waitUntil: 'domcontentloaded' });
    await ready(page, direct);
    record.readyMs = Math.round(performance.now() - started);
    record.labels = await labels(page, info, mode);
    if (mode === 'id' || mode === 'legacy') {
      await capture(page, dir, record, 'title');
    } else {
      let hash;
      if (!direct) {
        hash = await transport(page, dir, record, info, mobile);
        await layout(page, dir, record, profile, 'video', true);
      }
      if (direct || (!options['proxy-only'] && (!mobile || options['mobile-live']))) {
        await liveChecks(page, dir, record, info, mobile, direct, hash);
        if (direct) {
          await act(button(page, 'Play'), mobile);
          await page.waitForFunction(() => document.querySelector('#toggle').textContent === 'Replay' ||
            document.querySelector('#status.error'));
          assert.equal(await page.locator('#clock').textContent(), '5.00 s');
          assert.equal(await page.locator('#current').textContent(), current(119));
        }
      }
    }
  } catch (error) {
    record.errors.push(String(error.stack ?? error));
    if (page && !page.isClosed()) {
      await page.screenshot({ path: join(dir, id + '-failure.png'), timeout: 8000 }).catch(() => {});
    }
  } finally {
    record.closing = true;
    await context.close().catch(e => record.errors.push(e.message));
    delete record.closing;
    record.elapsedMs = Math.round(performance.now() - started);
    console.log(JSON.stringify({ id, elapsedMs: record.elapsedMs, errors: record.errors, shots: record.images.length }));
    writeFileSync(join(dir, 'qa.json'), JSON.stringify(report, null, 2) + '\n');
  }
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    'proxy-only': { type: 'boolean' }, 'direct-only': { type: 'boolean' }, 'mobile-live': { type: 'boolean' },
    browser: { type: 'string' }, playwright: { type: 'string' }, timeout: { type: 'string', default: '120000' },
    preflight: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) return console.log(help);
  values.timeout = Number(values.timeout);
  const direct = values['direct-only'];
  if (positionals.length !== (values.preflight ? 2 : 3) ||
      values['proxy-only'] && (direct || values['mobile-live']) ||
      !Number.isSafeInteger(values.timeout) || values.timeout < 1000) throw Error(help);
  const [site, project] = positionals.slice(0, 2).map(s => realpathSync(s));
  const info = await preflight(site, project, direct);
  console.log(JSON.stringify({ performer: info.name, proxy: info.cfg.proxy, marker: info.marker,
    closed: info.closed, blink: info.blink, inhale: info.inhale, take: info.takeHash }));
  if (values.preflight) return;
  const output = resolve(positionals[2]);
  const dir = join(realpathSync(resolve(output, '..')), output.split(sep).at(-1));
  assert.ok(!existsSync(dir) && ![project, site].some(root => dir.startsWith(root + sep)),
    'Choose a new report directory outside the site and project');
  mkdirSync(dir);
  const report = { site, project, info, runs: [], complete: false };
  let browser;
  try {
    const location = values.playwright ?? process.env.PRESENTER_PLAYWRIGHT;
    const playwright = location ? pathToFileURL(resolve(location)) :
      new URL('../../../node_modules/playwright/index.mjs', import.meta.url);
    const { chromium } = await import(playwright.href);
    const executablePath = values.browser ?? process.env.PRESENTER_BROWSER ?? process.env.RIFFGLASS_CHROME;
    browser = await chromium.launch({ headless: true, executablePath, timeout: values.timeout,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-networking',
        '--disable-component-update', '--disable-crash-reporter', '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding', '--disable-dev-shm-usage', '--mute-audio', '--no-first-run',
        '--host-resolver-rules=MAP * ~NOTFOUND'] });
    report.browser = { executable: executablePath, version: browser.version() };
    const scenarios = direct ? [['desktop', 'direct'], ...(values['mobile-live'] ? [['mobile', 'direct']] : [])] :
      [['desktop', 'normal'], ['mobile', 'normal'], ['desktop', 'id'], ['desktop', 'legacy']];
    for (const [profile, mode] of scenarios) {
      await check(browser, site, info, dir, values, report, profile, mode);
    }
    report.complete = true;
    report.passed = report.runs.every(r => !r.errors.length);
    if (!report.passed) process.exitCode = 1;
  } catch (error) {
    report.failure = String(error.stack ?? error);
    throw error;
  } finally {
    await browser?.close();
    writeFileSync(join(dir, 'qa.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(join(dir, 'qa.json'));
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.stack ?? error); process.exitCode = 1; });
}
