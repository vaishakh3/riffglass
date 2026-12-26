import assert from 'node:assert/strict';
import test from 'node:test';
import { createGraphics } from '../src/graphics.mjs';
import { createStageRenderer } from '../src/stage-gl.mjs';

test('WebGL skips hidden mirrors and shares only matching caster and projection depths',
  { skip: !process.env.RIFFGLASS_CHROME, timeout: 90_000 }, async t => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, args: ['--enable-unsafe-swiftshader'] });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.addScriptTag({ content: `const graphics = (${createGraphics})(); const stage = ${createStageRenderer};` });
    const results = await page.evaluate(() => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 96, height: 96 });
      let captures = 0, depths = 0;
      const renderer = stage(canvas, { ...graphics, reflectedView(...args) {
        captures++;
        return graphics.reflectedView(...args);
      } });
      const { gl } = renderer;
      const clear = gl.clear.bind(gl);
      gl.clear = mask => {
        if (mask === gl.DEPTH_BUFFER_BIT) depths++;
        clear(mask);
      };
      const box = (size, position, extra = {}) => ({ position, yaw: 0, scale: 1,
        mesh: [{ kind: 'box', center: [0, 0, 0], size, color: '#ffffff', ...extra }] });
      const floor = box([14, 0.1, 14], [0, -0.2, 0]);
      const cube = box([1, 1, 1], [0, 0.5, 0], { color: '#bb3300' });
      // A mixed batch keeps the base map sampler active even for a solid
      // first draw. It must never read from the new mirror attachment.
      const mapped = box([0.3, 0.3, 0.3], [-1, 0.2, 0], {
        texture: { width: 1, height: 1, id: 'white', decoded: Uint8Array.of(255, 255, 255, 255) },
      });
      const pool = box([2, 0.01, 2], [0, 0, 0], { mirror: { ripple: 0 }, noShadow: true });
      const scene = {
        view: { mode: 'orthographic', eye: [0, 4, 6], target: [0, 0, 0], size: 4 },
        light: { toSun: [Math.SQRT1_2, Math.SQRT1_2, 0], sun: '#ffffff', sky: '#ffffff',
          sunStrength: 1, skyStrength: 0.2, shadows: 1, shadowMaps: { size: 256, levels: 1 } },
        background: '#0a0b0c',
      };
      const frames = [];
      function draw(...surfaces) {
        captures = depths = 0;
        renderer.render({ ...scene, objects: [floor, cube, mapped, ...surfaces] });
        if (gl.getError()) throw new Error('WebGL error');
        frames.push([captures, depths, renderer.stats().reusedShadowMaps]);
      }
      const hidden = { ...pool, position: [6, 0, 0] };
      draw(hidden);
      draw(pool);
      draw(pool);
      cube.position[0] = 1;
      draw(pool);
      draw(hidden);
      draw(hidden, pool);
      draw({ ...pool, scale: 12 });
      draw({ ...pool, mesh: [{ ...pool.mesh[0], noShadow: false }] });
      renderer.dispose();
      return frames;
    });
    assert.deepEqual(results, [
      [0, 1, 0], // Warm the material cache with the mirror out of view.
      [1, 1, 1], // Shared between reflection and main view.
      [1, 0, 1], // Unchanged.
      [1, 1, 1], // Moved caster.
      [0, 1, 0], // Offscreen pool.
      [1, 1, 1], // Second instance visible.
      [1, 1, 0], // Non-caster expands the main projection.
      [1, 2, 0], // Casting mirror must contribute to the main depths.
    ]);
  });
