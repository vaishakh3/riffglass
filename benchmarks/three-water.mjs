// Draws one frame of Three.js's webgl_gpgpu_water example from threejs.org (needs the network), after four strokes across its water, for a picture beside docs/examples/pond.rg.
// node benchmarks/three-water.mjs three.png, with RIFFGLASS_CHROME set.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '../node_modules');
const { chromium } = await import(join(root, 'playwright-core/index.mjs')).catch(() => import(join(root, 'playwright/index.mjs')));
const browser = await chromium.launch({ headless: true, executablePath: process.env.RIFFGLASS_CHROME, args: ['--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', error => console.error(String(error)));
// node benchmarks/three-water.mjs three.png drops '[{"x":0,"z":0,"from":0,"steps":3}]' 26: no ducks, the water left to calm, then the page's own stepping run for that many
// steps with its pointer held at each drop's place (Three.js's x and z) for its steps, one step a frame, and stopped. The page's script is changed on its way in to do so.
// With a last list of places, '[{"x":1,"z":-1}]', the page's ducks stay: as many as the list holds are stood there, at rest and unturned, as the first drop falls.
const drops = process.argv[3] === 'drops' && { drops: JSON.parse(process.argv[4]), stop: Number(process.argv[5]), ...(process.argv[6] && { ducks: JSON.parse(process.argv[6]) }) };
if (drops) await page.route('**/webgl_gpgpu_water.html', async route => {
  const response = await route.fetch();
  let body = (await response.text()).replace(/raycast\(\);(\s*)frame \+\+;/, `if ( window.riffDrops ) {
    const r = window.riffDrops; r.step ??= 0; const u = heightmapVariable.material.uniforms;
    if ( r.step === 0 && r.ducks ) ducks.forEach( ( duck, i ) => { const d = r.ducks[ i ]; duck.visible = !! d; if ( d ) { duck.position.set( d.x, 0, d.z ); duck.userData.velocity.set( 0, 0, 0 ); duck.quaternion.identity(); } else duck.position.set( 0, - 100, 0 ); } );
    if ( r.step < r.stop ) { const d = r.drops.find( d => r.step >= d.from && r.step < d.from + d.steps ); u.mousePos.value.set( d ? d.x : 10000, d ? d.z : 10000 ); frame = 7; r.step ++; }
    else { u.mousePos.value.set( 10000, 10000 ); frame = - 1000; r.seen ??= ducks.filter( duck => duck.visible ).map( duck => ( { x: duck.position.x, z: duck.position.z, turn: duck.quaternion.toArray() } ) ); }
  } else raycast();$1frame ++;`);
  // Three.js's pool starts as random noise, and what is left of it turns each duck a different way every time the page loads:
  // a duck that moves under a millionth of the pool's unit in a step is not turned by it.
  body = body.replace('dir.y = 0;', 'dir.y = 0; if ( dir.length() < 1e-6 ) dir.set( 0, 0, 0 );');
  if (!body.includes('riffDrops') || !body.includes('dir.length() < 1e-6')) throw new Error('The Three.js example no longer has the lines this script changes.');
  await route.fulfill({ response, body });
});
await page.goto('https://threejs.org/examples/webgl_gpgpu_water.html', { waitUntil: 'networkidle' });
await page.waitForTimeout(3000);
// node benchmarks/three-water.mjs three.png still: no ducks and no strokes, the water left to calm, for benchmarks/water-difference.mjs.
if (process.argv[3] === 'still' || drops) {
  if (!drops?.ducks) await page.evaluate(() => [...document.querySelectorAll('.lil-gui .controller')].find(row => row.textContent.includes('ducksEnabled')).querySelector('input').click());
  await page.waitForTimeout(8000);
  if (drops) {
    await page.evaluate(run => { window.riffDrops = run; }, drops);
    await page.waitForFunction(() => window.riffDrops.step >= window.riffDrops.stop);
    // RIFFGLASS_DUCKS=file writes where the page's ducks are and how they are turned when the stepping stops.
    if (drops.ducks && process.env.RIFFGLASS_DUCKS) { await page.waitForFunction(() => window.riffDrops.seen); writeFileSync(process.env.RIFFGLASS_DUCKS, JSON.stringify(await page.evaluate(() => window.riffDrops.seen), null, 1)); }
  }
} else for (const [x, y] of [[500, 420], [800, 380], [640, 520], [420, 330]]) {
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 60, y + 20, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(500);
}
await page.waitForTimeout(600);
// Only the picture: the notes, the frame counter and the controls are taken off the page.
await page.evaluate(() => { for (const element of document.querySelectorAll('body *')) if (element.tagName !== 'CANVAS' && !element.querySelector('canvas') || element.closest('.lil-gui') || element.tagName === 'CANVAS' && element.width < 400) element.style.display = 'none'; });
writeFileSync(process.argv[2], await page.screenshot());
await browser.close();
