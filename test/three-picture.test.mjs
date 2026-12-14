// Compares lit Riffglass frames with Three.js renders of the same geometry, lights and materials.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { core, loadProject } from '../src/project.mjs';
import { encodeGlb, graphics, meshBuffers, png } from '../src/artifacts.mjs';
import { initializeProject } from '../src/templates.mjs';
import { compile } from '../src/compiler.mjs';
import { textureFromPixels } from '../src/texture-assets.mjs';

import { stageForGlb } from '../src/scene-glb.mjs';
import { rigFile, projectText } from './fixtures/light-rig.mjs';

const three = join(dirname(fileURLToPath(import.meta.url)), '../node_modules/three/build');
const size = 200;

const source = `HEAD
const floor = box(6m, 0.2m, 6m).paint("#808080")
const block = box(1m, 1m, 1m).paint("#ff8040")BLOCK
const ball = revolve([point2(0m, 0m), point2(0.5m, 0m), point2(0.55m, 0.3m), point2(0.4m, 0.7m), point2(0.2m, 0.9m), point2(0m, 1m)], 48)
  .paint("#c0a040")SURFACE.smooth(80deg)
const view = VIEW
const nodes = [
  object3d("floor", floor, point3(0m, -0.1m, 0m)),
  object3d("block", block, point3(-0.6m, 0.5m, 0m), yaw = 25deg),
  object3d("ball", ball, point3(1.2m, 0m, 0.6m))
]
video Look { sequence [sceneShot(scene3d(nodes, view, background = "#203040").lit(point3(1m, 2m, 0.5m), sun = "#fff0e0", sunStrength = SUN, sky = "#a0c0ff", skyStrength = SKY)LOOK, 1s)] }
export Look to "look.mp4" at 30fps
`;

function scene(t, values) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-three-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  if (values.FILE) copyFileSync(values.FILE, join(root, 'sky.hdr'));
  let text = source;
  for (const [key, value] of Object.entries(values)) if (key !== 'FILE') text = text.replace(key, value);
  writeFileSync(join(root, 'main.rg'), text.replace('BLOCK', '').replace('HEAD', ''));
  const project = loadProject(root);
  return core.timeline(project.plan(project.target('Look')).value).sample(core.decimal(0));
}

// Plain triangle data for Three.js: world positions and normals, with paint and surface values per part.
function parts(frame) {
  return frame.objects.flatMap(object => {
    const [sine, cosine] = [Math.sin(object.yaw * Math.PI / 180), Math.cos(object.yaw * Math.PI / 180)];
    const turn = ([x, y, z]) => [x * cosine + z * sine, y, z * cosine - x * sine];
    return object.mesh.map(part => {
      const positions = [];
      const normals = [];
      for (const face of graphics.faces(part)) {
        for (let index = 1; index < face.points.length - 1; index++) {
          for (const corner of [0, index, index + 1]) {
            positions.push(...turn(face.points[corner]).map((value, axis) => value * object.scale + object.position[axis]));
            normals.push(...turn(face.normals?.[corner] ?? face.normal));
          }
        }
      }
      return { positions, normals, color: part.color, material: part.material, opacity: part.opacity };
    });
  });
}

// A sky file's pixels are light already; an ordinary image's are sRGB codes.
function skyPixels(texture) {
  if (texture.rgbe === undefined) return graphics.mipLevels(texture, true)[0];
  const { width, height, pixels } = graphics.skyLevels(texture).levels[0];
  return { width, height, pixels: [...pixels], linear: true };
}

