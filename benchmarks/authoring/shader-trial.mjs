import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

// Capture the actual stage compile/link/status path. No synthetic shaders.
// No network access. The modules are served by the test page's route.
export async function shaderTrial(scene, width, height, executablePath) {
  const args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  const browser = await chromium.launch({ executablePath, args, headless: true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' });
      if (!/^\/(stage-gl|graphics|morph-stream)\.mjs$/.test(path)) return route.abort();
      return route.fulfill({ contentType: 'text/javascript', body: readFileSync(new URL('../../src' + path, import.meta.url)) });
    });
    await page.goto('http://localhost/');
    const result = await page.evaluate(async ({ scene, width, height }) => {
      const { createGraphics } = await import('/graphics.mjs');
      const { createStageRenderer } = await import('/stage-gl.mjs');
      const canvas = Object.assign(document.querySelector('canvas'), { width, height });
      const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, preserveDrawingBuffer: true });
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const adapter = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      const links = [], submits = [];
      let started;
      for (const name of ['createProgram', 'compileShader', 'getProgramParameter']) {
        const original = gl[name].bind(gl);
        gl[name] = (...args) => {
          const then = performance.now();
          const result = original(...args);
          if (name === 'createProgram') started = then;
          if (name === 'compileShader') submits.push(performance.now() - then);
          if (name === 'getProgramParameter' && args[1] === gl.LINK_STATUS) links.push(performance.now() - started);
          return result;
        };
      }
      const renderer = createStageRenderer(canvas, createGraphics(), { preserveDrawingBuffer: true });
      const pixel = new Uint8Array(4);
      const draws = Array.from({ length: 11 }, () => {
        const start = performance.now();
        renderer.render(scene);
        gl.readPixels(width / 2, height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        return performance.now() - start;
      });
      const samples = gl.getParameter(gl.SAMPLES);
      renderer.dispose();
      return { adapter, samples, compileSubmitMs: submits, compileThroughLinkStatusMs: links, drawAndReadMs: draws,
        center: [...pixel], error: gl.getError() };
    }, { scene, width, height });
    assert.ok(result.compileThroughLinkStatusMs.length);
    assert.equal(result.error, 0);
    assert.ok(result.center.slice(0, 3).some(value => value > 100));
    return { chromium: browser.version(), args, ...result };
  } finally { await browser.close(); }
}
