// Run on a trace.py page generated from the bundled Mara fixture.
import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

if (process.argv.length !== 3) throw new Error('Usage: node check-trace.mjs MARA.html');
const url = pathToFileURL(realpathSync(process.argv[2])).href;
const browser = await chromium.launch({
  executablePath: process.env.RIFFGLASS_CHROME || undefined, timeout: 180000,
  args: ['--disable-background-networking', '--disable-component-update', '--disable-crash-reporter',
    '--disable-gpu', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, offline: true, acceptDownloads: true });
  page.setDefaultTimeout(120000);
  const problems = [];
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', e => { if (e.type() === 'error') problems.push(e.text()); });
  await page.route('**/*', route => {
    if (route.request().url() === url) return route.continue();
    problems.push('Unexpected request');
    return route.abort();
  });
  await page.goto(url);
  const $ = id => page.locator('#' + id);
  const get = async () => {
    const [file] = await Promise.all([page.waitForEvent('download'), $('download').click()]);
    assert.equal(file.suggestedFilename(), 'mara-landmarks.json');
    const bytes = readFileSync(await file.path());
    assert.ok(bytes.length < 131072);
    return JSON.parse(bytes);
  };
  const payload = JSON.parse(await $('payload').textContent());
  const { marks } = payload;
  assert.equal(marks.identity, 'mara');
  assert.deepEqual(await page.locator('#tips li').allTextContents(), payload.review);
  assert.deepEqual(problems, []);
  assert.deepEqual(await get(), marks);
  assert.equal(await $('portrait').evaluate(c => {
    const p = c.getContext('2d').getImageData(c.width/2, c.height/2, 1, 1);
    return p.data[3];
  }), 255);
  await $('target').selectOption('rightOuterEye');
  await $('visible').uncheck();
  assert.ok(await $('download').isDisabled());
  assert.match(await $('status').textContent(), /Right outer eye/);
  await $('undo').click();
  await $('target').selectOption('rightEar');
  await $('split').selectOption('hold');
  await $('confidence').fill('0.625');
  await $('confidence').press('Tab');
  await $('focus').click();
  assert.notEqual(await $('level').textContent(), '100%');
  await $('portrait').press('ArrowRight');
  await $('undo').click();
  assert.equal(Number(await $('x').inputValue()), marks.points.rightEar.xy[0]);
  await $('redo').click();
  await $('fit').click();
  await $('paths').click();
  await $('target').selectOption({ label: 'Hairline' });
  await $('add').click();
  await $('x').fill('285.25');
  await $('x').press('Tab');
  const expected = structuredClone(marks);
  expected.points.rightEar.xy[0]++;
  expected.points.rightEar.set = 'hold';
  expected.points.rightEar.confidence = 0.625;
  const [a,b] = marks.contours.hairline;
  for (const path of ['hairline','outline']) expected.contours[path].splice(1, 0, [285.25, (a[1]+b[1])/2]);
  assert.deepEqual(await get(), expected);
  await $('remove').click();
  await $('restore').click();
  assert.deepEqual(await get(), marks);
  await page.setViewportSize({ width: 360, height: 740 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.deepEqual(problems, []);
  console.log('Offline trace passed. Original, edited and restored downloads matched.');
} finally {
  await browser.close();
}