// `model` is a GLB, as base64, that Three.js reads with its own loader in place of the frame's meshes.
async function threeFrame(page, frame, model, fromFile = false) {
  const data = await page.evaluate(async ({ meshes, view, light, background, size, model, fromFile }) => {
    const THREE = await import('http://three.test/three.module.js');
    const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
    renderer.setSize(size, size, false);
    renderer.toneMapping = { aces: THREE.ACESFilmicToneMapping, neutral: THREE.NeutralToneMapping }[light.tone] ?? THREE.NoToneMapping;
    renderer.toneMappingExposure = light.exposure ?? 1;
    const stage = new THREE.Scene();
    stage.background = null;
    renderer.setClearColor(background, 1);
    const sun = new THREE.DirectionalLight(light.sun, Math.PI * light.sunStrength);
    sun.position.set(...light.toSun.map(value => value * 20));
    if (light.image) {
      // Three.js reads a turn across from +x and its first row as straight down; Riffglass from -z and straight up.
      const { width, height, pixels } = light.image;
      const tint = new THREE.Color(light.sky);
      const data = new Float32Array(width * height * 4).fill(1);
      for (let row = 0; row < height; row++) {
        for (let column = 0; column < width; column++) {
          const from = (row * width + column) * 4;
          const to = ((height - 1 - row) * width + (column - width / 4 + width) % width) * 4;
          const linear = light.image.linear ? { r: pixels[from], g: pixels[from + 1], b: pixels[from + 2] } : new THREE.Color().setRGB(pixels[from] / 255, pixels[from + 1] / 255, pixels[from + 2] / 255, THREE.SRGBColorSpace);
          data.set([linear.r * tint.r, linear.g * tint.g, linear.b * tint.b], to);
        }
      }
      const sky = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType, THREE.EquirectangularReflectionMapping);
      sky.magFilter = sky.minFilter = THREE.LinearFilter;
      sky.wrapS = THREE.RepeatWrapping;
      sky.needsUpdate = true;
      stage.environment = sky;
      stage.environmentIntensity = light.skyStrength * light.strength;
      stage.add(sun);
    } else stage.add(sun, light.ground ? new THREE.HemisphereLight(light.sky, light.ground, Math.PI * light.skyStrength) : new THREE.AmbientLight(light.sky, Math.PI * light.skyStrength));
    for (const lamp of light.lamps ?? []) {
      const lit = lamp.toward
        ? new THREE.SpotLight(lamp.color, Math.PI * lamp.strength, lamp.reach, lamp.angle * Math.PI / 180, lamp.soft, 2)
        : new THREE.PointLight(lamp.color, Math.PI * lamp.strength, lamp.reach, 2);
      lit.position.set(...lamp.at);
      if (lamp.toward) {
        lit.target.position.set(...lamp.at.map((value, axis) => value + lamp.toward[axis]));
        stage.add(lit.target);
      }
      if (lamp.shadows) {
        lit.castShadow = true;
        lit.shadow.mapSize.set(1024, 1024);
        Object.assign(lit.shadow.camera, { near: 0.1, far: lamp.reach });
        lit.shadow.normalBias = 0.02;
      }
      stage.add(lit);
    }
    const casting = Boolean(light.shadows || light.lamps?.some(lamp => lamp.shadows));
    if (casting) {
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
    }
    if (light.shadows) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 40 });
      sun.shadow.normalBias = 0.02;
    }
    for (const { positions, normals, color, material, opacity } of meshes) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      const mesh = new THREE.Mesh(geometry, material
        ? new (material.clearcoat ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial)({
          color, metalness: material.metallic, roughness: material.roughness, emissive: material.emissive,
          ...(material.clearcoat && { clearcoat: material.clearcoat, clearcoatRoughness: material.clearcoatRoughness }),
        })
        : light.image ? new THREE.MeshStandardMaterial({ color, metalness: 0, roughness: 1 }) : new THREE.MeshLambertMaterial({ color }));
      if (opacity) Object.assign(mesh.material, { transparent: true, opacity });
      mesh.receiveShadow = casting;
      mesh.castShadow = casting && !opacity;
      stage.add(mesh);
    }
    let storedCamera;
    if (model) {
      const { GLTFLoader } = await import('http://three.test/jsm/loaders/GLTFLoader.js');
      const file = await new GLTFLoader().parseAsync(Uint8Array.from(atob(model), letter => letter.charCodeAt(0)).buffer, '');
      if (fromFile) {
        stage.clear();
        storedCamera = file.cameras[0];
      }
      stage.add(file.scene);
    }
    const camera = view.mode === 'perspective'
      ? new THREE.PerspectiveCamera(view.size, 1, 0.05, 1000)
      : new THREE.OrthographicCamera(-view.size / 2, view.size / 2, view.size / 2, -view.size / 2, 0.05, 1000);
    camera.position.set(...view.eye);
    camera.lookAt(...view.target);
    renderer.render(stage, storedCamera ?? camera);
    const pixels = new Uint8Array(size * size * 4);
    const gl = renderer.getContext();
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return [...pixels];
  }, { model, fromFile, meshes: model ? [] : parts(frame), view: frame.view, light: frame.light.image ? { ...frame.light, image: skyPixels(frame.light.image.texture), strength: frame.light.image.strength } : frame.light, background: frame.background, size });
  return (x, y) => data.slice(((size - 1 - y) * size + x) * 4, ((size - 1 - y) * size + x) * 4 + 3);
}

