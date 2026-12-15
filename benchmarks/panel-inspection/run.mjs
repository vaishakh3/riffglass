import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { projectService } from '../../src/mcp/project-service.mjs';
import { pngPixels } from '../../src/png-input.mjs';
import { initializeProject } from '../../src/templates.mjs';

const width = 96, height = 64;
function scene(peak, facing) {
  const key = (frame, power) =>
    `panelKey(${frame * 50}ms, lamp, ${facing ? 'origin' : 'eye'}, 2m, 2m, "#fff4de", ${power})`;
  return `
const origin = point3(0m, 0m, 0m)
const lamp = point3(0m, 0m, 2m)
const eye = point3(0m, 0m, 5m)
const actor = object3d("actor", box(1m, 1m, 1m).paint("#ddaa77"), origin)
const set = scene3d([actor], orthographic(eye, origin, 3m))
    .lit(eye, sunStrength = 0.05, skyStrength = 0.05)
video Pulse {
    sequence [sceneShot(set, 5s).withPanelTrack([
        ${key(peak - 1, 0)}, ${key(peak, 4)}, ${key(peak + 1, 0)}
    ])]
}
export Pulse to "pulse.mp4" at 20fps
`;
}

function changed(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
  }
  return n;
}

function trial(root, peak, facing) {
  writeFileSync(join(root, 'main.rg'), scene(peak, facing));
  const service = projectService(root);
  const render = frame => pngPixels(service.frame('Pulse', frame, width, height, undefined, 'layout').bytes, width, height);
  const dark = render(peak - 1), light = render(peak);
  assert.deepEqual(render(peak + 1), dark);
  const pixels = changed(dark, light);
  assert.ok(facing ? pixels >= 100 : pixels === 0, `frame ${peak} changed ${pixels} pixels`);

  const { png, report } = service.inspection({ target: 'Pulse', count: 3, size: '96x64', subject: 'actor' });
  assert.deepEqual([report.cameraStates, report.subjectPoses, report.subjectTravel, report.probes], [1, 1, 0, 16]);
  assert.equal(report.tiles.length, 3);
  const [start, middle, end] = report.tiles;
  assert.deepEqual([start.frame, end.frame], [0, 99]);
  const hit = facing && middle.frame === peak;
  const expected = hit ? light : dark;
  const sheet = pngPixels(png, report.width, report.height);
  for (let y = 0; y < height; y++) {
    const offset = 4 * ((middle.y + y) * report.width + middle.x);
    assert.deepEqual(sheet.subarray(offset, offset + 4 * width), expected.subarray(4 * y * width, 4 * (y + 1) * width));
  }
  assert.equal(report.distinctImages, hit ? 2 : 1);
  assert.equal(middle.reasons.includes('change'), hit);
  return { peak, chosen: middle.frame, pixels, hit };
}

const root = mkdtempSync(join(tmpdir(), 'riffglass-pulse-'));
try {
  initializeProject(root, 'asset');
  const trials = Array.from({ length: 98 }, (_, i) => trial(root, i + 1, true));
  const controls = [7, 17, 92].map(frame => trial(root, frame, false));
  const hits = trials.filter(t => t.hit).map(t => t.peak);
  console.log(JSON.stringify({ trials: trials.length, hits: hits.length, probes: 16, detected: hits,
    minimumChangedPixels: Math.min(...trials.map(t => t.pixels)), controls }));
} finally {
  rmSync(root, { recursive: true, force: true });
}
