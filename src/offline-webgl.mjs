import { createGraphics } from './graphics.mjs';
import { createChaseEngine } from './chase.mjs';
import { createWebGLBatch } from './webgl-batch.mjs';
import { Diagnostic } from './diagnostic.mjs';

function startOfflinePage(width, height, graphics, createChaseEngine, createWebGLBatch) {
  const makeCanvas = () => Object.assign(document.createElement('canvas'), { width, height });
  const probe = makeCanvas().getContext('webgl2', { alpha: false, antialias: true, preserveDrawingBuffer: true });
  if (!probe) throw new Error('Chrome could not open a WebGL2 context.');
  const debug = probe.getExtension('WEBGL_debug_renderer_info');
  window.rendererProfile = {
    canvas: probe.getParameter(probe.VERSION),
    device: probe.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : probe.RENDERER),
    samples: probe.getParameter(probe.SAMPLES),
  };
  probe.getExtension('WEBGL_lose_context')?.loseContext();

  const engine = createChaseEngine(graphics);
  const scenes = new Map();
  const composite = makeCanvas();
  const context = composite.getContext('2d', { alpha: false });
  const overlays = new Map();

  function getRenderer(id, game) {
    const previous = scenes.get(id);
    if (previous) {
      scenes.delete(id);
      scenes.set(id, previous);
      return previous;
    }
    if (!game) throw new Error('The render batch omitted a scene after it left the viewport cache.');
    if (scenes.size === 4) {
      const oldest = scenes.keys().next().value;
      const evicted = scenes.get(oldest);
      evicted.dispose();
      evicted.gl.getExtension('WEBGL_lose_context')?.loseContext();
      scenes.delete(oldest);
    }
    const renderer = createWebGLBatch(makeCanvas(), engine, engine.geometry(game), { preserveDrawingBuffer: true });
    if (!renderer) throw new Error('Chrome could not initialize the chase renderer.');
    scenes.set(id, renderer);
    return renderer;
  }

  function drawCaption(text) {
    if (!overlays.has(text)) {
      const surface = graphics.raster(width, height);
      graphics.drawCaption(surface, text);
      const layer = makeCanvas();
      layer.getContext('2d').putImageData(new ImageData(surface.pixels, width, height), 0, 0);
      if (overlays.size === 4) overlays.delete(overlays.keys().next().value);
      overlays.set(text, layer);
    }
    return overlays.get(text);
  }

  async function encodePng(canvas) {
    const bytes = await new Promise((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG encoding returned an empty frame.')), 'image/png');
    });
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(bytes);
    });
    return data.slice(data.indexOf(',') + 1);
  }

  window.renderRaceFrames = async (definitions, frames) => {
    const games = new Map(definitions);
    const pngs = [];
    for (const { scene, state, camera, eventAge, caption } of frames) {
      const renderer = getRenderer(scene, games.get(scene));
      if (renderer.gl.isContextLost()) throw new Error('Chrome lost its WebGL2 context during export.');
      renderer.render(state, camera, eventAge ?? Infinity);
      if (caption) {
        context.drawImage(renderer.canvas, 0, 0);
        context.drawImage(drawCaption(caption), 0, 0);
      }
      pngs.push(encodePng(caption ? composite : renderer.canvas));
    }
    return Promise.all(pngs);
  };
}

export async function openOfflineWebGL(width, height, executablePath) {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    throw new Diagnostic('RG408', 'WebGL delivery needs Playwright. Install it in the CLI environment or use the software renderer.');
  }

  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath });
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort());
    await page.evaluate(({ script }) => {
      const entry = document.createElement('script');
      entry.textContent = script;
      document.head.appendChild(entry);
    }, { script: `(${startOfflinePage})(${width}, ${height}, (${createGraphics})(), ${createChaseEngine}, ${createWebGLBatch});` });
    const profile = await page.evaluate(() => window.rendererProfile);
    if (!profile) throw new Error('Chrome did not initialize WebGL2.');
    const definitions = new WeakMap();
    let nextScene = 0;
    return {
      profile: { backend: 'webgl2', chrome: browser.version(), ...profile },
      async render(shots) {
        const used = new Map();
        const frames = shots.map(scene => {
          const game = scene.game;
          if (!definitions.has(game.mesh)) definitions.set(game.mesh, nextScene++);
          const id = definitions.get(game.mesh);
          used.set(id, game);
          return { scene: id, state: scene.state, camera: scene.camera,
            caption: scene.caption, eventAge: Number.isFinite(scene.eventAge) ? scene.eventAge : null };
        });
        try {
          const pngs = await page.evaluate(({ used, frames }) => window.renderRaceFrames(used, frames), { used: [...used], frames });
          return pngs.map(png => Buffer.from(png, 'base64'));
        } catch (error) {
          throw new Diagnostic('RG408', 'WebGL frame capture failed.', undefined, [error.message]);
        }
      },
      close: () => browser.close(),
    };
  } catch (error) {
    await browser?.close();
    throw new Diagnostic('RG408', 'Could not start the WebGL delivery profile.', undefined, [
      error.message,
      'Install a Playwright Chromium browser, pass --chrome with a Chrome executable, or choose --renderer software.',
    ]);
  }
}