function compare(frame, other, histogram = false) {
  const surface = graphics.raster(size, size);
  graphics.draw(surface, frame);
  const differences = [];
  let absoluteRGB = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const theirs = other(x, y);
      const rgb = theirs.map((value, channel) => Math.abs(value - surface.pixels[(y * size + x) * 4 + channel]));
      absoluteRGB += rgb[0] + rgb[1] + rgb[2];
      differences.push(Math.max(...rgb));
    }
  }
  differences.sort((a, b) => a - b);
  const share = limit => differences.filter(value => value > limit).length / differences.length;
  const counts = {};
  if (histogram) for (const delta of differences) counts[delta] = (counts[delta] ?? 0) + 1;
  return { meanRGB: absoluteRGB / (differences.length * 3), ...(histogram && { maxChannelHistogram: counts }),
    median: differences[differences.length >> 1], p95: differences[Math.floor(differences.length * 0.95)], over2: share(2), over8: share(8), worst: differences.at(-1) };
}

const photographed = join(import.meta.dirname, 'fixtures', 'sky-kloofendal.hdr');
const cases = [
  ['clear coat over metal under a sun and two lamps', {
    SURFACE: '.material(0.8, 0.5).clearcoat(1, 0.19)', BLOCK: '.material(0.1, 0.4).clearcoat(0.7, 0.33)',
    VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '1.5', SKY: '0',
    LOOK: '.withLamp(point3(2.5m, 1.5m, 2.5m), "#ffb060", 6, 8m).withSpot(point3(1.2m, 4m, 0.6m), point3(1.2m, 0m, 0.6m), "#ffffff", 20, 12m, 30deg, 0.2)',
  }, { over2: 0.015, over8: 0.006 }],
  ['a close view of clear coat over glowing paint, ACES', {
    SURFACE: '.material(0, 0.8, "#300800").clearcoat(0.85, 0.32)',
    VIEW: 'perspective(point3(2.9m, 1.3m, 2.5m), point3(1.2m, 0.5m, 0.6m), 32deg)', SUN: '2', SKY: '0', LOOK: '.graded(1, "aces")',
  }, { over2: 0.015, over8: 0.006 }],
  ['matte paint under sun and sky, orthographic', { SURFACE: '', VIEW: 'orthographic(point3(4m, 5m, 6m), point3(0m, 0m, 0m), 5m)', SUN: '0.8', SKY: '0.25', LOOK: '' }, { over2: 0.005, over8: 0.005 }],
  ['matte paint, perspective, ACES at 1.3 exposure', { SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '2', SKY: '0.4', LOOK: '.graded(1.3, "aces")' }, { over2: 0.005, over8: 0.005 }],
  ['neutral tone curve', { SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '3', SKY: '0.4', LOOK: '.graded(1, "neutral")' }, { over2: 0.005, over8: 0.005 }],
  ['metal highlight from the sun alone', { SURFACE: '.material(1, 0.35)', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '2', SKY: '0', LOOK: '' }, { over2: 0.015, over8: 0.006 }],
  ['glowing plastic from the sun alone, ACES', { SURFACE: '.material(0, 0.5, "#102040")', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '2', SKY: '0', LOOK: '.graded(1, "aces")' }, { over2: 0.005, over8: 0.005 }],
  ['a lamp and a spot on matte paint', { SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '0.2', SKY: '0.1', LOOK: '.withLamp(point3(0.4m, 1.5m, 1.5m), "#ffb060", 3, 6m).withSpot(point3(-2m, 3m, 1m), point3(-0.6m, 0m, 0m), "#80a0ff", 12, 12m, 25deg, 0.4)' }, { over2: 0.005, over8: 0.005 }],
  ['a lamp and a spot on metal', { SURFACE: '.material(1, 0.35)', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '0', SKY: '0', LOOK: '.withLamp(point3(2.5m, 1.5m, 2.5m), "#ffb060", 6, 8m).withSpot(point3(1.2m, 4m, 0.6m), point3(1.2m, 0m, 0.6m), "#ffffff", 20, 12m, 30deg, 0.2)' }, { over2: 0.015, over8: 0.006 }],
  ['a spot that casts shadows', { SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '0.2', SKY: '0.1', LOOK: '.withSpot(point3(-2.5m, 4m, 2m), point3(0m, 0.2m, 0m), "#ffffff", 14, 12m, 28deg, 0.3, shadows = 1)' }, { over2: 0.005, over8: 0.005 }],
  // Without shadows: a see-through part shades by its opacity in Riffglass, and in Three.js fully or not at all.
  ['a see-through block, ACES', { BLOCK: '.opacity(0.4)', SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '2', SKY: '0.4', LOOK: '.graded(1, "aces")' }, { over2: 0.01, over8: 0.01 }],
  ['a see-through metal block in front of the ball', { BLOCK: '.material(1, 0.35).opacity(0.6)', SURFACE: '', VIEW: 'perspective(point3(-4m, 2m, 0.5m), point3(0m, 0.4m, 0.3m), 40deg)', SUN: '2', SKY: '0', LOOK: '' }, { over2: 0.015, over8: 0.006 }],
  ['matte paint under a sky and a ground color', { SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '1', SKY: '0.6', LOOK: '.withGround("#604020")' }, { over2: 0.005, over8: 0.005 }],
  ['two spots that cast shadows', { SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '0.2', SKY: '0.1', LOOK: '.withSpot(point3(-2.5m, 4m, 2m), point3(0m, 0.2m, 0m), "#ffc0a0", 14, 12m, 28deg, 0.3, shadows = 1).withSpot(point3(3m, 4m, -1m), point3(0.5m, 0.2m, 0.3m), "#a0c0ff", 14, 12m, 28deg, 0.3, shadows = 1)' }, { over2: 0.01, over8: 0.006 }],
  ['a lamp that casts shadows all round', { SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '0.2', SKY: '0.1', LOOK: '.withLamp(point3(-1.5m, 2m, 1.5m), "#ffffff", 8, 10m, shadows = 1)' }, { over2: 0.005, over8: 0.005 }],
  // Both blur a sky image by angle for rough shine, Three.js with PMREM and Riffglass with its own levels, and Three.js
  // gives matte paint a faint shine. The pictures agree less closely than the cases above: a median of 2 code values,
  // 2% to 3% over 8. The close views of a striped sky failed before shine was blurred by angle (up to 47% over 8).
  ['matte paint under a sky image', { HEAD: 'input clouds: Texture = noise(64, 4, 3, "#203060", "#fff0c0")', SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '1', SKY: '0.6', LOOK: '.withSkyImage(clouds, 1.5)' }, { median: 3, over8: 0.05 }],
  ['a metal ball that mirrors a sky image', { HEAD: 'input clouds: Texture = noise(64, 4, 3, "#203060", "#fff0c0")', SURFACE: '.material(1, 0.2)', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '1', SKY: '0.6', LOOK: '.withSkyImage(clouds, 1.5)' }, { median: 3, over8: 0.05 }],
  ['a rough metal ball under a sky image', { HEAD: 'input clouds: Texture = noise(64, 4, 3, "#203060", "#fff0c0")', SURFACE: '.material(1, 0.6)', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '1', SKY: '0.6', LOOK: '.withSkyImage(clouds, 1.5)' }, { median: 3, over8: 0.05 }],
  ['a close view of metal at 0.3 roughness under a striped sky', { HEAD: 'input clouds: Texture = stripes(64, 4, "#ffffff", "#202020")', SURFACE: '.material(1, 0.3)', VIEW: 'perspective(point3(2.9m, 1.3m, 2.5m), point3(1.2m, 0.5m, 0.6m), 32deg)', SUN: '0', SKY: '1', LOOK: '.withSkyImage(clouds, 1).graded(1, "aces")' }, { median: 6, over8: 0.15 }],
  ['a close view of metal at 0.5 roughness under a striped sky', { HEAD: 'input clouds: Texture = stripes(64, 4, "#ffffff", "#202020")', SURFACE: '.material(1, 0.5)', VIEW: 'perspective(point3(2.9m, 1.3m, 2.5m), point3(1.2m, 0.5m, 0.6m), 32deg)', SUN: '0', SKY: '1', LOOK: '.withSkyImage(clouds, 1).graded(1, "aces")' }, { median: 6, over8: 0.15 }],
  ['a close view of metal at 0.75 roughness under a striped sky', { HEAD: 'input clouds: Texture = stripes(64, 4, "#ffffff", "#202020")', SURFACE: '.material(1, 0.75)', VIEW: 'perspective(point3(2.9m, 1.3m, 2.5m), point3(1.2m, 0.5m, 0.6m), 32deg)', SUN: '0', SKY: '1', LOOK: '.withSkyImage(clouds, 1).graded(1, "aces")' }, { median: 6, over8: 0.15 }],
  // A photographed sky with a sun about 7,000 times white (Kloofendal 48d Partly Cloudy, Poly Haven, CC0, shrunk to
  // 256 by 128). Its concentrated sun is sensitive to both lobe width and lookup direction.
  ['matte paint under a photographed sky file', { FILE: photographed, HEAD: 'input clouds: Texture = skyFile("sky.hdr")', SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '0', SKY: '1', LOOK: '.withSkyImage(clouds, 1).graded(1, "aces")' }, { median: 2, over8: 0.08 }],
  ['a close view of metal at 0.3 roughness under a photographed sky file', { FILE: photographed, HEAD: 'input clouds: Texture = skyFile("sky.hdr")', SURFACE: '.material(1, 0.3)', VIEW: 'perspective(point3(2.9m, 1.3m, 2.5m), point3(1.2m, 0.5m, 0.6m), 32deg)', SUN: '0', SKY: '1', LOOK: '.withSkyImage(clouds, 1).graded(1, "aces")' }, { median: 3, over8: 0.18 }],
  ['a close view of metal at 0.75 roughness under a photographed sky file', { FILE: photographed, HEAD: 'input clouds: Texture = skyFile("sky.hdr")', SURFACE: '.material(1, 0.75)', VIEW: 'perspective(point3(2.9m, 1.3m, 2.5m), point3(1.2m, 0.5m, 0.6m), 32deg)', SUN: '0', SKY: '1', LOOK: '.withSkyImage(clouds, 1).graded(1, "aces")' }, { median: 7, over8: 0.4 }],
  ['sun shadows', { SURFACE: '', VIEW: 'orthographic(point3(4m, 5m, 6m), point3(0m, 0m, 0m), 5m)', SUN: '0.8', SKY: '0.25', LOOK: '.withShadows()' }, { over2: 0.01, over8: 0.01 }],
];

