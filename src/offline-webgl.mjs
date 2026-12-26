import { createFields } from './fields.mjs';
import { createGraphics } from './graphics.mjs';
import { createMorphTargets } from './morph-stream.mjs';
import { createAnisotropy } from './anisotropy.mjs';
import { createSphereShadows } from './sphere-shadows.mjs';
import { createThinFilm } from './thin-film.mjs';
import { createPanels, panelFit } from './panels.mjs';
import { createUnderwater } from './underwater.mjs';
import { createMist } from './mist.mjs';
import { createChaseEngine } from './chase.mjs';
import { createWebGLBatch } from './webgl-batch.mjs';
import { createStageRenderer } from './stage-gl.mjs';
import { createGPUStage } from './stage-gpu.mjs';
import { stageWGSL } from './stage-wgsl.mjs';
import { createGPUWaves } from './wave-gpu.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { waveMesh, waterGrid, waterPulses } from './waves.mjs';
import { graphics, png } from './artifacts.mjs';
import { shutterPose } from './render-quality.mjs';
import { skinPoint } from './skeleton.mjs';
import { lensGeometry } from './lens-depth.mjs';

async function startOfflinePage(width, height, spatial, temporal, antialias, graphics, createChaseEngine, createWebGLBatch, createStageRenderer, waveMesh, lensGeometry, skinPoint, createGPUStage, stageWGSL, waveSolver) {
  const makeCanvas = () => Object.assign(document.createElement('canvas'), { width, height });
  let stage;
  if (createGPUStage) {
    stage = await createGPUStage(makeCanvas(), graphics, stageWGSL, { antialias, readback: true, waveSolver });
    if (!stage) throw new Error('Chrome could not open a WebGPU adapter.');
    window.rendererProfile = stage.profile;
  } else {
    const probe = makeCanvas().getContext('webgl2', { alpha: false, antialias, preserveDrawingBuffer: true });
    if (!probe) throw new Error('Chrome could not open a WebGL2 context.');
    const debug = probe.getExtension('WEBGL_debug_renderer_info');
    window.rendererProfile = {
      canvas: probe.getParameter(probe.VERSION),
      device: probe.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : probe.RENDERER),
      samples: probe.getParameter(probe.SAMPLES),
    };
    probe.getExtension('WEBGL_lose_context')?.loseContext();
  }

  const engine = createChaseEngine(graphics);
  const scenes = new Map();
  const composite = makeCanvas();
  const sampled = spatial !== 1 || temporal !== 1;
  const context = composite.getContext('2d', { alpha: false, willReadFrequently: sampled });
  const delivery = sampled && Object.assign(makeCanvas(), { width: width / spatial, height: height / spatial });
  const overlays = new Map();
  const stageMeshes = new Map();
  let aperture;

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
    const renderer = createWebGLBatch(makeCanvas(), engine, engine.geometry(game), { preserveDrawingBuffer: true, antialias });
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

  // PNG encoding is most of a delivered frame's time. canvas.toBlob does it on the page's own thread, one frame
  // after another; a copy of the picture handed to a worker is encoded there, to the same bytes, several at once.
  const encoders = [];
  const encoding = new Map();
  let encoded = 0;
  try {
    const address = URL.createObjectURL(new Blob([`onmessage = async ({ data: { id, bitmap } }) => {
      try {
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        canvas.getContext('bitmaprenderer').transferFromImageBitmap(bitmap);
        postMessage({ id, blob: await canvas.convertToBlob({ type: 'image/png' }) });
      } catch (error) { postMessage({ id, failed: String(error) }); }
    };`], { type: 'text/javascript' }));
    for (let index = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 2) - 1)); index > 0; index--) {
      const worker = new Worker(address);
      const settle = (id, blob, failed) => {
        const [resolve, reject] = encoding.get(id) ?? [];
        encoding.delete(id);
        if (blob) resolve(blob);
        else reject?.(new Error(failed ?? 'PNG encoding returned an empty frame.'));
      };
      worker.onmessage = ({ data }) => settle(data.id, data.blob, data.failed);
      worker.onerror = event => { for (const id of [...encoding.keys()]) settle(id, undefined, event.message); };
      encoders.push(worker);
    }
  } catch { encoders.length = 0; }

  async function encodePng(canvas) {
    const bytes = await (encoders.length ? (async () => {
      const bitmap = await createImageBitmap(canvas);
      const id = encoded++;
      return new Promise((resolve, reject) => {
        encoding.set(id, [resolve, reject]);
        encoders[id % encoders.length].postMessage({ id, bitmap }, [bitmap]);
      });
    })() : new Promise((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG encoding returned an empty frame.')), 'image/png');
    }));
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(bytes);
    });
    return data.slice(data.indexOf(',') + 1);
  }

  async function decodeCaptions(tiles) {
    return new Map(await Promise.all(tiles.map(async ([id, { data, x, y }]) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + data;
      await image.decode();
      return [id, { image, x, y }];
    })));
  }

  // Resolve the shutter in the page so only one PNG per output frame crosses the wire.
  // Keep this state local to one capture, even if another page is encoding the next batch.
  function pictures() {
    const pngs = [];
    let frame;
    let taken = 0;
    function include(renderer, caption, shaped) {
      if (!sampled && !caption && !shaped) {
        pngs.push(encodePng(renderer.canvas));
        return;
      }
      context.drawImage(renderer.canvas, 0, 0);
      if (shaped) context.drawImage(shaped.image, shaped.x, shaped.y);
      else if (caption) context.drawImage(drawCaption(caption), 0, 0);
      if (!sampled) {
        pngs.push(encodePng(composite));
        return;
      }
      frame ??= graphics.exposure(delivery.width, delivery.height, spatial);
      frame.add(context.getImageData(0, 0, width, height).data);
      if (++taken === temporal) {
        const image = new ImageData(frame.resolve(), delivery.width, delivery.height);
        delivery.getContext('2d', { alpha: false }).putImageData(image, 0, 0);
        pngs.push(encodePng(delivery));
        frame = undefined;
        taken = 0;
      }
    }
    return { include, pngs };
  }

  window.renderRaceFrames = async (definitions, frames, tiles) => {
    const games = new Map(definitions);
    const captions = await decodeCaptions(tiles);
    const { include, pngs } = pictures();
    for (const { scene, state, camera, eventAge, caption, captionTile } of frames) {
      const renderer = getRenderer(scene, games.get(scene));
      if (renderer.gl.isContextLost()) throw new Error('Chrome lost its WebGL2 context during export.');
      renderer.render(state, camera, eventAge ?? Infinity);
      include(renderer, caption, captions.get(captionTile));
    }
    return Promise.all(pngs);
  };

  // Images arrive once, apart from the meshes and lights that use them, which name them by ID.
  const stageTextures = new Map();
  const imageFields = ['texture', 'normalMap', 'surfaceMap', 'glowMap', 'shadeMap'];
  window.renderStageFrames = async (definitions, frames, tiles, textures) => {
    for (const texture of textures) stageTextures.set(texture.id, texture);
    for (const [, mesh] of definitions) for (const part of mesh) for (const field of imageFields) if (part[field]) part[field] = stageTextures.get(part[field].ref);
    for (const { light } of frames) if (light?.image) light.image.texture = stageTextures.get(light.image.texture.ref);
    stage ??= createStageRenderer(makeCanvas(), graphics, { preserveDrawingBuffer: true, antialias, exclusiveContext: true });
    if (!stage || stage.gl?.isContextLost()) throw new Error('Chrome could not start or lost the scene renderer.');
    // A mesh arrives once and is kept while it is among the 256 last used; heldMeshes() below keeps the same list.
    for (const [id, mesh] of definitions) if (!stageMeshes.has(id)) stageMeshes.set(id, mesh);
    const meshes = stageMeshes;
    for (const { objects } of frames) for (const { mesh } of objects) if (!meshes.has(mesh)) throw new Error('The render batch omitted a mesh after it left the page.');
    const captions = await decodeCaptions(tiles);
    const { include, pngs } = pictures();
    for (const { view, background, light, fieldTime, objects, poses, caption, captionTile } of frames) {
      // A mesh with waves arrives once at rest; its points at this frame's time are worked out here.
      const waved = new Map();
      const shown = ({ mesh, wave }) => {
        const rest = meshes.get(mesh);
        if (wave === undefined) return rest;
        if (!waved.has(rest)) waved.set(rest, rest.map(part => part.waves ? waveMesh(part, wave) : part));
        return waved.get(rest);
      };
      const palette = poses?.map(([mesh, transforms]) => ({ geometry: meshes.get(mesh), transforms }));
      const scene = { view, background, light, fieldTime, objects: objects.map(object => {
        const pose = palette?.[object.pose];
        if (object.amounts) {
          const mesh = meshes.get(object.mesh);
          return { ...object, mesh, morph: { rest: mesh, amounts: object.amounts },
            ...(pose && { actor: { drawPose: pose } }) };
        }
        if (pose) return { ...object, actor: { pose } };
        return object.wave !== undefined && createGPUStage
          ? { ...object, waved: meshes.get(object.mesh), get mesh() { return shown(object); } }
          : { ...object, mesh: shown(object) };
      }) };
      // With one raw pupil ray per shutter pose the stage already holds
      // the resolved pose. Keep its off-axis shift and skip the extra
      // readback, sRGB round trip and canvas upload before shutter resolve.
      const views = view.lens && graphics.apertureViews(view, false, light?.mist);
      if (!views || (view.lens.raw && views.length === 1)) {
        const direct = views ? { ...scene, view: views[0] } : scene;
        if (createGPUStage) await stage.capture(direct);
        else stage.render(direct);
        include(stage, caption, captions.get(captionTile));
        continue;
      }
      // Resolve the lens before captions. Subviews share one set of meshes and wave poses.
      aperture ??= makeCanvas().getContext('2d', { alpha: false, willReadFrequently: true });
      const frame = graphics.exposure(width, height);
      for (const pinhole of views) {
        if (createGPUStage) await stage.capture({ ...scene, view: pinhole });
        else stage.render({ ...scene, view: pinhole });
        aperture.drawImage(stage.canvas, 0, 0);
        frame.add(aperture.getImageData(0, 0, width, height).data);
      }
      aperture.putImageData(new ImageData(frame.resolve(undefined, lensGeometry(scene, graphics, skinPoint)), width, height), 0, 0);
      include(aperture, caption, captions.get(captionTile));
    }
    for (const { objects } of frames) for (const { mesh } of objects) {
      const kept = stageMeshes.get(mesh);
      stageMeshes.delete(mesh);
      stageMeshes.set(mesh, kept);
    }
    while (stageMeshes.size > 256) stageMeshes.delete(stageMeshes.keys().next().value);
    return Promise.all(pngs);
  };
}

