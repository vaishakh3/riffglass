// Build a self-contained WebGL turntable using the same unrotated meshes,
// paint, glass, shadow proxies and HDR environment as the moving car.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { core, loadProject } from '../../../src/project.mjs';
import { createGraphics } from '../../../src/graphics.mjs';
import { createMorphTargets } from '../../../src/morph-stream.mjs';
import { createPanels, panelFit } from '../../../src/panels.mjs';
import { createAnisotropy } from '../../../src/anisotropy.mjs';
import { createThinFilm } from '../../../src/thin-film.mjs';
import { createSphereShadows } from '../../../src/sphere-shadows.mjs';
import { createStageRenderer } from '../../../src/stage-gl.mjs';

const project = loadProject(fileURLToPath(new URL('.', import.meta.url)));
const shot = core.timeline(project.plan(project.target('BlackwaterRS')).value).sample(core.zero);
const mesh = id => shot.objects.find(o => o.id === id).instance.mesh;
const payload = gzipSync(JSON.stringify({
  body: mesh('bw-car'), wheel: mesh('bw-wheel-fl'), guard: mesh('bw-guard-0'),
  light: { ...shot.light, panels: undefined, mist: undefined, fog: undefined },
})).toString('base64');

async function turntable(data, createStage, graphics) {
  const canvas = document.querySelector('canvas');
  const status = document.querySelector('output');
  const stage = createStage(canvas, graphics, { exclusiveContext: true });
  if (!stage) throw new Error('Open this file in a browser with WebGL 2 enabled.');
  const stream = new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))]).stream();
  const { body, wheel, guard, light } = await new Response(stream.pipeThrough(new DecompressionStream('gzip'))).json();
  const object = (id, mesh, x, y, z) => ({ id, mesh, position: [x, y, z], yaw: 0, scale: 1 });
  const floor = [{ kind: 'box', center: [0, -0.05, 0], size: [190, 0.1, 190], color: '#34393f',
    material: { metallic: 0.09, roughness: 0.79, emissive: '#000000' }, noShadow: true }];
  const objects = [object('floor', floor, 0, 0, 0), object('bw-car', body, 0, 0, 0)];
  for (const [i, corner] of ['fl', 'fr', 'rl', 'rr'].entries()) {
    objects.push(object('bw-wheel-' + corner, wheel, i % 2 ? 0.92 : -0.92, 0.335, i < 2 ? -1.28 : 1.28));
    objects.push(object('bw-guard-' + i, guard, 0, 0.682, -1.51 + i * 1.01));
  }
  const panels = [
    { at: [3.7, 2.9, -1.0], right: [0, 0, 2.9], up: [-0.67, 1.14, 0], color: '#fff5e6', strength: 4.7 },
    { at: [-3, 2.4, 0], right: [0, 0, -2.7], up: [0.36, 0.86, 0], color: '#d3e5ff', strength: 4.3 },
    { at: [0.2, 1.9, 4.1], right: [2.2, 0, 0], up: [0, 0.87, -0.32], color: '#fff3df', strength: 4.2 },
    { at: [0.6, 1.8, -3.9], right: [-2.1, 0, 0], up: [0, 0.67, 0.16], color: '#daeaff', strength: 4.0 },
  ];
  const studio = { ...light, panels, image: { ...light.image, shown: false, strength: 1.57 },
    spheres: light.spheres.map(s => s.subject.includes('guard') ? { ...s, radius: 0.65 } : s),
    toSun: [0.36, 0.932, 0.048], sunStrength: 0.32, shadows: 0,
    fog: { color: '#20262c', density: 0.043, space: 'srgb' },
    bloom: { threshold: 1.08, strength: 0.11 }, exposure: 1.03 };
  const views = { Front: [144, 11, 7.1], Profile: [90, 5, 7.0], Rear: [42, 12, 7.2], Roof: [91, 52, 7.3] };
  let yaw, tilt, radius, drag, request;
  const radians = Math.PI / 180;
  function draw() {
    request = undefined;
    const scale = Math.min(2, Math.max(1.5, devicePixelRatio), 2400 / Math.max(1, canvas.clientWidth, canvas.clientHeight));
    const width = Math.round(canvas.clientWidth * scale), height = Math.round(canvas.clientHeight * scale);
    if (!width || !height) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const angle = radians * yaw, pitch = radians * tilt;
    const fit = Math.max(1, 1.6 * height / width);
    const distance = radius * fit;
    studio.fog.density = 0.043 / fit;
    const target = [0, 0.78, 0];
    const horizon = distance * Math.cos(pitch);
    const eye = [horizon * Math.sin(angle), target[1] + distance * Math.sin(pitch), horizon * Math.cos(angle)];
    const view = { mode: 'perspective', size: 31, eye, target, roll: 0 };
    stage.render({ kind: 'scene3d', view, objects, light: studio, background: '#0e131a', fieldTime: 0 });
    status.textContent = matchMedia('(pointer: coarse)').matches ? 'Drag to orbit' : 'Drag to orbit · Scroll to zoom';
  }
  function update() {
    request ??= requestAnimationFrame(() => {
      try { draw(); } catch (error) { status.textContent = error.message; throw error; }
    });
  }
  function orbit(horizontal, vertical, zoom = 1) {
    yaw += horizontal;
    tilt = Math.max(-4, Math.min(85, tilt + vertical));
    radius = Math.min(10, Math.max(2.8, radius * zoom));
    for (const b of document.querySelectorAll('button')) b.setAttribute('aria-pressed', false);
    update();
  }
  function preset(name) {
    [yaw, tilt, radius] = views[name];
    for (const b of document.querySelectorAll('button')) b.setAttribute('aria-pressed', b.textContent === name);
    update();
  }
  for (const button of document.querySelectorAll('button')) button.onclick = () => preset(button.textContent);
  canvas.onpointerdown = e => {
    canvas.setPointerCapture(e.pointerId);
    drag = [e.clientX, e.clientY];
  };
  canvas.onlostpointercapture = () => { drag = undefined; };
  canvas.onpointermove = e => {
    if (!drag || !canvas.hasPointerCapture(e.pointerId)) return;
    orbit(-0.32 * (e.clientX - drag[0]), 0.25 * (e.clientY - drag[1]));
    drag = [e.clientX, e.clientY];
  };
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    orbit(0, 0, Math.exp(0.001 * e.deltaY));
  }, { passive: false });
  canvas.onkeydown = e => {
    const action = { ArrowLeft: [6, 0], ArrowRight: [-6, 0], ArrowUp: [0, 4], ArrowDown: [0, -4],
      '+': [0, 0, 0.9], '-': [0, 0, 1.1] }[e.key];
    if (Array.isArray(action)) {
      e.preventDefault();
      orbit(...action);
    }
  };
  canvas.ondblclick = () => preset('Rear');
  new ResizeObserver(update).observe(canvas);
  preset('Rear');
}