async function open(t) {
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true, args: process.env.RIFFGLASS_GPU ? ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'] : ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('http://three.test/**', route => {
    const name = new URL(route.request().url()).pathname.slice(1);
    if (!name) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><script type="importmap">{"imports":{"three":"http://three.test/three.module.js"}}</script>' });
    return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(three, name.startsWith('jsm/') ? `../examples/${name}` : name)) });
  });
  await page.goto('http://three.test/');
  return page;
}

test('lit frames match Three.js renders of the same scene', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const page = await open(t);
  const report = [];
  for (const [name, values, limits] of cases) {
    const frame = scene(t, values);
    const result = compare(frame, await threeFrame(page, frame), values.SURFACE.includes('.clearcoat('));
    report.push({ name, ...result });
    for (const [key, limit] of Object.entries({ ...limits, meanRGB: 4 })) {
      assert.ok(result[key] <= limit, `${name}: ${key} is ${result[key]} (limit ${limit}); ${JSON.stringify(result)}`);
    }
  }
  if (process.env.RIFFGLASS_PICTURE_REPORT) writeFileSync(process.env.RIFFGLASS_PICTURE_REPORT, `${JSON.stringify(report, null, 2)}\n`);
});

// A slower sweep for changes to the image-lighting kernel. Keep both the
// nearly polished and fully rough limits, with intermediate values off the mip knots.
test('stripes and a photographed sky light metal across the roughness range', {
  skip: !process.env.RIFFGLASS_CHROME || !process.env.RIFFGLASS_SKY_REPORT,
}, async t => {
  const page = await open(t);
  const report = [];
  for (const sky of ['striped sky', 'photographed sky file']) {
    const [, base] = cases.find(([name]) => name === `a close view of metal at 0.3 roughness under a ${sky}`);
    for (const roughness of [0.1, 0.2, 0.3, 0.425, 0.5, 0.6, 0.75, 0.9, 1]) {
      const frame = scene(t, { ...base, SURFACE: `.material(1, ${roughness})` });
      const result = compare(frame, await threeFrame(page, frame));
      report.push({ sky, roughness, ...result });
      assert.ok(result.meanRGB <= 4, `${sky} at ${roughness} has mean RGB difference ${result.meanRGB}`);
    }
  }
  writeFileSync(process.env.RIFFGLASS_SKY_REPORT, `${JSON.stringify(report, null, 2)}\n`);
});