// Preserve the original boolean cache selectors for automatic and Vulkan
// rendering. An explicit Mesa request uses its own record and never reuses
// an automatic delivery without probing the device.
export function offlineDriver(renderer = 'webgl', setting = process.env.RIFFGLASS_GPU, platform = process.platform) {
  if (platform === 'linux') {
    if (setting === '1') return { key: true,
      args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-features=Vulkan'] };
    if (setting === 'mesa' && renderer === 'webgl') return {
      key: 'mesa', args: ['--enable-gpu', '--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'],
      env: { EGL_PLATFORM: 'surfaceless', LIBGL_ALWAYS_SOFTWARE: '1' },
    };
    if (renderer === 'webgpu') return { key: false, args: ['--enable-unsafe-webgpu',
      '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--use-vulkan=swiftshader',
      '--enable-features=Vulkan', '--ignore-gpu-blocklist'] };
  }
  return { key: false, args: [] };
}

export { openOfflineBrowser as openOfflineWebGL };
export async function openOfflineBrowser(outputWidth, outputHeight, executablePath,
  { spatial = 1, temporal = 1, antialias = true, renderer = 'webgl' } = {}) {
  const gpu = renderer === 'webgpu';
  const label = gpu ? 'WebGPU' : 'WebGL';
  const width = outputWidth * spatial;
  const height = outputHeight * spatial;
  const { requiresSoftwareRace, targets } = createGraphics();
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    throw new Diagnostic('RG408', label + ' delivery needs Playwright. Install it in the CLI environment or use the software renderer.');
  }

  let browser;
  const driver = offlineDriver(renderer);
  try {
    browser = await chromium.launch({ headless: true, executablePath, args: driver.args,
      ...(driver.env && { env: { ...process.env, ...driver.env } }) });
    const extra = gpu ? `, ${createGPUStage}, ${stageWGSL}, device => (${createGPUWaves})(device, waterGrid, waterPulses)` : '';
    const script = `const createMorphTargets = ${createMorphTargets}, waterGrid = ${waterGrid}, waterPulses = ${waterPulses};\nwindow.rendererReady = (${startOfflinePage})(${width}, ${height}, ${spatial}, ${temporal}, ${Boolean(antialias)}, (${createGraphics})(undefined, undefined, undefined, (${createFields})(), (${createUnderwater})(), (${createPanels})("${panelFit}"), (${createThinFilm})(), (${createMist})(), (${createAnisotropy})(), (${createSphereShadows})()), ${createChaseEngine}, ${createWebGLBatch}, ${createStageRenderer}, ${waveMesh}, ${lensGeometry}, ${skinPoint}${extra});`;
    async function newRenderer() {
      const page = await browser.newPage();
      try {
        // WebGPU requires a secure context. Fulfil the empty origin locally
        // and reject every other request, including localhost subresources.
        const address = 'http://localhost/';
        await page.route('**/*', route => gpu && route.request().isNavigationRequest() && route.request().url() === address
          ? route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }) : route.abort());
        if (gpu) await page.goto(address);
        await page.evaluate(source => {
          const entry = document.createElement('script');
          entry.textContent = source;
          document.head.appendChild(entry);
        }, script);
        const reported = await page.evaluate(async () => {
          await window.rendererReady;
          return window.rendererProfile;
        });
        if (!reported) throw new Error('Chrome did not initialize ' + label + '.');
        if (driver.key === 'mesa' && !/llvmpipe/i.test(reported.device)) {
          throw new Error(`Mesa llvmpipe was requested but Chromium reported ${reported.device}.`);
        }
        return { page, reported };
      } catch (error) {
        await page.close();
        throw error;
      }
    }
    const { page, reported: profile } = await newRenderer();
    let secondary;
    const definitions = new WeakMap();
    const meshIds = new WeakMap();
    const captionImages = new WeakMap();
    // The meshes each page holds, as renderStageFrames keeps them: the 256 last used.
    const heldMeshes = new WeakMap();
    const heldTextures = new WeakMap();
    const imageFields = ['texture', 'normalMap', 'surfaceMap', 'glowMap', 'shadeMap'];
    let nextScene = 0;
    let nextMesh = 0;
    let nextParcel = 0;
    const turns = new Map();
    return {
      profile: { backend: 'webgl2', chrome: browser.version(), ...profile },
      async render(shots) {
        if (shots.length % temporal) throw new Diagnostic('RG408', 'A capture must include every sample of its last shutter.');
        const used = new Map();
        const tiles = new Map();
        const ids = new Map();
        function captionData(scene) {
          const caption = scene.timedSubtitle?.text ?? scene.caption;
          if (!caption) return {};
          const typography = scene.timedSubtitle ? scene.timedSubtitle.typography : scene.typography;
          const row = graphics.shapedCaption(caption, typography, width, height);
          if (!row) return { caption };
          if (!row.tile) return {};
          if (!ids.has(row.tile)) {
            let data = captionImages.get(row.tile);
            if (!data) {
              data = png(row.tile).toString('base64');
              captionImages.set(row.tile, data);
            }
            const id = ids.size;
            ids.set(row.tile, id);
            tiles.set(id, { data, x: row.x, y: row.y });
          }
          return { captionTile: ids.get(row.tile) };
        }
        if (shots.some(scene => scene.tracing)) throw new Diagnostic('RG408', 'Path-traced clips require the software film renderer.');
        const stage = shots[0]?.kind === 'scene3d';
        const frames = stage ? shots.map((shot, index) => {
          const scene = shutterPose(shot, index, temporal);
          const poses = [], active = new Map();
          const selected = scene.objects.some(object => object.morph) ? targets.select(scene.objects) : undefined;
          const objects = scene.objects.map(object => {
            const { waved, wave, id: name, position, yaw, scale, instance } = object;
            // The page waves a mesh of solid parts itself, so it is sent once and not for every frame.
            const rest = waved?.every(part => !part.waves || part.kind === 'solid') ? waved : undefined;
            const morph = selected?.get(object);
            const actor = morph ? morph.motion : object.actor?.mirror ? undefined : object.actor?.pose;
            const mesh = morph?.base ?? actor?.geometry ?? rest ?? instance?.mesh ?? object.mesh;
            if (!meshIds.has(mesh)) meshIds.set(mesh, nextMesh++);
            const id = meshIds.get(mesh);
            used.set(id, mesh);
            if (actor && !active.has(actor)) {
              active.set(actor, poses.length);
              poses.push([id, actor.transforms]);
            }
            return { id: name, mesh: id, position, yaw, scale, ...(instance && { spin: instance.spin }),
              ...(morph && { amounts: object.morph.amounts }),
              ...(actor && { pose: active.get(actor) }), ...(rest && { wave }), ...(object.drift !== undefined && { drift: object.drift }) };
          });
          return { view: scene.view, background: scene.background, light: scene.light, fieldTime: scene.fieldTime, ...captionData(scene),
            objects, ...(poses.length && { poses }) };
        }) : shots.map(scene => {
          if (gpu) throw new Diagnostic('RG408', 'WebGPU capture requires a 3D stage.');
          const game = scene.game;
          if (requiresSoftwareRace(game)) throw new Diagnostic('RG408', 'Textured chase shots use the software renderer.');
          if (!definitions.has(game)) definitions.set(game, nextScene++);
          const id = definitions.get(game);
          used.set(id, game);
          return { scene: id, state: scene.state, camera: scene.camera,
            ...captionData(scene), eventAge: Number.isFinite(scene.eventAge) ? scene.eventAge : null };
        });
        try {
          const parcelled = async (destination, text) => {
            const parcel = nextParcel++;
            for (let from = 0; from < text.length || from === 0; from += 16_000_000) {
              await destination.evaluate(({ parcel, piece }) => ((window.parcels ??= {})[parcel] ??= []).push(piece), { parcel, piece: text.slice(from, from + 16_000_000) });
            }
            return parcel;
          };
          const capture = async (destination, frames) => {
            const held = heldMeshes.get(destination) ?? heldMeshes.set(destination, new Map()).get(destination);
            const needed = stage ? new Set(frames.flatMap(({ objects }) => objects.map(({ mesh }) => mesh))) : undefined;
            let sent = stage ? [...used].filter(([id]) => needed.has(id) && !held.has(id)) : [...used];
            // An image goes to a page once; a sky image would otherwise travel with every frame's light.
            const images = heldTextures.get(destination) ?? heldTextures.set(destination, new Set()).get(destination);
            const textures = [];
            const named = texture => {
              if (!images.has(texture.id)) {
                images.add(texture.id);
                textures.push(texture);
              }
              return { ref: texture.id };
            };
            if (stage) {
              sent = sent.map(([id, mesh]) => [id, mesh.map(part => imageFields.some(field => part[field])
                ? { ...part, ...Object.fromEntries(imageFields.filter(field => part[field]).map(field => [field, named(part[field])])) } : part)]);
              frames = frames.map(frame => frame.light?.image ? { ...frame, light: { ...frame.light, image: { ...frame.light.image, texture: named(frame.light.image.texture) } } } : frame);
            }
            // Batches reach a page in the order they are sent, so its list is brought up to date here, before the page answers.
            if (stage) {
              for (const { objects } of frames) for (const { mesh } of objects) {
                held.delete(mesh);
                held.set(mesh, true);
              }
              while (held.size > 256) held.delete(held.keys().next().value);
            }
            let pngs;
            try {
              // One batch at a time to a page, so a mesh sent in pieces is there before a later batch that names it.
              const turn = (turns.get(destination) ?? Promise.resolve()).then(async () => destination.evaluate(
                // Meshes travel as text, 16 million characters at a time: handed over value by value, a quarter of a
                // million triangles took gigabytes, and one message of over about 100 million characters closes the page.
                ({ parcel, frames, stage, tiles, textures }) => {
                  const used = JSON.parse(window.parcels[parcel].join(''));
                  delete window.parcels[parcel];
                  return (stage ? window.renderStageFrames : window.renderRaceFrames)(used, frames, tiles, textures);
                },
                { parcel: await parcelled(destination, JSON.stringify(sent)), frames, stage, tiles: [...tiles], textures },
              ));
              turns.set(destination, turn.catch(() => {}));
              pngs = await turn;
            } catch (error) {
              heldMeshes.delete(destination);
              heldTextures.delete(destination);
              throw error;
            }
            return pngs;
          };
          let pngs;
          if (width * height >= 1280 * 720 && frames.length > 4 * temporal) {
            if (secondary === undefined) {
              secondary = null;
              try {
                const additional = await newRenderer();
                if (JSON.stringify(additional.reported) === JSON.stringify(profile)) secondary = additional.page;
                else await additional.page.close();
              } catch {
                // The primary context retains the same output profile.
              }
            }
            if (secondary) {
              const middle = Math.ceil(frames.length / temporal / 2) * temporal;
              const tail = frames.slice(middle);
              const [first, second] = await Promise.allSettled([capture(page, frames.slice(0, middle)), capture(secondary, tail)]);
              if (first.status === 'rejected') throw first.reason;
              if (second.status === 'rejected') {
                await secondary.close().catch(() => {});
                secondary = null;
              }
              pngs = [...first.value, ...(second.status === 'fulfilled' ? second.value : await capture(page, tail))];
            }
          }
          pngs ??= await capture(page, frames);
          return pngs.map(png => Buffer.from(png, 'base64'));
        } catch (error) {
          throw new Diagnostic('RG408', label + ' frame capture failed.', undefined, [error.message]);
        }
      },
      close: () => browser.close(),
    };
  } catch (error) {
    await browser?.close();
    throw new Diagnostic('RG408', 'Could not start the ' + label + ' delivery profile.', undefined, [
      error.message,
      ...(driver.key === 'mesa' ? ['Install the Mesa EGL and DRI software drivers or unset RIFFGLASS_GPU for automatic WebGL.'] : []),
      'Install a Playwright Chromium browser, pass --chrome with a Chrome executable, or choose --renderer software.',
    ]);
  }
}