const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Blackwater RS • Turntable</title><style>
*{box-sizing:border-box}
body{margin:0;background:#20262c;color:#f5f3ed;font:15px system-ui;overflow:hidden}
canvas{display:block;touch-action:none;width:100vw;height:100dvh;cursor:grab}
canvas:active{cursor:grabbing}
header,footer{position:absolute;left:4%;right:4%;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
header{top:5%;pointer-events:none}footer{bottom:5%}
h1{margin:0;font-size:clamp(24px,4vw,45px);font-weight:550;letter-spacing:-.05em}
small{font:bold 12px monospace;letter-spacing:.1em;color:#ffb388}
button,output{font:500 13px system-ui;color:#f8f4f1}
button{background:#161a1ed9;border:1px solid #849099;border-radius:6px;padding:9px 14px;cursor:pointer}
button:hover,button:focus-visible,button[aria-pressed=true]{background:#ece6dc;color:#191919}
@media(max-width:480px){button{padding:8px 10px}footer{justify-content:center}}
</style><canvas tabindex="0" aria-label="Blackwater RS 3D model. Orbit with arrow keys and zoom with plus or minus."></canvas>
<header><div><small>RIFFGLASS / 04</small><h1>Blackwater RS</h1></div></header>
<footer><div><button>Front</button> <button>Profile</button> <button>Rear</button> <button>Roof</button></div>
<output>Preparing the car…</output></footer><script>
const createMorphTargets = ${createMorphTargets};
const graphics = (${createGraphics})(undefined, undefined, undefined, undefined, undefined,
  (${createPanels})("${panelFit}"), (${createThinFilm})(), undefined, (${createAnisotropy})(), (${createSphereShadows})());
(${turntable})("${payload}", ${createStageRenderer}, graphics).catch(error => {
  document.querySelector('output').textContent = error.message;
  console.error(error);
});
</script></html>`;
const folder = new URL('build/models/', import.meta.url);
mkdirSync(folder, { recursive: true });
const output = new URL('blackwater-rs.html', folder);
writeFileSync(output, html);
console.log(fileURLToPath(output));