// The same GLB read by Riffglass's importer and by Three.js's GLTFLoader: stored normals, a paint image, and normal,
// surface and glow images, under the sun alone so the two differ only in how they read the file.
test('an imported GLB matches Three.js reading the same file', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-three-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const bank = {};
  const picture = (name, color) => {
    const pixels = Buffer.alloc(32 * 32 * 4, 255);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) pixels.set(color(x / 32 * 2 * Math.PI, y / 32 * 2 * Math.PI), (y * 32 + x) * 4);
    bank[name] = textureFromPixels(32, 32, pixels);
  };
  const code = value => Math.round(Math.min(Math.max(value, 0), 1) * 255);
  picture('paint.png', (u, v) => [code(0.7 + 0.25 * Math.sin(u)), code(0.5 + 0.3 * Math.cos(v)), code(0.4 + 0.2 * Math.sin(u + v))]);
  picture('bumps.png', (u, v) => {
    const [x, y] = [0.35 * Math.cos(2 * u), 0.35 * Math.cos(2 * v)];
    return [code(0.5 + x / 2), code(0.5 + y / 2), code(0.5 + Math.sqrt(1 - x * x - y * y) / 2)];
  });
  picture('finish.png', (u, v) => [255, code(0.45 + 0.25 * Math.sin(u)), code(0.5 + 0.5 * Math.cos(v))]);
  picture('glow.png', (u, v) => [code(0.3 * Math.max(0, Math.sin(3 * u))), 0, code(0.3 * Math.max(0, Math.sin(3 * v)))]);
  writeFileSync(join(root, 'main.rg'), `input Model: Mesh = meshFile("model.glb")
const view = perspective(point3(2.4m, 1.6m, 3m), point3(0m, 0.5m, 0m), 34deg)
video Look { sequence [sceneShot(scene3d([object3d("model", Model, point3(0m, 0m, 0m))], view, background = "#203040").lit(point3(1m, 2m, 0.5m), sun = "#fff0e0", sunStrength = 2, sky = "#ffffff", skyStrength = 0).graded(1, "aces"), 1s)] }
export Look to "look.mp4" at 30fps
`);
  const frame = () => {
    const project = loadProject(root);
    return core.timeline(project.plan(project.target('Look')).value).sample(core.decimal(0));
  };
  const authored = compile('main.rg', () => `input paint: Texture = textureFile("paint.png")
input bumps: Texture = textureFile("bumps.png")
input finish: Texture = textureFile("finish.png")
input glow: Texture = textureFile("glow.png")
const Model = merge([
  sphere(0.5m, 32).smooth(80deg).unwrap().withTexture(paint).material(1, 1).clearcoat(0.75, 0.3).withSurfaceMap(finish).at(-0.6m, 0.5m, 0m).namedPart("ball"),
  box(0.8m, 0.8m, 0.8m).unwrap().withTexture(paint).material(0.2, 0.6, "#ffffff").withNormalMap(bumps, 1).withGlowMap(glow).at(0.6m, 0.4m, 0m).namedPart("crate"),
  box(4m, 0.1m, 4m).paint("#808080").material(0, 0.9).at(0m, -0.05m, 0m).namedPart("floor")
])`);
  const bytes = encodeGlb(meshBuffers(core.createEvaluator(JSON.parse(JSON.stringify([...authored.declarations])), { readTexture: path => bank[path] }).evaluate('main.rg#Model')), 'model');
  writeFileSync(join(root, 'model.glb'), bytes);
  const read = frame();
  assert.ok(read.objects[0].mesh.some(part => part.material?.clearcoat === 0.75));
  assert.ok(read.objects[0].mesh.some(part => part.normals), 'The import keeps the ball\'s stored normals.');
  const other = await threeFrame(await open(t), read, Buffer.from(bytes).toString('base64'));
  const result = compare(read, other);
  const sheetOf = (path, read, other) => {
    // Riffglass, Three.js, and their difference four times over, side by side.
    const surface = graphics.raster(size, size);
    graphics.draw(surface, read);
    const sheet = Buffer.alloc(size * 3 * size * 4, 255);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const [ours, theirs] = [[0, 1, 2].map(channel => surface.pixels[(y * size + x) * 4 + channel]), other(x, y)];
      sheet.set(ours, (y * size * 3 + x) * 4);
      sheet.set(theirs, (y * size * 3 + size + x) * 4);
      sheet.set(ours.map((value, channel) => Math.min(255, Math.abs(value - theirs[channel]) * 4)), (y * size * 3 + size * 2 + x) * 4);
    }
    writeFileSync(path, png({ width: size * 3, height: size, pixels: sheet }));
  };
  if (process.env.RIFFGLASS_PICTURE_SHEET) sheetOf(process.env.RIFFGLASS_PICTURE_SHEET, read, other);
  if (process.env.RIFFGLASS_PICTURE_REPORT) console.log(JSON.stringify(result));
  // Before part-metal paint lost only bare paint's reflection, 23% of pixels were over 2.
  assert.ok(result.over2 <= 0.01 && result.over8 <= 0.006, JSON.stringify(result));

  // The same file with KHR_texture_transform on every image of the ball and the crate: moved, turned and repeated twice.
  const placedBy = (transform, wrap, tangents = false) => {
    const length = bytes.readUInt32LE(12);
    const document = JSON.parse(bytes.subarray(20, 20 + length).toString('utf8'));
    let placed = 0;
    for (const material of document.materials) {
      for (const reference of [material.pbrMetallicRoughness?.baseColorTexture, material.pbrMetallicRoughness?.metallicRoughnessTexture, material.normalTexture, material.emissiveTexture]) {
        if (!reference) continue;
        reference.extensions = { KHR_texture_transform: transform };
        placed++;
      }
    }
    assert.ok(placed >= 4);
    // Without stored tangents both derive the directions a normal image turns in from the transformed layout.
    if (!tangents) for (const mesh of document.meshes) for (const primitive of mesh.primitives) delete primitive.attributes.TANGENT;
    for (const sampler of document.samplers) [sampler.wrapS, sampler.wrapT] = [wrap, wrap];
    document.extensionsUsed = [...document.extensionsUsed ?? [], 'KHR_texture_transform'];
    document.extensionsRequired = ['KHR_texture_transform'];
    let json = Buffer.from(JSON.stringify(document));
    json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 0x20)]);
    const rest = bytes.subarray(20 + length);
    const header = Buffer.alloc(20);
    header.writeUInt32LE(0x46546c67, 0);
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(20 + json.length + rest.length, 8);
    header.writeUInt32LE(json.length, 12);
    header.writeUInt32LE(0x4e4f534a, 16);
    return Buffer.concat([header, json, rest]);
  };
  // Repeating samplers, so coordinates the transform pushes past the image wrap round in both.
  const moved = placedBy({ offset: [0.3, 0.1], rotation: 0.4, scale: [2, 2] }, 10497);
  writeFileSync(join(root, 'model.glb'), moved);
  const turned = frame();
  const turnedPixels = graphics.raster(size, size);
  graphics.draw(turnedPixels, turned);
  const changed = compare(read, (x, y) => { const at = (y * size + x) * 4; return [0, 1, 2].map(channel => turnedPixels.pixels[at + channel]); });
  const theirs = await threeFrame(await open(t), turned, moved.toString('base64'));
  const again = compare(turned, theirs);
  if (process.env.RIFFGLASS_PICTURE_SHEET) sheetOf(process.env.RIFFGLASS_PICTURE_SHEET.replace(/\.png$/, '-placed.png'), turned, theirs);
  if (process.env.RIFFGLASS_PICTURE_REPORT) console.log(JSON.stringify({ changed, again }));
  assert.ok(changed.over8 > 0.05, `The transform changes the picture: ${JSON.stringify(changed)}`);
  assert.ok(again.over2 <= 0.01 && again.over8 <= 0.006, JSON.stringify(again));

  // With the file's tangents kept, Three.js turns a normal image by the directions stored before the transform.
  // Before the importer turned the image to match, 17% of pixels were over 2.
  const stored = placedBy({ offset: [0.3, 0.1], rotation: 0.4, scale: [2, 2] }, 10497, true);
  writeFileSync(join(root, 'model.glb'), stored);
  const kept = frame();
  const keptTheirs = await threeFrame(await open(t), kept, stored.toString('base64'));
  const tangent = compare(kept, keptTheirs);
  if (process.env.RIFFGLASS_PICTURE_REPORT) console.log(JSON.stringify({ tangent }));
  assert.ok(tangent.over2 <= 0.015 && tangent.over8 <= 0.006, JSON.stringify(tangent));

  // Separate paint, normals, glow and metallic-roughness. Use negative
  // and non-uniform scales, rotation, both samplers and a second atlas.
  const panels = read.objects[0].mesh.map(part => {
    if (!part.texture) return part;
    return { ...part, uvs1: part.uvs.map(face => face.map(([u, v]) => [1 - v, u * 0.75])), placements: {
      texture: { set: 0, shift: [0.21, 0.05, 0.31, 1.53, 0.72], wrap: true },
      ...(part.normalMap && { normalMap: { set: 1, shift: [1.13, 0.4, -0.6, -1.3, 0.75], wrap: true } }),
      ...(part.glowMap && { glowMap: { set: 0, shift: [-0.17, -0.33, 0, 0.8, 1.55], wrap: false } }),
      ...(part.surfaceMap && { surfaceMap: { set: 1, shift: [0.2, -0.15, 0.23, 2, 3], wrap: true } }),
    } };
  });
  const multiple = encodeGlb(meshBuffers(panels), 'model');
  writeFileSync(join(root, 'model.glb'), multiple);
  const mapped = frame();
  assert.equal(mapped.objects[0].mesh.find(part => part.normalMap).placements.normalMap.set, 1);
  const mappedTheirs = await threeFrame(await open(t), mapped, multiple.toString('base64'));
  const independent = compare(mapped, mappedTheirs);
  if (process.env.RIFFGLASS_PICTURE_SHEET) sheetOf(process.env.RIFFGLASS_PICTURE_SHEET.replace(/\.png$/, '-independent.png'), mapped, mappedTheirs);
  if (process.env.RIFFGLASS_PICTURE_REPORT) console.log(JSON.stringify({ independent }));
  assert.ok(independent.meanRGB <= 1 && independent.over2 <= 0.015 && independent.over8 <= 0.006, JSON.stringify(independent));

  // Clamping samplers, with the layout pushed half past the image: every pixel past it holds the image's edge color.
  const held = placedBy({ offset: [-0.5, -0.25], scale: [2, 1.5] }, 33071);
  writeFileSync(join(root, 'model.glb'), held);
  const edge = frame();
  const mine = await threeFrame(await open(t), edge, held.toString('base64'));
  const clamped = compare(edge, mine);
  if (process.env.RIFFGLASS_PICTURE_SHEET) sheetOf(process.env.RIFFGLASS_PICTURE_SHEET.replace(/\.png$/, '-held.png'), edge, mine);
  if (process.env.RIFFGLASS_PICTURE_REPORT) console.log(JSON.stringify({ clamped }));
  assert.ok(clamped.over2 <= 0.01 && clamped.over8 <= 0.006, JSON.stringify(clamped));
});

