// A production asset, loaded directly by both importers. Compare the
// pictures and submissions, and keep network size separate from GLB size.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import validator from 'gltf-validator';
import { chromium } from 'playwright-core';
import { graphics } from '../src/artifacts.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { build } from '../src/jobs.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { loadProject } from '../src/project.mjs';
import { pictureDifference } from './picture-difference.mjs';

const { values } = parseArgs({ options: { chrome: { type: 'string' }, pictures: { type: 'string' } } });
const chrome = values.chrome ?? process.env.RIFFGLASS_CHROME;
const base = dirname(fileURLToPath(import.meta.url));
const project = join(base, '../docs/examples/rimepost');
const three = join(base, '../node_modules/three');
const width = 384;
const names = ['Pip', 'PaintedPip', 'PackedPip'];
const light = { toSun: [0.48, 0.8, -0.36], sun: '#fff1e1', sunStrength: 1.07, sky: '#e2efff', skyStrength: 0.56 };
const background = '#263348';
const views = [-30, 45, 115, 180, 255].map(angle => ({
  mode: 'perspective', size: 32, target: [0, 0.92, 0],
  eye: [4.2 * Math.sin(angle * Math.PI / 180), 1.32, -4.2 * Math.cos(angle * Math.PI / 180)],
}));

async function inThree(bytes) {
  const browser = await chromium.launch({ headless: true, executablePath: chrome, args: process.env.RIFFGLASS_GPU
    ? [] : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'http://model.test') return route.abort();
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body:
        '<!doctype html><script type="importmap">{"imports":{"three":"/build/three.module.js"}}</script>' });
      return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(three, url.pathname)) });
    });
    await page.goto('http://model.test/');
    const result = await page.evaluate(async ({ width, models, views, light, background }) => {
      const THREE = await import('three');
      const { GLTFLoader } = await import('http://model.test/examples/jsm/loaders/GLTFLoader.js');
      const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
      renderer.setSize(width, width, false);
      renderer.setClearColor(background);
      const gl = renderer.getContext();
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      const device = gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
      const frames = [], geometry = [];
      let original;
      // The Riffglass sky also illuminates glossy surfaces. A bare
      // AmbientLight omits those reflections on MeshStandardMaterial.
      const sky = new THREE.Color(light.sky);
      const rgba = new Float32Array(256 * 128 * 4);
      for (let i = 0; i < rgba.length; i += 4) rgba.set([sky.r, sky.g, sky.b, 1], i);
      const environment = new THREE.DataTexture(rgba, 256, 128, THREE.RGBAFormat, THREE.FloatType);
      environment.mapping = THREE.EquirectangularReflectionMapping;
      environment.needsUpdate = true;
      for (const bytes of models) {
        const { scene: model } = await new GLTFLoader().parseAsync(Uint8Array.from(atob(bytes), c => c.charCodeAt(0)).buffer, '');
        const sun = new THREE.DirectionalLight(light.sun, Math.PI * light.sunStrength);
        sun.position.set(...light.toSun);
        const scene = new THREE.Scene();
        scene.add(sun, model);
        // All primitives share the same source position/normal rows.
        // Measure Three.js's decoded values, including the node transform.
        scene.updateMatrixWorld();
        const mesh = model.getObjectByProperty('isMesh', true);
        const { position, normal } = mesh.geometry.attributes;
        const basis = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
        const points = Array.from({ length: position.count }, (_, i) => ({
          p: new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld),
          n: new THREE.Vector3().fromBufferAttribute(normal, i).applyNormalMatrix(basis),
        }));
        original ??= points;
        let maxPositionError = 0, maxNormalDegrees = 0;
        for (const [i, { p, n }] of points.entries()) {
          maxPositionError = Math.max(maxPositionError, p.distanceTo(original[i].p));
          maxNormalDegrees = Math.max(maxNormalDegrees, n.angleTo(original[i].n) * 180 / Math.PI);
        }
        geometry.push({ maxPositionError, maxNormalDegrees });
        scene.environment = environment;
        scene.environmentIntensity = light.skyStrength;
        for (const view of views) {
          const camera = new THREE.PerspectiveCamera(view.size, 1, 0.05, 1000);
          camera.position.set(...view.eye);
          camera.lookAt(...view.target);
          // First use can include the one-time environment conversion.
          if (view === views[0]) renderer.render(scene, camera);
          renderer.render(scene, camera);
          const { calls, triangles } = renderer.info.render;
          frames.push({ calls, triangles, png: renderer.domElement.toDataURL().split(',')[1] });
        }
      }
      return { revision: THREE.REVISION, device, frames, geometry };
    }, { width, views, light, background, models: bytes.map(b => b.toString('base64')) });
    return { browser: browser.version(), ...result };
  } finally {
    await browser.close();
  }
}

