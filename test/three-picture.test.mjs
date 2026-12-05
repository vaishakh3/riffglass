// Compares lit Riffglass frames with Three.js renders of the same geometry, lights and materials.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { core, loadProject } from '../src/project.mjs';
import { graphics } from '../src/artifacts.mjs';
import { initializeProject } from '../src/templates.mjs';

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

async function threeFrame(page, frame) {
  const data = await page.evaluate(async ({ meshes, view, light, background, size }) => {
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
        ? new THREE.MeshStandardMaterial({ color, metalness: material.metallic, roughness: material.roughness, emissive: material.emissive })
        : light.image ? new THREE.MeshStandardMaterial({ color, metalness: 0, roughness: 1 }) : new THREE.MeshLambertMaterial({ color }));
      if (opacity) Object.assign(mesh.material, { transparent: true, opacity });
      mesh.receiveShadow = casting;
      mesh.castShadow = casting && !opacity;
      stage.add(mesh);
    }
    const camera = view.mode === 'perspective'
      ? new THREE.PerspectiveCamera(view.size, 1, 0.05, 1000)
      : new THREE.OrthographicCamera(-view.size / 2, view.size / 2, view.size / 2, -view.size / 2, 0.05, 1000);
    camera.position.set(...view.eye);
    camera.lookAt(...view.target);
    renderer.render(stage, camera);
    const pixels = new Uint8Array(size * size * 4);
    const gl = renderer.getContext();
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return [...pixels];
  }, { meshes: parts(frame), view: frame.view, light: frame.light.image ? { ...frame.light, image: skyPixels(frame.light.image.texture), strength: frame.light.image.strength } : frame.light, background: frame.background, size });
  return (x, y) => data.slice(((size - 1 - y) * size + x) * 4, ((size - 1 - y) * size + x) * 4 + 3);
}

function compare(frame, other) {
  const surface = graphics.raster(size, size);
  graphics.draw(surface, frame);
  const differences = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const theirs = other(x, y);
      differences.push(Math.max(...theirs.map((value, channel) => Math.abs(value - surface.pixels[(y * size + x) * 4 + channel]))));
    }
  }
  differences.sort((a, b) => a - b);
  const share = limit => differences.filter(value => value > limit).length / differences.length;
  return { median: differences[differences.length >> 1], p95: differences[Math.floor(differences.length * 0.95)], over2: share(2), over8: share(8), worst: differences.at(-1) };
}

