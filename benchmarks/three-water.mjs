// Draws one frame of Three.js's webgl_gpgpu_water example from threejs.org (needs the network), after four strokes across its water, for a picture beside docs/examples/pond.rg.
// node benchmarks/three-water.mjs three.png, with RIFFGLASS_CHROME set.
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
const root = 'join(dirname(fileURLToPath(import.meta.url)), "../node_modules")';
const { chromium } = await import(join(root, 'playwright-core/index.mjs')).catch(() => import(join(root, 'playwright/index.mjs')));
const browser = await chromium.launch({ headless: true, executablePath: process.env.RIFFGLASS_CHROME, args: ['--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', error => console.error(String(error)));
await page.goto('https://threejs.org/examples/webgl_gpgpu_water.html', { waitUntil: 'networkidle' });
await page.waitForTimeout(3000);
await page.addStyleTag({ content: '#info, .lil-gui, #stats, div[style*="position: fixed"] { display: none !important }' });
for (const [x, y] of [[500, 420], [800, 380], [640, 520], [420, 330]]) {
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 60, y + 20, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(500);
}
await page.waitForTimeout(600);
writeFileSync('process.argv[2]', await page.screenshot());
await browser.close();