const temp = mkdtempSync(join(tmpdir(), 'riffglass-paint-'));
try {
  cpSync(project, temp, { recursive: true, filter: path => statSync(path).isDirectory() || /\.(?:rg|json)$/.test(path) });
  appendFileSync(join(temp, 'main.rg'), `
input PaintedPip: Mesh = Pip.vertexColors()
input PackedPip: Mesh = PaintedPip.quantized()
export PaintedPip to "models/painted.glb"
export PackedPip to "models/packed.glb"
`);
  const source = loadProject(temp);
  const glbs = names.map(name => readFileSync(join(temp, build(source, source.target(name)).output)));
  const output = values.pictures;
  if (output) mkdirSync(output, { recursive: true });
  const save = (file, bytes) => { if (output) writeFileSync(join(output, file), bytes); };
  const { browser, revision, device, frames, geometry } = await inThree(glbs);
  const models = {};
  const imports = [];
  for (const [i, name] of names.entries()) {
    const bytes = glbs[i];
    const { issues, info } = await validator.validateBytes(new Uint8Array(bytes));
    assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
    assert.equal(info.totalTriangleCount, 21320);
    for (const draw of frames.slice(i * views.length, (i + 1) * views.length)) {
      assert.equal(draw.calls, info.drawCallCount);
      assert.equal(draw.triangles, info.totalTriangleCount);
    }
    const file = name + '.glb';
    save(file, bytes);
    writeFileSync(join(temp, file), bytes);
    // GLTFLoader uses MeshStandardMaterial on all these primitives.
    // Apply the GLB's declared 0/0.8 PBR factors to plain matte parts.
    const id = 'Read' + name;
    appendFileSync(join(temp, 'main.rg'), `input ${id}: Mesh = meshFile("${file}")\nexport ${id} to "models/again-${i}.glb"\n`);
    const input = loadProject(temp);
    const mesh = input.plan(input.target(id)).value.map(part => part.material ? part : {
      ...part, material: { metallic: 0, roughness: 0.8, emissive: '#000000' },
    });
    imports.push(mesh);
    // gltf-validator counts the shared POSITION accessor once per draw.
    const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
    const positions = new Set(doc.meshes[0].primitives.map(p => p.attributes.POSITION));
    const vertices = [...positions].reduce((n, id) => n + doc.accessors[id].count, 0);
    models[name] = {
      sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, gzip9: gzipSync(bytes, { level: 9 }).length,
      vertices, ...geometry[i], triangles: info.totalTriangleCount, threeDraws: info.drawCallCount,
      riffglassMaterialRanges: graphics.stageGeometry(mesh).ranges.length,
      validationErrors: issues.numErrors, validationWarnings: issues.numWarnings,
    };
  }
  assert.ok(models.PaintedPip.threeDraws < models.Pip.threeDraws);
  assert.equal(models.PackedPip.threeDraws, models.PaintedPip.threeDraws);
  assert.equal(models.PackedPip.vertices, models.Pip.vertices);
  assert.ok(models.PackedPip.maxPositionError < 0.0001);
  assert.ok(models.PackedPip.maxNormalDegrees < 0.5);
  assert.ok(models.PackedPip.bytes < 0.9 * models.Pip.bytes);
  const stages = imports.flatMap(mesh => views.map(view => ({ kind: 'scene3d', view, light, background,
    objects: [{ id: 'hare', mesh, position: [0, 0, 0], yaw: 0, scale: 1 }] })));
  const renderer = await openOfflineBrowser(width, width, chrome, { antialias: false });
  let riffglass;
  try { riffglass = await renderer.render(stages); } finally { await renderer.close(); }
  const read = (name, png, i) => {
    save(name + '-' + names[Math.floor(i / views.length)] + '-' + i % views.length + '.png', png);
    return decodeStill(png, width).pixels;
  };
  const ref = frames.map(({ png }, i) => read('three', Buffer.from(png, 'base64'), i));
  const painted = riffglass.map((png, i) => read('riffglass', png, i));
  const pictures = views.map((view, i) => {
    const j = i + views.length, k = j + views.length;
    const row = { eye: view.eye, threeBeforeAfter: pictureDifference(ref[i], ref[j]),
      riffglassBeforeAfter: pictureDifference(painted[i], painted[j]),
      threePacked: pictureDifference(ref[i], ref[k]), riffglassPacked: pictureDifference(painted[i], painted[k]),
      crossRendererPacked: pictureDifference(painted[k], ref[k]),
      crossRendererBefore: pictureDifference(painted[i], ref[i]), crossRendererAfter: pictureDifference(painted[j], ref[j]) };
    assert.ok(row.threeBeforeAfter.meanRGB < 0.25 && row.riffglassBeforeAfter.meanRGB < 0.25, JSON.stringify(row));
    assert.ok(row.threePacked.meanRGB < 0.25 && row.riffglassPacked.meanRGB < 0.25, JSON.stringify(row));
    assert.ok(row.crossRendererPacked.meanRGB < 4, JSON.stringify(row));
    assert.ok(row.crossRendererBefore.meanRGB < 4 && row.crossRendererAfter.meanRGB < 4, JSON.stringify(row));
    return row;
  });
  console.log(JSON.stringify({ browser, three: revision, device, width, height: width, antialias: false, warmupPerModel: 1, models, pictures }, null, 2));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