const photographed = join(import.meta.dirname, 'fixtures', 'sky-kloofendal.hdr');
const cases = [
  ['matte paint under sun and sky, orthographic', { SURFACE: '', VIEW: 'orthographic(point3(4m, 5m, 6m), point3(0m, 0m, 0m), 5m)', SUN: '0.8', SKY: '0.25', LOOK: '' }, { over2: 0.005, over8: 0.005 }],
  ['matte paint, perspective, ACES at 1.3 exposure', { SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '2', SKY: '0.4', LOOK: '.graded(1.3, "aces")' }, { over2: 0.005, over8: 0.005 }],
  ['neutral tone curve', { SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '3', SKY: '0.4', LOOK: '.graded(1, "neutral")' }, { over2: 0.005, over8: 0.005 }],
  ['metal highlight from the sun alone', { SURFACE: '.material(1, 0.35)', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '2', SKY: '0', LOOK: '' }, { over2: 0.015, over8: 0.006 }],
  ['glowing plastic from the sun alone, ACES', { SURFACE: '.material(0, 0.5, "#102040")', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '2', SKY: '0', LOOK: '.graded(1, "aces")' }, { over2: 0.005, over8: 0.005 }],
  ['a lamp and a spot on matte paint', { SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '0.2', SKY: '0.1', LOOK: '.withLamp(point3(0.4m, 1.5m, 1.5m), "#ffb060", 3, 6m).withSpot(point3(-2m, 3m, 1m), point3(-0.6m, 0m, 0m), "#80a0ff", 12, 12m, 25deg, 0.4)' }, { over2: 0.005, over8: 0.005 }],
  ['a lamp and a spot on metal', { SURFACE: '.material(1, 0.35)', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '0', SKY: '0', LOOK: '.withLamp(point3(2.5m, 1.5m, 2.5m), "#ffb060", 6, 8m).withSpot(point3(1.2m, 4m, 0.6m), point3(1.2m, 0m, 0.6m), "#ffffff", 20, 12m, 30deg, 0.2)' }, { over2: 0.015, over8: 0.006 }],
  ['a spot that casts shadows', { SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '0.2', SKY: '0.1', LOOK: '.withSpot(point3(-2.5m, 4m, 2m), point3(0m, 0.2m, 0m), "#ffffff", 14, 12m, 28deg, 0.3, shadows = 1)' }, { over2: 0.005, over8: 0.005 }],
  ['a see-through block under sun shadows, ACES', { BLOCK: '.opacity(0.4)', SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '2', SKY: '0.4', LOOK: '.withShadows().graded(1, "aces")' }, { over2: 0.01, over8: 0.01 }],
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
  // 256 by 128). Rough metal agrees least: Three.js keeps more contrast across the ball at high roughness.
  ['matte paint under a photographed sky file', { FILE: photographed, HEAD: 'input clouds: Texture = skyFile("sky.hdr")', SURFACE: '', VIEW: 'perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)', SUN: '0', SKY: '1', LOOK: '.withSkyImage(clouds, 1).graded(1, "aces")' }, { median: 2, over8: 0.08 }],
  ['a close view of metal at 0.3 roughness under a photographed sky file', { FILE: photographed, HEAD: 'input clouds: Texture = skyFile("sky.hdr")', SURFACE: '.material(1, 0.3)', VIEW: 'perspective(point3(2.9m, 1.3m, 2.5m), point3(1.2m, 0.5m, 0.6m), 32deg)', SUN: '0', SKY: '1', LOOK: '.withSkyImage(clouds, 1).graded(1, "aces")' }, { median: 3, over8: 0.18 }],
  ['a close view of metal at 0.75 roughness under a photographed sky file', { FILE: photographed, HEAD: 'input clouds: Texture = skyFile("sky.hdr")', SURFACE: '.material(1, 0.75)', VIEW: 'perspective(point3(2.9m, 1.3m, 2.5m), point3(1.2m, 0.5m, 0.6m), 32deg)', SUN: '0', SKY: '1', LOOK: '.withSkyImage(clouds, 1).graded(1, "aces")' }, { median: 7, over8: 0.4 }],
  ['sun shadows', { SURFACE: '', VIEW: 'orthographic(point3(4m, 5m, 6m), point3(0m, 0m, 0m), 5m)', SUN: '0.8', SKY: '0.25', LOOK: '.withShadows()' }, { over2: 0.01, over8: 0.01 }],
];

test('lit frames match Three.js renders of the same scene', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true, args: process.env.RIFFGLASS_GPU ? ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'] : ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('http://three.test/**', route => {
    const name = new URL(route.request().url()).pathname.slice(1);
    return name ? route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(three, name)) }) : route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
  });
  await page.goto('http://three.test/');
  const report = [];
  for (const [name, values, limits] of cases) {
    const frame = scene(t, values);
    const result = compare(frame, await threeFrame(page, frame));
    report.push({ name, ...result });
    for (const [key, limit] of Object.entries(limits)) {
      assert.ok(result[key] <= limit, `${name}: ${key} is ${result[key]} (limit ${limit}); ${JSON.stringify(result)}`);
    }
  }
  if (process.env.RIFFGLASS_PICTURE_REPORT) writeFileSync(process.env.RIFFGLASS_PICTURE_REPORT, `${JSON.stringify(report, null, 2)}\n`);
});
