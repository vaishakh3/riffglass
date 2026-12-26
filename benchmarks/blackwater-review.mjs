// Bundle captured PNGs, preserving pixels for local review without a server.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const folder = join(import.meta.dirname, '../build/blackwater-effects');
const report = JSON.parse(readFileSync(join(folder, 'report.json')));
const labels = [
  ['reflection', 'Planar reflection', 'Watch the red tail lamps and the inverted silhouette. The normal map still catches the sun when the mirrored camera is off.'],
  ['road', 'PBR textures', 'Compare the gravel, wheel tracks and broken highlights with all three texture maps removed. The underlying height field and wetness pattern stay fixed.'],
  ['mist', 'Volumetric light', 'Follow the light through gaps in the trees. The control removes scattering along the camera ray and retains distance haze and tire spray.'],
  ['bloom', 'Bloom', 'Check the light just outside each projector. The lamps keep their emissive material in both renders.'],
  ['lamps', 'Lamp emission', 'The control switches off self-illumination on the car. Both frames still use bloom, so reflections can glow.'],
  ['grade', 'Color grading', 'Compare the shadow detail and bright sky. The control sets exposure to one and disables the ACES tone curve.'],
  ['firs', 'Forest instances', 'Two meshes supply 374 tree placements. The control removes the trees and their shadows, keeping the same baked environment.'],
];
const images = {};
const rows = labels.map(([effect, title, detail]) => {
  const { frame, pixels } = report.checks.find(row => row.effect === effect);
  const control = frame + '-without-' + effect;
  for (const key of [frame, control]) {
    images[key] ??= 'data:image/png;base64,' + readFileSync(join(folder, key + '.png')).toString('base64');
  }
  return { title, detail, frame, pixels, control };
});
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Blackwater RS • Riffglass</title>
<style>
*{box-sizing:border-box}
:root{color-scheme:dark;--ink:#f4f1eb;--copper:#ffae7d;--quiet:#afbec6}
html{background:#101315}
body{min-height:100vh;background:#101315;color:var(--ink);font:16px/1.5 system-ui,sans-serif;margin:0}
main{max-width:1024px;margin:auto;padding:clamp(16px,3vw,32px)}
header,footer,.options{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
small,.stamp,button,output{font:600 12px/1.2 ui-monospace,monospace;letter-spacing:.045em}
small,.stamp{color:var(--quiet);text-transform:uppercase}
strong{color:var(--copper)}
h1{font:580 clamp(25px,4.6vw,43px)/1 system-ui;letter-spacing:-.045em;margin:8px 0 0}
button{cursor:pointer;color:var(--quiet);border:1px solid #364046;border-radius:5px;padding:9px 11px;background:none}
button:hover{color:white;border-color:var(--quiet)}
button[aria-pressed=true]{background:var(--ink);color:#111;border-color:var(--ink)}
button:focus-visible,figure:focus-within{outline:2px solid var(--copper);outline-offset:4px}
nav{display:flex;flex-wrap:wrap;gap:6px;margin:24px 0 14px}
figure{--x:50%;position:relative;margin:0;aspect-ratio:16/9;background:#0b0c0d;overflow:hidden;border-radius:5px}
img,figure input{position:absolute;inset:0;width:100%;height:100%;margin:0;user-select:none;pointer-events:none}
#control{clip-path:inset(0 calc(100% - var(--x)) 0 0)}
figure input{cursor:ew-resize;opacity:0;pointer-events:auto;touch-action:pan-y}
#bar{position:absolute;left:var(--x);top:0;height:100%;width:2px;background:white;transform:translateX(-50%);pointer-events:none}
#bar::before{content:"↔";position:absolute;top:50%;transform:translate(-48%,-50%);background:white;color:#171b1f;border-radius:50%;padding:0 8px;font-size:20px}
.cap{position:absolute;top:12px;color:white;background:#0b0d0fd9;font:bold 11px/1.3 ui-monospace,monospace;padding:6px 9px;border-radius:4px;pointer-events:none}
#lhs{left:12px}#rhs{right:12px}
.options{margin-top:15px}
output{color:var(--copper)}
p{max-width:78ch;min-height:3em;color:#dae1e4;margin:10px 0 18px}
footer{border-top:1px solid #343a40;padding-top:12px;font-size:13px;color:var(--quiet)}
@media(max-width:600px){button{padding:8px;font-size:11px}header{align-items:end}.stamp{font-size:10px}.cap{font-size:10px;top:6px}#lhs{left:6px}#rhs{right:6px}p{font-size:15px}}
</style></head>
<body><main>
<header><div><small><strong>Riffglass</strong> / Lighting study</small><h1>Blackwater RS</h1></div><div class="stamp">WebGL 2 · ${report.width} × ${report.height} · ${report.temporal} samples</div></header>
<nav aria-label="Effects"></nav>
<figure aria-label="Comparison wipe">
<img id="full" alt="Full frame"><img id="control" alt="Frame with the selected effect removed">
<div class="cap" id="lhs">OFF</div><div class="cap" id="rhs">ON</div><div id="bar"></div>
<input type="range" value="50" min="0" max="100" aria-label="Percentage with the effect off">
</figure>
<div class="options"><output aria-live="polite"></output>
<div><button data-wipe="100">Off</button> <button data-wipe="50">Split</button> <button data-wipe="0">On</button></div></div>
<p id="detail"></p>
<footer><span>Drag the divider or use the arrow keys.</span><span>Pixel count uses an RGB channel change of 3/255 or more.</span></footer>
</main>
<script>
const images = ${JSON.stringify(images)};
const rows = ${JSON.stringify(rows)};
const get = s => document.querySelector(s);
const range = get('input');
function wipe(x) {
  range.value=x;
  get('figure').style.setProperty('--x',x+'%');
  get('#lhs').hidden=x<14;
  get('#rhs').hidden=x>86;
  get('#bar').hidden=x===0 || x===100;
  for(const b of document.querySelectorAll('[data-wipe]')) b.setAttribute('aria-pressed',Number(b.dataset.wipe)===x);
}
function choose(row,button) {
  get('#full').src=images[row.frame];
  get('#control').src=images[row.control];
  get('#control').alt=row.title+' off';
  for(const b of get('nav').children) b.setAttribute('aria-pressed',b===button);
  get('output').textContent='Frame '+String(row.frame).padStart(3,'0')+'   /   '+row.pixels.toLocaleString('en-US')+' pixels changed';
  get('#detail').textContent=row.detail;
}
for(const row of rows) {
  const b=document.createElement('button');
  b.textContent=row.title;
  b.onclick=()=>choose(row,b);
  get('nav').append(b);
}
range.oninput=()=>wipe(Number(range.value));
for(const b of document.querySelectorAll('[data-wipe]')) b.onclick=()=>wipe(Number(b.dataset.wipe));
choose(rows[0],get('nav').firstChild);
wipe(50);
</script></body></html>`;
writeFileSync(join(folder, 'index.html'), html);