test('punctual lights and camera agree with Three.js loading the GLB scene directly', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-lights-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const bytes = rigFile();
  writeFileSync(join(root, 'set.glb'), bytes);
  writeFileSync(join(root, 'main.rg'), projectText);
  const project = loadProject(root);
  const frame = core.timeline(project.plan(project.target('Inspect')).value).sample(core.zero);
  const page = await open(t);
  const other = await threeFrame(page, frame, bytes.toString('base64'), true);
  const lights = compare(frame, other);
  if (process.env.RIFFGLASS_PICTURE_REPORT) console.log(JSON.stringify({ lights }));
  assert.ok(lights.meanRGB < 1 && lights.over8 < 0.01, JSON.stringify(lights));
  const blank = compare({ ...frame, light: { ...frame.light, sunStrength: 0, lamps: [] } }, other);
  assert.ok(blank.meanRGB > 30, JSON.stringify(blank));
  const turned = { ...frame, view: { ...frame.view, roll: 21 },
    objects: [{ ...frame.objects[0], yaw: -28, position: [0.1, -0.04, 0.2] }] };
  const glb = stageForGlb(turned, size, size).encode();
  const roundTrip = compare(turned, await threeFrame(page, turned, glb.toString('base64'), true));
  if (process.env.RIFFGLASS_PICTURE_REPORT) console.log(JSON.stringify({ roundTrip }));
  assert.ok(roundTrip.meanRGB < 1 && roundTrip.over8 < 0.01, JSON.stringify(roundTrip));
});
